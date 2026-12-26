import { combatData } from './combat-data.ts';
import type { Attack } from './moves.ts';
import type { Input, PressButton } from './model.ts';
export const maxChain = combatData.commands.maxChain;
/**
 * Finite ground series: a continuation is accepted only when the landed kinds
 * are the start of one recipe and `next` is its following link. No cancel graph
 * grows beyond the listed endings.
 */
export function continuesRecipe(prefix: readonly Attack[], next: Attack): boolean {
  return combatData.commands.combo.recipes.some(recipe =>
    recipe.moves.length > prefix.length && recipe.moves[prefix.length] === next &&
    prefix.every((kind, index) => recipe.moves[index] === kind));
}
/** True when the kinds are the start of some recipe, so a series may keep going. */
export function startsRecipe(prefix: readonly Attack[]): boolean {
  return combatData.commands.combo.recipes.some(recipe =>
    recipe.moves.length >= prefix.length && prefix.every((kind, index) => recipe.moves[index] === kind));
}
/** Damage of a continuation link; `undefined` keeps the ordinary move damage. */
export function comboDamage(kind: Attack): number | undefined { return combatData.commands.combo.damage[kind]; }
/** Startup of a continuation link before its first active cel; `undefined` keeps the ordinary windup. */
export function comboWindup(kind: Attack): number | undefined { return combatData.commands.combo.windup[kind]; }
export interface CommandState { forward: boolean; back: boolean; down: boolean; facing: number; forwardTap: number; forwardDouble: number; backTap: number; backForward: number; forwardBack: number; downTap: number; downBack: number; modifier: 'upper' | 'overhand' | 'backfist' | null; modifierUntil: number; heldModifier: CommandState['modifier'] }
export const commandState = (): CommandState => ({ forward: false, back: false, down: false, facing: 0, forwardTap: -Infinity, forwardDouble: -Infinity, backTap: -Infinity, backForward: -Infinity, forwardBack: -Infinity, downTap: -Infinity, downBack: -Infinity, modifier: null, modifierUntil: -Infinity, heldModifier: null });
/** Re-anchors held directions when the side changes; returns true when a previous facing was replaced. */
export function rebaseDirections(state: CommandState, input: Input, facing: number): boolean {
  if (state.facing === facing) return false;
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  const replaced = state.facing !== 0;
  if (replaced) Object.assign(state, commandState(), { facing, forward, back });
  else state.facing = facing;
  return replaced;
}
export function observeDirections(state: CommandState, input: Input, facing: number, now: number): void {
  if (rebaseDirections(state, input, facing)) return;
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (forward && !state.forward) {
    state.forwardDouble = now - state.forwardTap <= combatData.commands.directionWindow ? now : -Infinity;
    state.backForward = now - state.backTap <= combatData.commands.directionWindow ? now : -Infinity;
    state.forwardTap = now;
    state.backTap = -Infinity;
    state.forwardBack = -Infinity;
    // A relative Forward tap closes the Down → Back history of Last Dance (#1188).
    state.downBack = -Infinity;
  }
  state.forward = forward;
  if (back && !state.back) {
    state.forwardBack = now - state.forwardTap <= combatData.commands.directionWindow ? now : -Infinity;
    state.backTap = now;
    state.forwardTap = state.forwardDouble = state.backForward = -Infinity;
    // Down → Back inside the shared direction window completes the Last Dance history (#1188).
    state.downBack = now - state.downTap <= combatData.commands.directionWindow ? now : -Infinity;
  }
  state.back = back;
  // The Down tap owns its own stamp: it must survive while Down itself is held.
  if (input.down && !state.down) { state.downTap = now; state.downBack = -Infinity; }
  state.down = input.down;
  if (input.block || input.up || input.down || input.left && input.right) { state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity; }
  if (input.block || input.up || input.left && input.right) { state.downTap = state.downBack = -Infinity; }
  const modifier = input.down ? 'upper' : input.up ? 'overhand' : back ? 'backfist' : null;
  if (input.block || forward) { state.modifier = null; state.modifierUntil = -Infinity; }
  else if (modifier || state.heldModifier) { state.modifier = modifier ?? state.heldModifier; state.modifierUntil = now + combatData.commands.modifierWindow; }
  state.heldModifier = input.block || forward ? null : modifier;
}
export function lightCommand(state: CommandState, input: Input, facing: number, now: number, grounded = true): 'light' | 'low' | 'ram' | 'counter' | 'rising' {
  if (grounded && input.down) return 'low';
  if (!grounded || input.block) return 'light';
  if (input.up || state.modifier === 'overhand' && now <= state.modifierUntil) return 'rising';
  if (input.left && input.right) return 'light';
  const back = facing === 1 ? input.left : input.right;
  const kind = !back && now - state.backForward <= combatData.commands.specialWindow && state.backForward >= state.forwardDouble ? 'counter'
    : !back && now - state.forwardDouble <= combatData.commands.specialWindow ? 'ram' : null;
  if (!kind) return 'light';
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity;
  return kind;
}
export function heavyCommand(state: CommandState, input: Input, facing: number, now: number, grounded = true): NonNullable<Input['attackPressed']> {
  if (input.down) return 'upper';
  if (input.up) return 'overhand';
  if (grounded && state.modifier && now <= state.modifierUntil) return state.modifier;
  if (now - state.forwardDouble <= combatData.commands.specialWindow && !(facing === 1 ? input.left : input.right)) {
    state.forwardDouble = -Infinity; state.forwardTap = -Infinity;
    return 'long';
  }
  return (facing === 1 ? input.left && !input.right : input.right && !input.left) ? 'backfist' : 'heavy';
}
/**
 * The Slider's Underfoot chord (#973): grounded relative Back → Forward + Lead
 * Kick, the same directional grammar as the Boxer heel slide. A resolved chord
 * consumes the taps so one sequence starts one slide.
 */
export function sliderKneeSlideChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (back || now - state.backForward > combatData.commands.specialWindow || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity;
  return true;
}
/**
 * The Slider's Double Plunge chord (#979): grounded relative Forward → Forward
 * + Lead Kick. Back → Forward stays Underfoot, a held Back refuses, and a
 * resolved chord consumes the taps so one sequence starts one plunge.
 */
export function sliderDoublePlungeChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (back || now - state.forwardDouble > combatData.commands.specialWindow) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}
/** Grounded Forward → Back + Heavy; a held Forward refuses, and a resolved chord consumes the taps. */
export function sliderHairWhirlChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (forward || now - state.forwardBack > combatData.commands.specialWindow || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}
/**
 * Grandma's Stool Backflip chord (#1142): grounded relative Forward → Back + Heavy,
 * reading the shared relative direction history so keyboard, pad and touch follow
 * the same window and recency rules. Held Forward, Down, Up, guard or both sides
 * refuse it; a resolved chord consumes all direction stamps so one sequence starts
 * one cast and never leaves stamps for Queue, Ticket or plain Heavy. Held Back at
 * the press is the natural end of the Forward → Back motion and stays legal.
 */
export function grandmaStoolBackflipChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (forward || now - state.forwardBack > combatData.commands.specialWindow || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}
/**
 * Grandma's Umbrella Flight chord (#1143): grounded relative Forward → Back +
 * Rear Kick from the standing stance, reading the shared relative direction
 * history so keyboard, pad and touch follow the same window and recency rules.
 * Held Forward, Down, Up, guard or both sides refuse it; a resolved chord
 * consumes all direction stamps so one sequence starts one lift-off and never
 * leaves stamps for Stool Backflip, Queue, Ticket or plain Rear Kick. Held Back
 * at the press is the natural end of the Forward → Back motion and stays legal.
 */
export function grandmaUmbrellaFlightChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (forward || now - state.forwardBack > combatData.commands.specialWindow || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}
/**
 * The Bandit's Offscreen belly drop chord (#1127): grounded relative Forward → Back +
 * Rear Kick from the standing stance through the shared directional-history grammar,
 * so keyboard, pad and touch read the same window and recency rules. Held Forward,
 * Down, Up, guard or both sides refuse it; held Back at the press is the natural end
 * of the motion and stays legal. A resolved chord consumes all direction stamps so
 * one sequence starts one drop and the next plain Rear Kick keeps `banditShoePress`.
 */
export function banditSkyBellyChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (forward || now - state.forwardBack > combatData.commands.specialWindow || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

export function kickCommand(state: CommandState, input: Input, facing: number, now: number, grounded = true, rear = false): 'leadKick' | 'rearKick' | 'doublePiston' | 'heelSlide' | 'crouchKick' | 'crouchSweep' {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (grounded && input.down && !rear) return back ? 'crouchSweep' : 'crouchKick';
  if (rear) return 'rearKick';
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return 'leadKick';
  const kind = !back && now - state.backForward <= combatData.commands.specialWindow && state.backForward >= state.forwardDouble ? 'heelSlide'
    : !back && now - state.forwardDouble <= combatData.commands.specialWindow ? 'doublePiston' : null;
  if (!kind) return 'leadKick';
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity;
  return kind;
}
/**
 * Human Worker profile on the existing worker moves: a weapon-strike layout on the same four
 * buttons, reusing the shared windows, taps and relative directions. No new strikes and no
 * Boxer kinds: light→poke, heavy→shove, leadKick→sweep, rearKick→overhead, ↓+heavy→lowHigh,
 * forward-forward+light→thrust, forward-forward+heavy→spin, back-forward+light→dirtFlick.
 * The back→forward taps take the light press over the double-forward lunge, exactly like the
 * Boxer's counter takes it over the ram.
 */
export function workerCommand(state: CommandState, input: Input, facing: number, now: number, grounded: boolean, button: PressButton): Attack {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  const doubleForward = !back && now - state.forwardDouble <= combatData.commands.specialWindow;
  const backForward = !back && now - state.backForward <= combatData.commands.specialWindow && state.backForward >= state.forwardDouble;
  if (button === 'light') {
    if (grounded && backForward) { state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity; return 'dirtFlick'; }
    if (grounded && doubleForward) { state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity; return 'thrust'; }
    return 'poke';
  }
  if (button === 'heavy') {
    if (grounded && input.down) return 'lowHigh';
    if (grounded && doubleForward) { state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity; return 'spin'; }
    return 'shove';
  }
  return button === 'leadKick' ? 'sweep' : 'overhead';
}

/** The back → forward window of the Officer chord, read without consuming its stamps. */
export function officerChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  return grounded && !back && now - state.backForward <= combatData.commands.specialWindow && state.backForward >= state.forwardDouble;
}

/** The mirrored forward → back window of the downward aim, read without consuming its stamps (#522). */
export function officerChordDown(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  return grounded && !forward && now - state.forwardBack <= combatData.commands.specialWindow && state.forwardBack >= state.backForward;
}

/**
 * The Officer's forward → forward closing lunge window (#734): the shared
 * double-forward taps of the Worker's thrust and spin, asked with the heavy
 * button. A seat that does not own the lunge keeps the plain heavy press; a
 * resolved chord consumes the taps so one sequence starts one move.
 */
export function officerLungeChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || now - state.forwardDouble > combatData.commands.specialWindow) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * The Officer's forward → forward Case Closed window (#733): the same shared
 * double-forward taps as the closing lunge, asked with the light button. The
 * chord opens only without Down/Up, so the crouching punch and the standing
 * baton launcher keep their plain routes; a resolved chord consumes the taps so
 * one sequence starts one move.
 */
export function officerFolderChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || now - state.forwardDouble > combatData.commands.specialWindow) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/** Which aim the currently open chord window asks for; `null` when neither window is open (#627). */
export function officerChordAim(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): 'shot' | 'shotDown' | null {
  if (!officerChordDown(state, input, facing, now, grounded) && !officerChord(state, input, facing, now, grounded)) return null;
  return state.forwardBack >= state.backForward ? 'shotDown' : 'shot';
}

/**
 * The Slider's back → forward scream window (#970): the shared relative
 * back → forward taps of the Worker's dirt flick and the Boxer's counter,
 * asked with the heavy button from a grounded standing stance. The chord opens
 * only without a held Back (the forward tap of the sequence points the stance
 * forward), Down and the guard keep their own routes, and a resolved chord
 * consumes the taps so one sequence starts one move — the plain neutral heavy
 * press keeps the Encore.
 */
export function sliderScreamChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = -Infinity;
  return true;
}

/**
 * The Slider's forward → forward Mane Windmill window (#977): the shared
 * double-forward taps of the Worker's thrust and spin and the Animator's Air
 * Wheel, asked with the Heavy button from a grounded standing stance. The
 * chord opens only without a held Back, Down, Up or the guard, so the crouch
 * keeps its own routes; a resolved chord consumes the taps so one sequence
 * starts one finite three-lash series — the plain neutral heavy press keeps
 * the Encore.
 */
export function sliderManeWindmillChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || now - state.forwardDouble > combatData.commands.specialWindow) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * The Bandit's Belly Shove chord (#1123): grounded relative Back → Forward +
 * Light from the standing stance, read without a held Back, Down, Up, guard or
 * both sides and after any newer double-forward tap (`backForward >= forwardDouble`).
 * A resolved chord consumes its taps so one sequence starts one shove and the
 * next plain Light press returns to ordinary hand alternation.
 */
export function banditBellyShoveChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Umbrella Poke chord (#1140): grounded relative Back → Forward +
 * Lead Kick from the standing stance, reading the shared relative direction
 * history so keyboard, pad and touch follow the same window and recency rules.
 * Held Back, Down, Up, guard or both sides refuse it; a resolved chord consumes
 * all direction stamps so one sequence starts one thrust and never leaves
 * stamps for Ticket, Queue, Trolley Ride, Stool, Pop or plain Lead Kick.
 * Forward may still be held or released at the press.
 */
export function grandmaUmbrellaPokeChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Umbrella Boomerang chord (#1141): grounded relative Back → Forward +
 * Rear Kick from the standing stance, reading the shared relative direction
 * history so keyboard, pad and touch follow the same window and recency rules.
 * Held Back, Down, Up, guard or both sides refuse it; a resolved chord consumes
 * all direction stamps so one sequence starts one throw and never leaves
 * stamps for Ticket, Queue, Trolley Wrap, Pop, Poke, Flight or plain Rear Kick.
 * Forward may still be held or released at the press.
 */
export function grandmaUmbrellaBoomerangChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Umbrella Pop chord (#1139): grounded relative Forward → Back +
 * Light from the standing stance, read without a held Forward, Down, Up, guard
 * or both sides and after any newer Back → Forward tap. A resolved chord
 * consumes its taps so one sequence starts one bloom and the next plain Light
 * returns to ordinary palm alternation.
 */
export function grandmaUmbrellaPopChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || forward || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardBack <= combatData.commands.specialWindow) || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Angelika's Take It from the Top («Сначала», #1179) chord: grounded relative
 * Back → Forward + Heavy from the standing stance through the shared
 * directional-history grammar so keyboard, pad and touch read the same window
 * and recency rules. Held Back, Down, Up, guard or both sides refuse it (so plain
 * Down+Heavy keeps Crouch Elbow and neutral Heavy keeps Shoulder Bump); relative
 * Forward may be held or released at the press. A resolved chord consumes all
 * direction stamps so one sequence starts one special and never leaves stamps
 * for ordinary Heavy or sibling chords. A denied chord consumes nothing.
 */
export function angelikaStartAgainChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Trolley Ride chord (#1137): grounded relative Forward → Forward +
 * Lead Kick from the standing stance, read without a held Back, Down, Up, guard
 * or both sides and after any newer Back → Forward tap. Forward may still be
 * held or released at the press. A resolved chord consumes its forward stamps
 * so one sequence starts one ride and the next plain Lead Kick returns to the
 * standing scuff.
 */
export function grandmaTrolleyRideChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardDouble <= combatData.commands.specialWindow) || state.forwardDouble <= state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Trolley Wrap chord (#1138): grounded relative Back → Forward +
 * Heavy from the standing stance, reading the shared relative direction history
 * so keyboard, pad and touch follow the same window and recency rules. Held
 * Back, Down, Up, guard or both sides refuse it; a resolved chord consumes all
 * direction stamps so one sequence starts one push and never leaves stamps for
 * Queue, Stool, Ticket or plain Heavy. Forward may still be held or released
 * at the press.
 */
export function grandmaTrolleyWrapChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * The Bandit's Running Headbutt chord (#1125): grounded relative Forward →
 * Forward + Heavy from the standing stance, read without a held Back, Down,
 * Up, guard or both sides (`forwardDouble` set by the second relative Forward
 * tap inside `directionWindow` and still inside `specialWindow`). Forward may
 * still be held or released at the press. Back → Forward clears `forwardDouble`
 * and Forward → Back also clears `forwardDouble`, so the Belly Shove, ground
 * shockwave and red-can histories never collide with this chord and their
 * stamps stay untouched here. A resolved chord consumes its forward stamps so
 * one sequence starts one headbutt.
 */
export function banditGroundWaveChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

export function banditHeadlongChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardDouble <= combatData.commands.specialWindow)) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Bandit's Rolling knockdown and side transfer («Кувырком», #1128) chord:
 * grounded standing relative Forward → Forward + Lead Kick through the shared
 * directional-history grammar so keyboard, pad and touch read the same double-tap
 * window and press window. Held Back, Down, Up, guard or both sides refuse it;
 * relative Forward may be held or released at the press. A resolved chord
 * consumes all direction stamps so one sequence starts one roll and never leaks
 * into Running Headbutt, plain Lead Kick or any sibling chord. A denied chord
 * consumes nothing.
 */
export function banditTumbleChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardDouble <= combatData.commands.specialWindow)) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Bandit's Floor slab projectile («Кусок пола», #1129) chord: grounded standing
 * relative Back → Forward + Rear Kick through the shared directional-history
 * grammar so keyboard, pad and touch read the same window and recency rules.
 * Held Back, Down, Up, guard or both sides refuse it; relative Forward may be
 * held or released at the press. Disjoint from Sky Belly (`forwardBack` vs
 * `backForward`) and Ground Wave / Belly Shove (`rearKick` vs Heavy / Light).
 * A resolved chord consumes all direction stamps so one sequence starts one
 * throw and never leaks into Sky Belly, plain Rear Kick or any sibling chord.
 * A denied chord consumes nothing.
 */
export function banditSideThrowChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || forward || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardBack <= combatData.commands.specialWindow) || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Angelika's Last Dance («Последний танец», #1188) chord: grounded standing
 * relative Down → Back + Heavy, read through the shared directional-history
 * grammar so keyboard, pad and touch follow the same window and recency rules.
 * The complete history takes the press before the simpler Back + Heavy binding
 * (#1186) and before every other heavy route; a held Down keeps the crouching
 * heavy, a later Forward tap closes the history, and Back may be held or
 * released at the press. A resolved chord consumes all direction stamps so one
 * sequence starts one cast and never leaves stamps for a sibling chord; a
 * denied chord consumes nothing.
 */
export function angelikaLastDanceChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  if (!grounded || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.downBack <= combatData.commands.specialWindow) || state.downBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  state.downTap = state.downBack = -Infinity;
  return true;
}

/**
 * Angelika's Back to Your Mark chord (#1178): grounded relative Forward →
 * Forward + Light from the standing stance, through the shared
 * directional-history grammar so keyboard, pad and touch read the same
 * double-tap window and press window. Held Back, Down, Up, guard or both sides
 * refuse it; relative Forward may be held or released at the press. A resolved
 * chord consumes all direction stamps so one sequence starts one invitation and
 * never leaks into a sibling chord or the plain standing Light alternation.
 */
export function angelikaBackToMarkChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardDouble <= combatData.commands.specialWindow)) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Angelika's Starlight Entrance chord (#1184): grounded relative Back → Forward
 * + Rear Kick from the standing stance, through the shared directional-history
 * grammar so keyboard, pad and touch read the same window and press window.
 * Held Back, Down, Up, guard or both sides refuse it; relative Forward may be
 * held or released at the press. Disjoint from Take It from the Top's Back →
 * Forward + Heavy (#1179) and from neutral/crouching Rear Kick. A resolved chord
 * consumes all direction stamps so one sequence starts one lapel grip.
 */
export function angelikaStarlightChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

export function banditFloorTileChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Angelika's Hot Set chord (#1180): grounded standing relative Back → Forward
 * + Lead Kick through the shared direction history so keyboard, pad and touch
 * follow one window. Held Back, Down, Up, guard or both sides refuse it;
 * relative Forward may remain held or be released at the press. A resolved
 * chord consumes all direction stamps so one sequence starts one volley and
 * never leaks into plain Lead Kick or the crouching slipper route. A denied
 * chord consumes nothing.
 */
export function angelikaHotSetChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.backForward <= combatData.commands.specialWindow) || state.backForward < state.forwardDouble) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Bandit's Red '9' can («Красная девятка», #1130) chord: grounded relative
 * Forward → Back + Heavy through the shared directional-history grammar so
 * keyboard, pad and touch read the same window and recency rules. Held Forward,
 * Down, Up, guard or both sides refuse it; held Back at the press is the natural
 * end of Forward → Back and stays legal. Disjoint from Ground Wave / Headlong
 * (Back → Forward and Forward → Forward clear `forwardBack` / set `backForward` or
 * `forwardDouble` later) and Sky Belly (`rearKick` vs Heavy). A resolved chord
 * consumes all direction stamps so one sequence starts one can and never leaks
 * into Ground Wave, Headlong or plain Heavy; a denied grammar consumes nothing.
 */
export function banditNineCanChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const forward = facing === 1 ? input.right && !input.left : input.left && !input.right;
  if (!grounded || input.block || input.down || input.up || input.left && input.right) return false;
  if (forward || !(now - state.forwardBack <= combatData.commands.specialWindow) || state.forwardBack < state.backForward) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * Grandma's Low Tumble chord (#1144): grounded relative Forward → Forward + Light
 * through the shared command history, so keyboard, pad and touch read the same
 * double-tap window (`directionWindow`) and press window (`specialWindow`).
 * Held Back, Down, Up, guard or both sides refuse it; relative Forward may be
 * held or released at the press. A resolved chord consumes its direction stamps
 * so one sequence starts one roll and never leaks into Ticket, Umbrella Pop or
 * the standing palm alternation.
 */
export function grandmaLowTumbleChord(state: CommandState, input: Input, facing: number, now: number, grounded = true): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.up || input.block || input.left && input.right) return false;
  if (!(now - state.forwardDouble <= combatData.commands.specialWindow)) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/**
 * The stance a melee route starts from (#716): the held crouch or the stance.
 */
export type MeleeStance = 'standing' | 'crouched';
/**
 * How a melee route may enter: a `standalone` route opens its own series (and
 * may still continue one when a recipe names it), a `link` route never starts
 * alone — it continues a landed recipe prefix or nothing.
 */
export type MeleeEntry = 'standalone' | 'link';
/**
 * The stance change the route's own start performs: the crouching launcher
 * rises out of the held crouch and finishes upright (#675), every other route
 * holds the stance it started from.
 */
export type MeleeTransition = 'hold' | 'rise';
/** The declared start contract of one Officer melee route (#716). */
export interface MeleeRoute { stance: MeleeStance; entry: MeleeEntry; transition: MeleeTransition }

/**
 * The melee route table of the Officer kit (#716): the stance each route starts
 * from, its standalone or link entry and the stance change its start performs.
 * The human resolver, a direct macro and a CPU request answer the same table
 * through one authorized start, and the shared gate revalidates it live. The
 * standing lights (#651), the baton single (#654) and its linked return (#655),
 * the standing baton uppercut (#674), the closing lunge (#734) and the standing
 * kicks (#678, #679) keep the standing start their recognizers already assume;
 * the crouching launcher (#675), the crouching low kit (#677, #680, #681),
 * the Slider's crouching jab (#964), the Animator's two crouch-jump bites
 * (#917) and Grandma's two crouching palms (#1032, #1033) launch from the
 * held crouch, and
 * the launcher's rise and the two bite launches are the starts that release it.
 */
const MELEE_ROUTES: Readonly<Record<string, MeleeRoute>> = {
  baton: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  batonReturn: { stance: 'standing', entry: 'link', transition: 'hold' },
  batonUpper: { stance: 'crouched', entry: 'standalone', transition: 'rise' },
  batonUpperStand: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  batonLunge: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  lightLeft: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  lightRight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  officerCrouchPunch: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  officerCrouchKick: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  officerSweep: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  officerLeadKick: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  officerRearKick: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorLightLeft: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorLightRight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorCrouchKick: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  animatorHighKick: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorAirWheel: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorClawPounce: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorBrickPocket: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorStandingBite: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  animatorCrouchingBite: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  animatorHopDart: { stance: 'crouched', entry: 'standalone', transition: 'rise' },
  animatorHopRise: { stance: 'crouched', entry: 'standalone', transition: 'rise' },
  sliderJabLeft: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderJabRight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaFarPalm: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaScuff: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaBoot: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderEncore: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderScream: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderManeWindmill: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderCrouchJab: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  sliderKneeSlide: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderHairWhirl: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderDoublePlunge: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderKnee: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  sliderKneeJump: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaNearPalm: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaDoublePalm: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaLowPalm: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  grandmaLowNudge: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  grandmaLowRise: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  grandmaLowSweep: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  grandmaUmbrellaPop: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaUmbrellaPoke: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaLowTumble: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaUmbrellaFlight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  grandmaTrolleyRide: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditNearStraight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditFarStraight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditHeavyDrop: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditShoeNudge: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditShoePress: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditBellyShove: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditHeadlong: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditGroundWave: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditSkyBelly: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditTumble: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditFloorTile: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditNineCan: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditSideThrow: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  banditLowStraight: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  banditLowRising: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  banditLowShoe: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  banditLowSweep: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  angelikaNearPalm: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaFarBackhand: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaToeNudge: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaCrouchShoo: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  angelikaRehearsalKick: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaCrouchElbow: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  angelikaCrouchSlipNudge: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  angelikaCrouchSweep: { stance: 'crouched', entry: 'standalone', transition: 'hold' },
  angelikaShoulderBump: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaBackToMark: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaStartAgain: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaStarlight: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaOverheadCrack: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaLashBackhand: { stance: 'standing', entry: 'standalone', transition: 'hold' },
  angelikaLastDance: { stance: 'standing', entry: 'standalone', transition: 'hold' },
};
/** The declared route of one melee kind, or `null` when the kind owns no route. */
export function meleeRoute(kind: Attack): MeleeRoute | null {
  return Object.hasOwn(MELEE_ROUTES, kind) ? MELEE_ROUTES[kind]! : null;
}

/**
 * The Animator's double-forward forward hop window (#885): the shared
 * double-forward taps asked with the Lead Kick button from a grounded standing
 * stance. A resolved chord consumes the taps so one sequence starts one move;
 * Down stays the crouching kick route and the rear kick keeps its own button.
 */
export function animatorAirWheelChord(state: CommandState, input: Input, facing: number, now: number, grounded: boolean): boolean {
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  if (!grounded || back || input.down || input.block || now - state.forwardDouble > combatData.commands.specialWindow) return false;
  state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
  return true;
}

/** The two hand slots of the light alternation; the catalog kind that draws each one is per fighter. */
export type LightHand = 'jab' | 'cross';
/** The hand a light kind belongs to: the Boxer's, Officer's, Animator's, Slider's, Grandma's, Bandit's and Angelika's near/far pairs share one state. */
export function lightHandOf(kind: Attack): LightHand | null {
  return kind === 'jab' || kind === 'lightLeft' || kind === 'animatorLightLeft' || kind === 'sliderJabLeft' || kind === 'grandmaNearPalm' || kind === 'banditNearStraight' || kind === 'angelikaNearPalm' ? 'jab'
    : kind === 'cross' || kind === 'lightRight' || kind === 'animatorLightRight' || kind === 'sliderJabRight' || kind === 'grandmaFarPalm' || kind === 'banditFarStraight' || kind === 'angelikaFarBackhand' ? 'cross' : null;
}
/**
 * The catalog kind of one light hand: the Officer and Slider own approved
 * left/right pairs, the Boxer the jab/cross, Grandma the approved near/far
 * palm pair (#1027, #1028), Bandit the approved near/far straight pair
 * (#1051, #1052) and Angelika the approved near/far pair — the near-hand
 * shooing slap (#1093) and the far-hand backhand (#1094). The Bandit and
 * Angelika selectors also accept a partial installation: `'near'` or `'far'`
 * repeats that installed side, while `true` or `'both'` alternates the full
 * pair.
 */
export function lightKindOf(hand: LightHand, officer: boolean, slider = false, grandma = false, bandit: boolean | 'near' | 'far' | 'both' = false, angelika: boolean | 'near' | 'far' | 'both' = false): Attack {
  if (angelika) {
    if (angelika === 'near') return 'angelikaNearPalm';
    if (angelika === 'far') return 'angelikaFarBackhand';
    return hand === 'jab' ? 'angelikaNearPalm' : 'angelikaFarBackhand';
  }
  if (bandit) {
    if (bandit === 'near') return 'banditNearStraight';
    if (bandit === 'far') return 'banditFarStraight';
    return hand === 'jab' ? 'banditNearStraight' : 'banditFarStraight';
  }
  if (grandma) return hand === 'jab' ? 'grandmaNearPalm' : 'grandmaFarPalm';
  if (slider) return hand === 'jab' ? 'sliderJabLeft' : 'sliderJabRight';
  return officer ? hand === 'jab' ? 'lightLeft' : 'lightRight' : hand;
}

/** The standing kick an Officer-profile seat owns, read from its declared grants (#694). */
export type StandingKick = 'officerLeadKick' | 'leadKick';

/**
 * The Officer's grounded Lead Kick routes (#680, #681, #678, #694), most specific
 * match first: Down with relative Back at the press starts the approved
 * grounded sweep, plain Down starts the approved short low kick and the standing
 * press starts the standing kick the seat declares — the Officer's approved
 * standing front-leg kick when it owns that grant, the generic standing kick an
 * existing shot profile grants otherwise. A route the seat has not been granted
 * is refused by the shared gate, so an ungranted sibling stays harmless during
 * the staged rollout, exactly like the Boxer's own crouch-kick grammar.
 */
export function officerKickCommand(input: Input, facing: number, grounded: boolean, standing: StandingKick): 'officerSweep' | 'officerCrouchKick' | StandingKick {
  if (!grounded || !input.down) return standing;
  const back = facing === 1 ? input.left && !input.right : input.right && !input.left;
  return back ? 'officerSweep' : 'officerCrouchKick';
}

/**
 * The Officer's plain buttons: the raw kinds the shared gate authorizes per grant,
 * read without opening a chord window (#636). The heavy button names the approved
 * baton single (#654), or the approved crouching launcher while down is held
 * (#675); the light button names the approved standing launcher while up is held
 * (#674), the approved crouch punch while down is held (#677), and otherwise
 * resolves through the shared hand alternation to the approved left/right
 * standalone lights (#651) — neither launcher press is a light hand, so neither
 * advances that alternation; the Rear Kick button names the approved standing
 * rear-leg straight (#679). That standing kick owns no crouching route, so the
 * same button held Down answers nothing: `null` is the refused press, which never
 * reaches the buffer (#688). Down stays more specific than up, exactly like the
 * Boxer's stance uppercut grammar. The human recognizer resolves the Lead Kick
 * press through `officerKickCommand`.
 */
export function officerButton(button: PressButton, down = false, up = false): Attack | 'light' | null {
  return button === 'light' ? down ? 'officerCrouchPunch' : up ? 'batonUpperStand' : 'light' : button === 'heavy' ? down ? 'batonUpper' : 'baton' : button === 'leadKick' ? 'leadKick' : down ? null : 'officerRearKick';
}

/**
 * Campaign Officer profile on the shared chord grammar (#521, #522): back → forward with
 * any attack button asks for his horizontal shot, the mirrored forward → back chord asks
 * for the downward aim; the plain buttons resolve to their own raw kinds, which the
 * shared gate refuses for a fighter that declares nothing behind them. The grammar
 * mirrors the Worker's special moves, so the pad reaches both shots through the same
 * semantic buttons and the touch panel keeps its dedicated direct buttons. No existing
 * mapping changes: a chord is answered only by a seat whose character declares that aim,
 * and it keeps precedence over a plain standing-only press.
 */
export function officerCommand(state: CommandState, input: Input, facing: number, now: number, grounded: boolean, button: PressButton): Attack | 'light' | null {
  const aim = officerChordAim(state, input, facing, now, grounded);
  if (aim) {
    state.forwardTap = state.forwardDouble = state.backTap = state.backForward = state.forwardBack = -Infinity;
    return aim;
  }
  return officerButton(button, grounded && input.down, grounded && input.up);
}
