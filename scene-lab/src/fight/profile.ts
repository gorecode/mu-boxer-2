import { combatData } from './combat-data.ts';
import {
  deriveHurt, durationValid, moves, poseValid, boxValid, snapshotCels,
  type Attack, type Box, type Cel, type CelPhase, type CelsSnapshot,
} from './moves.ts';

/**
 * Move profile shared by export/import and by the training snapshot codec.
 *
 * Version 2 stores explicit profile kind, schema version and per-move topology.
 * Version 1 is the former `{version: 1, moves: {kind: Cel[]}}` export: it is accepted
 * only when every current move, phase and contact count still matches. Unknown
 * kinds, versions or extra fields are rejected before anything is applied, and
 * `hurt` is always derived from the pose instead of being trusted from the file.
 */
export const MOVES_PROFILE_KIND = 'mu-boxer-moves';
export const MOVES_PROFILE_VERSION = 2;
/** Text limit for both the file input and the codec. */
export const MAX_PROFILE_BYTES = 256 * 1024;

export interface MoveTopology {
  phases: CelPhase[];
  contacts: number[];
  strikes: number;
}
export interface ProfileCel {
  phase: CelPhase;
  duration: number;
  pose: number;
  hit: Box[];
}
export interface MovesProfile {
  kind: typeof MOVES_PROFILE_KIND;
  version: typeof MOVES_PROFILE_VERSION;
  moves: Record<string, { topology: MoveTopology; cels: ProfileCel[] }>;
}

export class ProfileError extends Error {}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra !== undefined) throw new ProfileError(`${where}: неизвестное поле «${extra}».`);
}
function equalList(actual: unknown, expected: readonly (string | number)[], where: string): void {
  if (!Array.isArray(actual) || actual.length !== expected.length || actual.some((value, i) => value !== expected[i])) {
    throw new ProfileError(`${where}: профиль несовместим с текущей моделью.`);
  }
}
export function moveTopology(kind: Attack): MoveTopology {
  return {
    phases: moves[kind].cels.map(cel => cel.phase),
    contacts: moves[kind].cels.map(cel => cel.hit.length),
    strikes: moves[kind].strikes?.length ?? 0,
  };
}
export function serializeMovesProfile(snapshot: CelsSnapshot = snapshotCels()): string {
  const data: MovesProfile = {
    kind: MOVES_PROFILE_KIND,
    version: MOVES_PROFILE_VERSION,
    moves: Object.fromEntries(Object.keys(moves).map(kind => [kind, {
      topology: moveTopology(kind as Attack),
      cels: snapshot[kind as Attack].map(cel => ({
        phase: cel.phase, duration: cel.duration, pose: cel.pose,
        hit: cel.hit.map(box => ({ ...box })),
      })),
    }])),
  };
  return JSON.stringify(data, null, 2);
}
function parseBox(value: unknown, where: string): Box {
  if (!record(value)) throw new ProfileError(`${where}: контакт должен быть объектом.`);
  onlyKeys(value, ['left', 'bottom', 'right', 'top'], where);
  const box = { left: value.left, bottom: value.bottom, right: value.right, top: value.top } as Box;
  if (!boxValid(box)) throw new ProfileError(`${where}: контакт выходит за допустимые пределы.`);
  return box;
}
const ms = (seconds: number): number => Math.round(seconds * 1000);
/**
 * Each Officer aim is one approved clip tied to one fixed release boundary (#577, #721):
 * the profile may carry the registered keys unchanged but never redefine them.
 * The expected pose, duration, contacts and the release clock come from the same
 * catalog definition and shot tuning the live renderer and release read, so a
 * conflicting import is refused before the active profile or a saved moment changes.
 */
function assertApprovedShotCel(kind: 'shot' | 'shotDown', index: number, cel: Cel): void {
  const clip = moves[kind].cels;
  const approved = clip[index];
  const same = approved !== undefined && cel.duration === approved.duration && cel.pose === approved.pose &&
    cel.hit.length === approved.hit.length && cel.hit.every((box, i) => box.left === approved.hit[i]!.left &&
      box.bottom === approved.hit[i]!.bottom && box.right === approved.hit[i]!.right && box.top === approved.hit[i]!.top);
  if (same) return;
  const release = ms(kind === 'shot' ? combatData.shot.release : combatData.shot.down.release);
  const total = ms(clip.reduce((sum, entry) => sum + entry.duration, 0));
  const aim = kind === 'shot' ? 'выстрел Участкового' : 'выстрел Участкового вниз';
  if (approved === undefined) {
    throw new ProfileError(`Приём ${kind}, фаза ${index + 1}: ${aim} закреплён за утверждённым клипом (выпуск на ${release} мс, весь приём ${total} мс).`);
  }
  throw new ProfileError(`Приём ${kind}, фаза ${index + 1}: ${aim} закреплён за утверждённым клипом и не редактируется ` +
    `(выпуск на ${release} мс, весь приём ${total} мс); ожидались поза ${approved.pose} и ${ms(approved.duration)} мс, ` +
    `а профиль задаёт позу ${cel.pose} и ${ms(cel.duration)} мс.`);
}
function parseMove(kind: Attack, entry: unknown, legacy: boolean): Cel[] {
  const current = moves[kind], where = `Приём ${kind}`;
  let celsRaw: unknown;
  if (legacy) {
    celsRaw = entry;
  } else {
    if (!record(entry)) throw new ProfileError(`${where}: нет описания приёма.`);
    onlyKeys(entry, ['topology', 'cels'], where);
    if (!record(entry.topology)) throw new ProfileError(`${where}: нет сведений о совместимости.`);
    onlyKeys(entry.topology, ['phases', 'contacts', 'strikes'], `${where}: совместимость`);
    const topology = moveTopology(kind);
    equalList(entry.topology.phases, topology.phases, `${where}: состав фаз`);
    equalList(entry.topology.contacts, topology.contacts, `${where}: контакты`);
    if (entry.topology.strikes !== topology.strikes) throw new ProfileError(`${where}: число ударов не совпадает.`);
    celsRaw = entry.cels;
  }
  if (!Array.isArray(celsRaw)) throw new ProfileError(`${where}: фазы должны быть массивом.`);
  if (celsRaw.length !== current.cels.length) throw new ProfileError(`${where}: другое число фаз.`);
  return celsRaw.map((raw, index) => {
    const celWhere = `${where}, фаза ${index + 1}`;
    if (!record(raw)) throw new ProfileError(`${celWhere}: фаза должна быть объектом.`);
    onlyKeys(raw, ['phase', 'duration', 'pose', 'hit', 'hurt'], celWhere);
    if (raw.phase !== current.cels[index].phase) throw new ProfileError(`${celWhere}: другой порядок фаз.`);
    if (typeof raw.duration !== 'number' || !durationValid(raw.duration)) {
      throw new ProfileError(`${celWhere}: недопустимая длительность.`);
    }
    if (typeof raw.pose !== 'number' || !poseValid(kind, raw.pose)) throw new ProfileError(`${celWhere}: недопустимая поза.`);
    if (!Array.isArray(raw.hit)) throw new ProfileError(`${celWhere}: нет списка контактов.`);
    if (raw.hit.length !== current.cels[index].hit.length) throw new ProfileError(`${celWhere}: число контактов не совпадает.`);
    if (raw.hit.length && current.cels[index].phase !== 'active') throw new ProfileError(`${celWhere}: контакт допустим только в активной фазе.`);
    const hit = raw.hit.map((box, boxIndex) => parseBox(box, `${celWhere}, контакт ${boxIndex + 1}`));
    const cel: Cel = { phase: current.cels[index].phase, duration: raw.duration, pose: raw.pose, hurt: deriveHurt(kind, raw.pose), hit };
    if (kind === 'shot' || kind === 'shotDown') assertApprovedShotCel(kind, index, cel);
    return cel;
  });
}
export function parseMovesProfile(text: string): CelsSnapshot {
  if (text.length > MAX_PROFILE_BYTES) throw new ProfileError('Файл профиля больше 256 КБ.');
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new ProfileError('Файл не содержит корректный JSON.'); }
  return validateMovesProfile(root);
}
/** Validates an in-memory editor candidate without converting numbers through JSON. */
export function validateCelsSnapshot(snapshot: unknown): CelsSnapshot {
  return validateMovesProfile({ version: 1, moves: snapshot });
}
/** Validates an already parsed profile value without applying it; the training snapshot codec embeds the same profile. */
export function validateMovesProfile(root: unknown): CelsSnapshot {
  if (!record(root)) throw new ProfileError('Профиль должен быть JSON-объектом.');
  const version = root.version, legacy = version === 1;
  if (version !== 1 && version !== 2) throw new ProfileError('Неподдерживаемая версия профиля.');
  if (legacy) {
    onlyKeys(root, ['version', 'moves'], 'Профиль');
  } else {
    onlyKeys(root, ['kind', 'version', 'moves'], 'Профиль');
    if (root.kind !== MOVES_PROFILE_KIND) throw new ProfileError('Неизвестный тип профиля.');
  }
  if (!record(root.moves)) throw new ProfileError('В профиле нет объекта moves.');
  const kinds = Object.keys(moves) as Attack[];
  const unknown = Object.keys(root.moves).find(kind => !kinds.includes(kind as Attack));
  if (unknown !== undefined) throw new ProfileError(`Неизвестный приём: ${unknown}.`);
  const missing = kinds.find(kind => !(kind in (root.moves as Record<string, unknown>)));
  if (missing !== undefined) throw new ProfileError(`В профиле отсутствует приём ${missing}.`);
  const parsed = Object.fromEntries(kinds.map(kind => [kind, parseMove(kind, (root.moves as Record<string, unknown>)[kind], legacy)])) as CelsSnapshot;
  return parsed;
}
