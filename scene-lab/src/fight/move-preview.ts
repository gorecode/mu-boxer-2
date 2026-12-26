import { createFight, idleInput, sessionOf, type Fight } from './model.ts';
import { moves, type Attack } from './moves.ts';
import { combatData } from './combat-data.ts';
import { dashTravelSeconds } from './dash.ts';
import { FIGHTERS, fighterIds } from './fighters.ts';
import type { CharacterId } from './types.ts';
import {
  contactDistance, PREVIEW_ACTOR_X, PREVIEW_TAIL_SECONDS, previewSteps, ScenePlayback,
  type IsolatedScene,
} from './scene-preview.ts';

/**
 * Isolated move previews for the pause guide: a fresh training fight per
 * scene, stepped at the simulation rate. The game guide renders these with
 * the regular renderer; the DEV viewer keeps its richer scenario harness.
 */
export type PreviewScene = IsolatedScene;

/** Seat the fighter who actually owns the previewed grant. */
function previewOwner(move: Attack | undefined, character?: CharacterId): CharacterId {
  if (character) return character;
  if (!move) return 'boxer';
  for (const id of fighterIds()) {
    if ((FIGHTERS.descriptor(id).grants as readonly string[]).includes(move)) return id as CharacterId;
  }
  return 'boxer';
}

function seatPreview(fight: Fight, character: CharacterId): void {
  fight.match.p1 = character;
}

/** Contact scene of one move: both fighters face each other at the move's reach. */
function attackScene(move: Attack, character?: CharacterId): PreviewScene {
  const kind = moves[move];
  const distance = move === 'banditSideThrow' ? 190 : move === 'angelikaBackToMark' ? 210 : move === 'angelikaStarlight' ? 200 : contactDistance(move);
  const owner = previewOwner(move, character);
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      seatPreview(fight, owner);
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: move, time: 0, connected: false };
      return fight;
    },
  };
}

function blockScene(character?: CharacterId): PreviewScene {
  return {
    steps: previewSteps(1.2),
    input: () => ({ ...idleInput(), block: true }),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      seatPreview(fight, character ?? 'boxer');
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = 900; fight.worker.facing = -1;
      return fight;
    },
  };
}

/**
 * The Officer shot scene (#521): the granted shooter stages the real release
 * through the session's own request boundary, so the preview shows the approved
 * clip, the muzzle flash and the resolved contact outcome like the game does.
 */
function shotScene(): PreviewScene {
  const kind = moves.shot;
  const distance = combatData.shot.muzzle.ahead + combatData.shot.range * .7;
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      if (!sessionOf(fight).requestShot('p1')) throw new Error('The shot preview could not stage the granted Officer shot');
      return fight;
    },
  };
}

/**
 * The Officer downward-shot scene (#522): the granted shooter stages the real
 * release at the preview-like spacing against a crouching target, so the guide
 * shows the approved down-aim cel, the descending muzzle flash and the resolved
 * contact exactly like the game resolves them.
 */
function shotDownScene(): PreviewScene {
  const kind = moves.shotDown;
  const distance = 415;
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.worker.crouch = true;
      if (!sessionOf(fight).requestShotDown('p1')) throw new Error('The down-shot preview could not stage the granted Officer aim');
      return fight;
    },
  };
}

/**
 * The shepherd call scene (#569): the granted Officer stages the real call and
 * the whole run, contact, hold and leave through the session boundary, so the
 * pause guide shows the pinned turn/whistle cels and the approved dog.
 */
function dogSummonScene(): PreviewScene {
  return {
    steps: previewSteps(3.2),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + 520); fight.worker.facing = -1;
      if (!sessionOf(fight).requestDogSummon('p1')) throw new Error('The dog preview could not stage the granted Officer call');
      return fight;
    },
  };
}

/** The dash scene (#441): one press of «dodge» toward a close opponent, then the whole three-phase dash. */
function dashScene(character?: CharacterId): PreviewScene {
  const tuning = combatData.dash;
  const distance = 180;
  const press = previewSteps(.15);
  return {
    steps: press + previewSteps(tuning.startup + dashTravelSeconds(distance) + tuning.recovery + PREVIEW_TAIL_SECONDS),
    input: step => step === press ? { ...idleInput(), right: true, dodge: true } : idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      seatPreview(fight, character ?? 'boxer');
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = PREVIEW_ACTOR_X + distance; fight.worker.facing = -1;
      return fight;
    },
  };
}

/**
 * The Officer baton single scene (#654): the granted Officer stages the ordinary
 * heavy action against a standing target at its own contact distance, so the
 * pause guide shows the four approved keys with the measured envelope and the
 * resolved contact like the fight does.
 */
function batonScene(): PreviewScene {
  const kind = moves.baton;
  const distance = contactDistance('baton');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: 'baton', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer crouching uppercut scene (#675): the granted Officer stages the
 * rise from the grounded crouch against a standing target at its own contact
 * distance, so a guide or DEV preview shows the approved five keys, the measured
 * envelope and the launch like the fight does.
 */
function batonUpperScene(): PreviewScene {
  const kind = moves.batonUpper;
  const distance = contactDistance('batonUpper');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.crouch = true;
      fight.player.action = { kind: 'batonUpper', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer standing baton uppercut scene (#674): the granted Officer stages
 * the draw, the ascending swing, the follow-through and the stow against a
 * standing target at its own contact distance, so a guide or DEV preview shows
 * the approved five keys, the measured envelope and the launch like the fight does.
 */
function batonUpperStandScene(): PreviewScene {
  const kind = moves.batonUpperStand;
  const distance = contactDistance('batonUpperStand');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: 'batonUpperStand', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer closing baton lunge scene (#734): the granted Officer stages the
 * approved draw, the low forward slide, the extended contact and the recovery
 * against a standing target beyond the stationary baton's reach, so a guide or
 * DEV preview shows the closing slide and the measured contact like the fight does.
 */
function batonLungeScene(): PreviewScene {
  const kind = moves.batonLunge;
  const distance = Math.min(760, contactDistance('batonLunge') + 200);
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: 'batonLunge', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer crouch kick scene (#680): the granted Officer stages the short
 * low kick from the held crouch against a standing target at its own contact
 * distance, so a guide or DEV preview shows the approved two keys, the measured
 * envelope and the resolved contact like the fight does.
 */
function officerCrouchKickScene(): PreviewScene {
  const kind = moves.officerCrouchKick;
  const distance = contactDistance('officerCrouchKick');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.crouch = true;
      fight.player.action = { kind: 'officerCrouchKick', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer standing lead kick scene (#678): the granted Officer stages the
 * standing front-leg kick against a standing target at its own contact
 * distance, so a guide or DEV preview shows the approved two keys, the
 * measured envelope and the resolved contact like the fight does.
 */
function officerLeadKickScene(): PreviewScene {
  const kind = moves.officerLeadKick;
  const distance = contactDistance('officerLeadKick');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: 'officerLeadKick', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer standing rear kick scene (#679): the granted Officer stages the
 * approved rear-leg straight from a standing stance against a target at its own
 * contact distance, so a guide or DEV preview shows the two keys, the measured
 * envelope and the resolved mid contact like the fight does.
 */
function officerRearKickScene(): PreviewScene {
  const kind = moves.officerRearKick;
  const distance = contactDistance('officerRearKick');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: 'officerRearKick', time: 0, connected: false };
      return fight;
    },
  };
}

/**
 * The Officer crouch punch scene (#677): the granted Officer stages the short
 * low punch from the held crouch against a standing target at its own contact
 * distance, so a guide or DEV preview shows the approved two keys, the measured
 * envelope and the resolved contact like the fight does.
 */
function officerCrouchPunchScene(): PreviewScene {
  const kind = moves.officerCrouchPunch;
  const distance = contactDistance('officerCrouchPunch');
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.match.p1 = 'officer';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.crouch = true;
      fight.player.action = { kind: 'officerCrouchPunch', time: 0, connected: false };
      return fight;
    },
  };
}

/** A move preview, the standing-block preview, the dash preview or an Officer shot, baton, both uppercuts, the closing lunge, crouch-kick, standing- and rear-kick or crouch-punch scene; the series card previews a jab. */
export function previewScene(id: string, character?: CharacterId): PreviewScene {
  if (id === 'block') return blockScene(character);
  if (id === 'dash') return dashScene(character);
  if (id === 'shot') return shotScene();
  if (id === 'shotDown') return shotDownScene();
  if (id === 'dogSummon') return dogSummonScene();
  if (id === 'baton') return batonScene();
  if (id === 'batonUpper') return batonUpperScene();
  if (id === 'batonUpperStand') return batonUpperStandScene();
  if (id === 'batonLunge') return batonLungeScene();
  if (id === 'officerCrouchKick') return officerCrouchKickScene();
  if (id === 'officerLeadKick') return officerLeadKickScene();
  if (id === 'officerRearKick') return officerRearKickScene();
  if (id === 'officerCrouchPunch') return officerCrouchPunchScene();
  return attackScene(id === 'series' ? 'jab' : id as Attack, character);
}

/** Looping playback over one scene; the guide drops leftover time at the loop start. */
export class MovePreview {
  private readonly playback: ScenePlayback;

  constructor(scene: PreviewScene) {
    this.playback = new ScenePlayback(scene, { remainder: 'reset' });
  }

  get state(): Fight { return this.playback.state; }
  get totalSteps(): number { return this.playback.totalSteps; }
  get currentStep(): number { return this.playback.currentStep; }
  get playing(): boolean { return this.playback.playing; }

  get loop(): boolean { return this.playback.loop; }
  set loop(value: boolean) { this.playback.loop = value; }

  play(): void { this.playback.play(); }
  pause(): void { this.playback.pause(); }
  advance(dtReal: number): void { this.playback.advance(dtReal); }
  seek(target: number): void { this.playback.seek(target); }
}
