import type { Trainer, TrainingHost } from './app.ts';
import { copyTraining, type Attack, type Fight, type FightView } from './model.ts';
import { actionDeadline, celAt, poseLimit, type Box, type CelsSnapshot, type MoveCatalog } from './moves.ts';
import { CelsHistory } from './history.ts';
import { MAX_PROFILE_BYTES, parseMovesProfile, serializeMovesProfile } from './profile.ts';
import { fighterGeometry } from './geometry.ts';
import { fighterMoveSeat } from './fighters.ts';
import { fighterName } from './presentation.ts';
import {
  MAX_SNAPSHOT_BYTES, parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, trainingSnapshotFileName, type TrainingSnapshot,
} from './snapshot.ts';

/** Remaining stun or live action time in milliseconds, using the same action deadline as the simulation. */
export function remainingTimingMs(f: FightView['player'], catalog: () => MoveCatalog): number {
  return Math.round(1000 * (f.stop + Math.max(f.stun, f.action ? actionDeadline(catalog()[f.action.kind], f.action.result) - f.action.time : 0)));
}

export function mountTraining(canvas: HTMLCanvasElement, host: TrainingHost, signal: AbortSignal): Trainer {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const mode = get<HTMLInputElement>('training-mode'), panel = get<HTMLDetailsElement>('training-panel');
  const dummy = get<HTMLSelectElement>('training-dummy'), speed = get<HTMLSelectElement>('training-speed');
  const freeze = get<HTMLButtonElement>('training-freeze'), step = get<HTMLButtonElement>('training-step');
  const exportMoment = get<HTMLButtonElement>('training-export'), importMoment = get<HTMLButtonElement>('training-import');
  const momentFile = get<HTMLInputElement>('training-import-file'), hitboxes = get<HTMLInputElement>('hitboxes');
  const status = get<HTMLOutputElement>('training-status'), stats = get<HTMLOutputElement>('training-stats');
  const attack = get<HTMLSelectElement>('edit-attack'), phase = get<HTMLSelectElement>('edit-phase');
  const duration = get<HTMLInputElement>('edit-duration'), pose = get<HTMLInputElement>('edit-pose');
  const undoButton = get<HTMLButtonElement>('edit-undo'), redoButton = get<HTMLButtonElement>('edit-redo');
  const importButton = get<HTMLButtonElement>('edit-import'), importFile = get<HTMLInputElement>('edit-import-file');
  const session = () => host.session();
  const catalog = () => session().moves;
  const history = new CelsHistory({ snapshot: () => session().profile(), apply: profile => session().applyProfile(profile) });
  const edges = ['left', 'bottom', 'right', 'top'] as const;
  const inputs = edges.map(edge => get<HTMLInputElement>(`edit-${edge}`));
  let frozen = false, saved: Fight | null = null, importEpoch = 0;
  let ownerNote: string | null = null;
  let drag: { id: number; index: number; x: number; y: number; box: Box; before: CelsSnapshot } | null = null;
  const kind = () => attack.value as Attack;
  const index = () => Number(phase.value);
  // Ownership, not the move family (#511): the actor is the seat whose occupant
  // declares the move. `null` means nobody in the current lineup executes it —
  // the editor then shows the unavailable state instead of freezing a fighter
  // into foreign art.
  const ownerSeat = (): 'p1' | 'p2' | null => fighterMoveSeat(host.fight().match, kind(), session().fighters);
  const actor = () => ownerSeat() === null ? null : ownerSeat() === 'p2' ? host.fight().worker : host.fight().player;
  const ownerLabel = (): string => {
    const seat = ownerSeat();
    if (!seat) return '';
    const character = seat === 'p2' ? host.fight().match.p2 : host.fight().match.p1;
    return `${fighterName(character)} · ${seat.toUpperCase()}`;
  };
  const active = () => !signal.aborted && mode.checked && host.fight().phase === 'fighting';
  // A newer file, edit, undo, restore, restart or close must win even if an older read finishes last.
  const invalidateImports = (): void => { importEpoch += 1; };
  const startImport = (file: File, maxBytes: number, tooBig: string, apply: (text: string, current: () => boolean) => void): void => {
    const epoch = ++importEpoch;
    const current = (): boolean => epoch === importEpoch && active();
    if (file.size > maxBytes) { status.textContent = tooBig; return; }
    void file.text().then(text => { if (current()) apply(text, current); }, () => { if (current()) status.textContent = 'Не удалось прочитать файл.'; });
  };
  function fields(): void {
    const selected = Math.min(index(), catalog()[kind()].cels.length - 1);
    const labels = { windup: 'Замах', active: 'Контакт', settle: 'Выдержка', recovery: 'Возврат' };
    phase.replaceChildren(...catalog()[kind()].cels.map((cel, i, cels) => {
      const option = document.createElement('option'); option.value = String(i);
      option.textContent = `${cels.length > 4 ? `${i + 1}. ` : ''}${labels[cel.phase]}`; return option;
    }));
    phase.value = String(selected);
    const cel = catalog()[kind()].cels[index()];
    duration.value = String(Math.round(cel.duration * 1000)); pose.value = String(cel.pose);
    pose.max = String(poseLimit(kind()));
    inputs.forEach((input, i) => { input.disabled = !cel.hit.length; input.value = String(cel.hit[0]?.[edges[i]] ?? 0); });
  }
  function refresh(): void {
    freeze.textContent = frozen ? 'ПУСТИТЬ' : 'ЗАМОРОЗИТЬ'; freeze.setAttribute('aria-pressed', String(frozen));
    freeze.disabled = !active(); step.disabled = !active() || !frozen;
    get<HTMLButtonElement>('training-save').disabled = !active();
    get<HTMLButtonElement>('training-load').disabled = !active() || !saved;
    for (const id of ['training-health', 'training-export', 'training-import', 'edit-import']) get<HTMLButtonElement>(id).disabled = !active();
    // The preview stages only on an owner: without one the editor offers the
    // unavailable state and points at the stand's lineup selector instead.
    const owned = ownerSeat() !== null;
    get<HTMLButtonElement>('edit-preview').disabled = !active() || !owned;
    undoButton.disabled = !active() || !history.canUndo;
    redoButton.disabled = !active() || !history.canRedo;
    const s = host.fight();
    const remaining = (f: FightView['player']) => remainingTimingMs(f, catalog);
    const names = { windup: 'замах', active: 'контакт', settle: 'выдержка', recovery: 'возврат' };
    const name = (f: FightView['player']) => f.action ? names[celAt(f.action.kind, f.action.time, catalog()).cel.phase] : 'стойка';
    stats.textContent = `${fighterName(s.match.p1)}: ${name(s.player)} / ${fighterName(s.match.p2)}: ${name(s.worker)} · остаток приёма/оглушения ${remaining(s.player)} мс / ${remaining(s.worker)} мс · ${s.training.gap ? 'ЕСТЬ РАЗРЫВ — МАНЕКЕН ЗАБЛОКИРОВАЛ' : `серия ${s.combo}`} · AI: ${s.brain.intent}`;
    const owner = owned ? ownerLabel() : null;
    if (owner !== ownerNote) {
      ownerNote = owner;
      status.textContent = owner ? `Превью приёма: ${owner}.` : 'В текущем составе приём никто не выполняет — выберите совместимый состав в селекторе состава.';
    }
  }
  function stop(): void {
    frozen = true; host.clear(); session().clearInput();
  }
  function preview(): void {
    if (!active() || ownerSeat() === null) return;
    stop();
    session().training.previewAction(kind(), index());
    dummy.value = 'idle';
    hitboxes.checked = true;
    host.draw(); refresh();
  }
  mode.addEventListener('change', () => { panel.hidden = !mode.checked; panel.open = mode.checked; frozen = false; drag = null; host.reset(); refresh(); }, { signal });
  dummy.addEventListener('change', () => {
    session().training.setDummy(dummy.value as Fight['training']['dummy']);
    host.draw(); refresh();
  }, { signal });
  freeze.addEventListener('click', () => { if (!active()) return; if (frozen) frozen = false; else stop(); host.draw(); refresh(); }, { signal });
  step.addEventListener('click', () => { if (active() && frozen) { host.step(); host.draw(); refresh(); } }, { signal });
  get('training-health').addEventListener('click', () => {
    if (!active()) return;
    session().training.restoreVitals();
    host.draw(); refresh();
  }, { signal });
  get('training-save').addEventListener('click', () => { if (active()) { saved = copyTraining(host.fight()); status.textContent = 'Момент сохранён.'; refresh(); } }, { signal });
  get('training-load').addEventListener('click', () => {
    if (!active() || !saved) return;
    invalidateImports();
    stop(); const restored = copyTraining(saved); dummy.value = restored.training.dummy; host.replace(restored); fields(); status.textContent = 'Момент восстановлен. Выполните шаг или пустите бой.'; refresh();
  }, { signal });
  exportMoment.addEventListener('click', () => {
    if (!active()) return;
    const s = host.fight();
    try {
      const url = URL.createObjectURL(new Blob([serializeTrainingSnapshot(s, { speed: speed.value === '0.25' ? 0.25 : 1, hitboxes: hitboxes.checked })], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = trainingSnapshotFileName(s); link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'Файл момента сохранён.';
    } catch (error) { status.textContent = (error as Error).message; }
  }, { signal });
  importMoment.addEventListener('click', () => { if (active()) momentFile.click(); }, { signal });
  momentFile.addEventListener('change', () => {
    const file = momentFile.files?.[0]; momentFile.value = '';
    if (!file || !active()) return;
    startImport(file, MAX_SNAPSHOT_BYTES, 'Файл момента больше 512 КБ.', (text, current) => {
      let snapshot: TrainingSnapshot;
      // The saved lineup and every seat contract resolve against the registry the live session runs.
      const fighters = session().fighters;
      try { snapshot = parseTrainingSnapshot(text, { fighters }); } catch (error) { if (current()) status.textContent = (error as Error).message; return; }
      if (!current()) return;
      const before = session().profile(); session().applyProfile(snapshot.profile); const changed = history.record(before);
      stop();
      const restored = restoreTrainingSnapshot(snapshot);
      dummy.value = restored.training.dummy; speed.value = String(snapshot.options.speed); hitboxes.checked = snapshot.options.hitboxes;
      host.replace(restored); fields();
      status.textContent = `Момент восстановлен из файла${changed ? ', профиль приёмов применён' : ''}. Выполните шаг или пустите бой.`;
    });
  }, { signal });
  for (const select of [attack, phase]) select.addEventListener('change', () => { drag = null; fields(); preview(); }, { signal });
  get('edit-preview').addEventListener('click', preview, { signal });
  for (const input of [duration, pose, ...inputs]) input.addEventListener('change', () => {
    invalidateImports();
    const before = session().profile();
    try {
      if (!input.value.trim()) throw new RangeError('Введите число.');
      const patch = input === duration ? { duration: Number(input.value) / 1000 } : input === pose ? { pose: Number(input.value) }
        : { hit: [Object.fromEntries(inputs.map((v, i) => [edges[i], Number(v.value)])) as unknown as Box] };
      session().editCel(kind(), index(), patch); history.record(before); status.textContent = 'Фаза обновлена. Изменения действуют и в бою.'; preview();
    } catch (error) { status.textContent = (error as Error).message; }
    fields();
  }, { signal });
  get('edit-defaults').addEventListener('click', () => {
    invalidateImports();
    const before = session().profile(); session().resetProfile(); history.record(before);
    fields(); preview(); status.textContent = 'Исходные фазы восстановлены.';
  }, { signal });
  get('edit-export').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([serializeMovesProfile(session().profile())], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'mu-boxer-moves.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, { signal });
  importButton.addEventListener('click', () => { if (active()) importFile.click(); }, { signal });
  importFile.addEventListener('change', () => {
    const file = importFile.files?.[0]; importFile.value = '';
    if (!file || !active()) return;
    startImport(file, MAX_PROFILE_BYTES, 'Файл профиля больше 256 КБ.', (text, current) => {
      let next: CelsSnapshot;
      try { next = parseMovesProfile(text); } catch (error) { if (current()) status.textContent = (error as Error).message; return; }
      if (!current()) return;
      const before = session().profile(); session().applyProfile(next);
      const changed = history.record(before);
      fields(); preview(); status.textContent = changed ? 'Профиль применён.' : 'Профиль не изменил настройки.';
    });
  }, { signal });
  const rewind = (direction: 'undo' | 'redo') => {
    if (!active() || (direction === 'undo' ? !history.canUndo : !history.canRedo)) return;
    invalidateImports();
    stop();
    const moved = direction === 'undo' ? history.undo() : history.redo();
    if (!moved) { refresh(); return; }
    fields(); preview();
    status.textContent = direction === 'undo' ? 'Правка отменена.' : 'Правка повторена.';
  };
  undoButton.addEventListener('click', () => rewind('undo'), { signal });
  redoButton.addEventListener('click', () => rewind('redo'), { signal });
  const point = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect(), width = Math.min(r.width, r.height * 16/9), height = width * 9/16;
    return { x: (e.clientX - r.left - (r.width - width)/2) * 1600 / width, y: 820 - (e.clientY - r.top - (r.height - height)/2) * 900 / height };
  };
  canvas.addEventListener('pointerdown', e => {
    const current = actor();
    if (!current || !active() || !frozen || !hitboxes.checked || catalog()[kind()].cels[index()].phase !== 'active' || current.action?.kind !== kind() || celAt(kind(), current.action!.time, catalog()).index !== index()) return;
    const p = point(e), b = fighterGeometry(current, false, catalog(), host.fight().match[ownerSeat() === 'p2' ? 'p2' : 'p1']).hit[0];
    if (!b || p.x < b.left || p.x > b.right || p.y < b.bottom || p.y > b.top) return;
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    invalidateImports();
    drag = { id: e.pointerId, index: index(), ...p, box: { ...catalog()[kind()].cels[index()].hit[0] }, before: session().profile() };
  }, { signal });
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId || !active() || !frozen) return;
    const current = actor();
    if (!current) return;
    const p = point(e), dx = (p.x - drag.x) * current.facing, dy = p.y - drag.y, b = drag.box;
    try { session().editCel(kind(), drag.index, { hit: [{ left: Math.round(b.left + dx), right: Math.round(b.right + dx), bottom: Math.round(b.bottom + dy), top: Math.round(b.top + dy) }] }); fields(); host.draw(); }
    catch { status.textContent = 'Зона должна оставаться в пределах редактора.'; }
  }, { signal });
  const endDrag = () => {
    if (!drag) return;
    history.record(drag.before); drag = null; refresh();
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, endDrag, { signal });
  fields();
  return { frozen: () => mode.checked && frozen, speed: () => mode.checked ? Number(speed.value) : 1, refresh,
    reset: () => { invalidateImports(); frozen = false; drag = null; refresh(); } };
}

/** DEV editor markup; the fight page and its test fixture mount it, the game host never does. */
export function trainingPanelMarkup(): string {
  return `  <details id="training-panel" class="training-panel" hidden lang="ru">
    <summary>ТРЕНИРОВКА И РЕДАКТОР ПРИЁМОВ</summary>
    <p class="training-note">Тренировка без лимита времени и нокаута. Опция начинает отдельный бой. Изменения фаз действуют до перезагрузки страницы. «Скачать момент» сохраняет текущий момент вместе с профилем приёмов в JSON-файл; «Импорт момента» проверяет файл и профиль целиком до применения и возвращает момент замороженным, без автозапуска. Нажатия, буфер и история команд не переносятся.</p>
    <div class="training-controls">
      <label>Манекен <select id="training-dummy"><option value="idle">Стоит</option><option value="guard">Всегда блокирует</option><option value="after-hit">Блок после первого попадания</option><option value="cpu">AI</option></select></label>
      <label>Скорость <select id="training-speed"><option value="1">1×</option><option value="0.25">¼×</option></select></label>
      <button id="training-freeze">ЗАМОРОЗИТЬ</button><button id="training-step" disabled>ШАГ · 1/120 с</button>
      <button id="training-health">ЗДОРОВЬЕ И ЗАЩИТА</button><button id="training-save">СОХРАНИТЬ МОМЕНТ</button><button id="training-load" disabled>ВОССТАНОВИТЬ</button><button id="training-export" disabled>СКАЧАТЬ МОМЕНТ</button><button id="training-import" disabled>ИМПОРТ МОМЕНТА</button><input id="training-import-file" type="file" accept="application/json,.json" hidden>
    </div>
    <p id="training-stats" aria-live="off"></p><output id="training-status" role="status"></output>
    <div class="move-editor">
      <label>Приём <select id="edit-attack"><option value="jab">Джеб</option><option value="cross">Второй лёгкий</option><option value="heavy">Сильный</option><option value="low">По ногам</option><option value="upper">Апперкот</option><option value="rising">Апперкот стоя · ↑ + J</option><option value="leadKick">Прямой передней ногой · N</option><option value="rearKick">Прямой задней ногой · M</option><option value="crouchKick">Прямой из приседа · ↓ + N</option><option value="crouchSweep">Подсечка с опорой · ↓ + назад + N</option><option value="doublePiston">Двойной поршень · вперёд ×2 + N</option><option value="heelSlide">Подкат пяткой · назад → вперёд + N</option><option value="long">Длинный прямой</option><option value="overhand">Размашистый сверху</option><option value="backfist">Бэкфист</option><option value="ram">Таранный прямой</option><option value="counter">Подшаг → двойка</option><option value="poke">Рабочий: тычок</option><option value="sweep">Рабочий: подсечка</option><option value="overhead">Рабочий: сверху</option><option value="thrust">Рабочий: дальний выпад</option><option value="spin">Рабочий: вертушка</option><option value="shove">Рабочий: отбой древком</option><option value="lowHigh">Рабочий: подсечка → сверху</option><option value="dirtFlick">Рабочий: подброс земли</option></select></label>
      <label>Фаза <select id="edit-phase"><option value="0">Замах</option><option value="1">Контакт</option><option value="2">Выдержка</option><option value="3">Возврат</option></select></label>
      <label>Длительность, мс <input id="edit-duration" type="number" min="9" max="2000" step="1"></label>
      <label>Поза <input id="edit-pose" type="number" min="0" max="25" step="1"></label>
      <label>Зона: слева <input id="edit-left" type="number" min="-600" max="599"></label>
      <label>Зона: снизу <input id="edit-bottom" type="number" min="0" max="799"></label>
      <label>Зона: справа <input id="edit-right" type="number" min="-599" max="600"></label>
      <label>Зона: сверху <input id="edit-top" type="number" min="1" max="800"></label>
    </div>
    <div class="training-controls"><button id="edit-preview">ПРЕДПРОСМОТР</button><button id="edit-undo" disabled>ОТМЕНИТЬ</button><button id="edit-redo" disabled>ПОВТОРИТЬ</button><button id="edit-defaults">ИСХОДНЫЕ ФАЗЫ</button><button id="edit-import" disabled>ИМПОРТ JSON</button><input id="edit-import-file" type="file" accept="application/json,.json" hidden><button id="edit-export">СКАЧАТЬ JSON</button></div>
    <p class="training-note">Выбор фазы замораживает бой и ставит бойцов на отметки. Для управления с клавиатуры нажмите арену. В фазе контакта красный прямоугольник можно перетаскивать на арене; числа меняют его размер. Остаток приёма/оглушения включает остановку от попадания, не учитывает полёт. Импорт принимает текущий профиль и совместимый старый экспорт; отмена и повтор возвращают целые правки, импорт — одной операцией.</p>
  </details>`;
}
