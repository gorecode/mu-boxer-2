import type { VoluntaryAbility } from './abilities.ts';
import { combatData, RANGED_ATTACK_IDS } from './combat-data.ts';
import { dogBlocksGun } from './dog.ts';
import { dogGunGap } from './difficulty.ts';
import { fighterGeometry, overlaps } from './geometry.ts';
import { lightKindOf, meleeRoute, type LightHand } from './commands.ts';
import { specialReady } from './cooldowns.ts';
import { folderReady, folderReach } from './folder.ts';
import type { Attack } from './moves.ts';
import { shotAmmo, shotDownInRange, shotInRange, shotInFlight } from './shot.ts';
import { opponentSeat, seatController, seatRuntime, seatSlot } from './state.ts';
import type { PressButton, Seat } from './types.ts';
import type { CombatContext } from './context.ts';

/**
 * The campaign Officer's request routes (#720): one executable ordered set of
 * candidates from which both the brain selection and the tied-round score
 * reachability derive. Every route names the voluntary requests it can start;
 * its static path is compiled from the existing melee route table (stance
 * entry and the category's combo recipe) and its live window is a tactical
 * condition over the current state. A route whose grants or art are incomplete
 * is filtered before priority choice, so an unavailable higher band never
 * blocks a granted lower one.
 *
 * The human bindings are the actual ordinary Officer commands of the shared
 * resolver: a declared button plus the direction stances and chords of
 * `player-controller.ts`, never a separate CPU-only vocabulary.
 */

/** Provisional distance band of the campaign Officer (#504). */
export const officerApproachAbove = 520;
export const officerRetreatBelow = 300;

/** The live view a route's tactical window reads; computed once per policy step. */
export interface OfficerView {
  readonly gap: number;
  /** Sign of the opponent's displacement: +1 when the opponent is to the right. */
  readonly toward: number;
  readonly lightHand: LightHand;
  readonly targetStanding: boolean;
  readonly targetCrouching: boolean;
  readonly targetBlocking: boolean;
  readonly specialsSpent: boolean;
  readonly dogClear: boolean;
  readonly comboReady: boolean;
  readonly canStand: boolean;
  readonly canCrouch: boolean;
  readonly canBlock: boolean;
  /** A visible, in-reach launch strike that this seat's standing high guard can meet. */
  readonly incomingHighAttack: boolean;
  readonly dogOpportunity: boolean;
  readonly shotOpportunity: boolean;
  readonly shotDownOpportunity: boolean;
  readonly folderOpportunity: boolean;
  readonly walkDirection: number;
  /** The authored reach of one kind, including a declared slide. */
  readonly reach: (kind: Attack) => number;
}

/** How one executable route starts; the brain owns the dispatch of the shared start. */
export type OfficerRouteStart = 'dog' | 'shot' | 'folder' | 'melee' | 'block' | 'crouch' | 'walk';

/**
 * The ordinary human binding of a migrated ability: the button the shared
 * recognizer answers plus the stance or chord that resolves to the route. A
 * `link` binding continues a landed starter, exactly like the recipe.
 */
export interface OfficerHumanBinding {
  readonly ability: VoluntaryAbility;
  readonly button: PressButton;
  readonly stance?: 'standing' | 'crouched';
  readonly hold?: readonly ('down' | 'up' | 'back')[];
  readonly chord?: readonly ('back' | 'forward')[];
  readonly link?: Attack;
}

export interface OfficerRoute {
  readonly id: string;
  readonly start: OfficerRouteStart;
  /** Lower runs first; an incomplete higher route never blocks a lower one. */
  readonly priority: number;
  /** Every request this route can start; the static path set is compiled from it. */
  readonly abilities: readonly VoluntaryAbility[];
  /** The tactical candidates in preference order, empty while the window is closed. */
  readonly candidates: (view: OfficerView) => readonly VoluntaryAbility[];
  /** A dog window owns the step even when the shared start refuses it. */
  readonly terminal?: boolean;
  /** The ready gun or call suppresses the close melee kit, as shipped (#708). */
  readonly blocksMeleeWhileReady?: boolean;
  readonly human?: readonly OfficerHumanBinding[];
}

const standingWindow = (view: OfficerView): boolean =>
  view.specialsSpent && view.dogClear && view.comboReady && view.targetStanding && view.canStand;

const crouchingWindow = (view: OfficerView): boolean =>
  view.specialsSpent && view.dogClear && view.comboReady && view.targetCrouching && view.canCrouch;

const single = (id: string, start: OfficerRouteStart, ability: VoluntaryAbility, priority: number,
  open: (view: OfficerView) => boolean, extra: Partial<OfficerRoute> = {}): OfficerRoute => ({
  id, start, abilities: [ability], priority,
  candidates: view => open(view) ? [ability] : [],
  ...extra,
});

const melee = (id: string, ability: Attack, priority: number, open: (view: OfficerView) => boolean,
  extra: Partial<OfficerRoute> = {}): OfficerRoute => single(id, 'melee', ability, priority, open, extra);

const standing = (id: string, ability: Attack, priority: number, limit: (view: OfficerView) => boolean,
  extra: Partial<OfficerRoute> = {}): OfficerRoute => melee(id, ability, priority, view => standingWindow(view) && limit(view), extra);

/** The authored reach of one kind, including its declared slide. */
export function officerReach(context: CombatContext, kind: Attack): number {
  const move = context.moves[kind];
  return move.range + (move.slide?.distance ?? 0);
}

/**
 * Whether the forward situation offers the paced CPU a useful straight shot
 * (#521, #712): a standing opponent inside the authored band, neither crouching
 * under the high line nor down, invulnerable or already beaten. Warmup stretches
 * the aimed pose and the committed wait inside the same request, so this route
 * reads only the shared gate's readiness, and the seat's own shepherd keeps both
 * aims waiting through its attack and its readable leaving tail (#825). The gate
 * revalidates grant, stance and magazine at the request itself; this read only
 * chooses the moment.
 */
export function officerShotOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (dogBlocksGun(s, seat)) return false;
  if (shotAmmo(s, seat) <= 0 || !shotInRange(s, seat)) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Whether the descending query of the downward aim (#522) reaches the opposing
 * body right now: a grounded crouching target whose hurt geometry the predicted
 * path intersects, neither down, invulnerable nor already beaten. The seat's own
 * shepherd keeps this aim waiting like the straight one (#825).
 */
export function officerShotDownOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (dogBlocksGun(s, seat)) return false;
  if (shotAmmo(s, seat) <= 0 || !shotDownInRange(context, seat)) return false;
  return p.hp > 0 && p.y === 0 && p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Whether the medium band beyond the closing lunge (#733) offers the Case
 * Closed throw. A live shepherd of this seat owns its own exchange (#713), so
 * the folder is not stacked on the same bite.
 */
export function officerFolderOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, f = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]];
  const lunge = context.moves.batonLunge;
  const lungeReach = lunge.range + (lunge.slide?.distance ?? 0);
  const gap = (p.x - f.x) * f.facing;
  if (s.dogSummon.active[seatSlot[seat]] !== null) return false;
  if (!folderReady(s, seat) || gap <= lungeReach || gap > folderReach) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/** The dog handoff of the policy: a grounded, available target and no live own call. */
function dogOpportunity(context: CombatContext, seat: Seat, view: OfficerView): boolean {
  const s = context.state, slot = seatSlot[seat], me = s[slot], p = s[seatSlot[opponentSeat(seat)]];
  const ready = context.abilities.declares(s.match[seat], 'dogSummon') &&
    s.dogSummon.active[slot] === null && specialReady(s, seat, 'dogSummon') &&
    me.hp > 0 && me.y === 0 && !me.action && !me.blocking && !me.crouch && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash;
  // The readable Warmup spacing defers the call to the seat's own flying bullet
  // (#825): the committed projectile resolves first, then the call may start.
  const spaced = dogGunGap(s.difficulty, seatController(s, seat) === 'ai') > 0;
  return !s.training.enabled && ready && p.hp > 0 && p.y === 0 && p.reaction === null && p.invulnerable <= 0 && view.dogClear
    && !(spaced && shotInFlight(s, seat));
}

/** The Officer's walking direction of the wide distance band. */
function walkDirection(view: OfficerView): number {
  return view.gap > officerApproachAbove ? view.toward : view.gap < officerRetreatBelow ? -view.toward : 0;
}

/**
 * Whether the opponent's live action is a visible launch strike that can still
 * connect on this seat's current hurt envelope and that a standing high guard
 * meets. The route reads only the real action state, live geometry and facing.
 */
function incomingHighAttack(context: CombatContext, seat: Seat): boolean {
  const s = context.state, slot = seatSlot[seat];
  const me = s[slot], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return false;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return false;
  const move = context.moves[action.kind];
  if (move.reaction !== 'launch' || move.level === 'low') return false;
  if (action.time > move.windup + move.active + 1e-9) return false;
  if (action.connected && !move.strikes && action.kind !== 'spin') return false;
  const hurt = fighterGeometry(me, false, context.moves, s.match[seat], context.fighters).hurt;
  return move.cels.some(cel => cel.phase === 'active' && cel.hit.some(box => {
    const world = {
      left: p.x + (p.facing === 1 ? box.left : -box.right),
      right: p.x + (p.facing === 1 ? box.right : -box.left),
      bottom: p.y + box.bottom,
      top: p.y + box.top,
    };
    return hurt.some(part => overlaps(world, part));
  }));
}

/**
 * Whether every owned special is currently unavailable. A special the seated
 * fighter does not declare never defers the melee (#708); only the ready gun
 * and the ready call suppress the close kit. The paths stay owned while a
 * special is merely cooling, so the tied-round rule keeps counting them.
 */
export function officerSpecialsSpent(context: CombatContext, seat: Seat): boolean {
  const s = context.state, slot = seatSlot[seat];
  const declares = (ability: VoluntaryAbility): boolean => context.abilities.declares(s.match[seat], ability);
  const owned = OFFICER_ROUTES
    .filter(route => route.blocksMeleeWhileReady === true)
    .flatMap(route => route.abilities)
    .filter(declares);
  const gun = (owned.includes('shot') || owned.includes('shotDown')) && s.shot.ammo[slot] > 0 && specialReady(s, seat, 'shot');
  const dog = owned.includes('dogSummon') && specialReady(s, seat, 'dogSummon');
  return !gun && !dog;
}

/** The live view of one seat; the route windows read only this. */
export function officerView(context: CombatContext, seat: Seat): OfficerView {
  const s = context.state, slot = seatSlot[seat], rt = seatRuntime(s, seat);
  const me = s[slot], p = s[seatSlot[opponentSeat(seat)]];
  const reach = (kind: Attack): number => officerReach(context, kind);
  const gap = Math.abs(p.x - me.x);
  const view: OfficerView = {
    gap,
    toward: Math.sign(p.x - me.x),
    lightHand: rt.lightHand,
    targetStanding: p.hp > 0 && p.y === 0 && !p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0,
    targetCrouching: p.hp > 0 && p.y === 0 && !!p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0,
    targetBlocking: !!p.blocking,
    specialsSpent: officerSpecialsSpent(context, seat),
    dogClear: s.dogSummon.active[slot] === null,
    comboReady: rt.comboTime <= 0,
    canStand: me.hp > 0 && me.y === 0 && !me.blocking && !me.crouch && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash,
    canCrouch: me.hp > 0 && me.y === 0 && !me.blocking && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash,
    canBlock: context.abilities.declares(s.match[seat], 'block') && context.abilities.eligible(s, seat, 'block'),
    incomingHighAttack: incomingHighAttack(context, seat),
    dogOpportunity: false,
    shotOpportunity: officerShotOpportunity(context, seat),
    shotDownOpportunity: officerShotDownOpportunity(context, seat),
    folderOpportunity: officerFolderOpportunity(context, seat),
    walkDirection: 0,
    reach,
  };
  return { ...view, dogOpportunity: dogOpportunity(context, seat, view), walkDirection: walkDirection(view) };
}

/**
 * The installed Officer route set, ordered for selection. `walk` and `crouch`
 * are the shared movement paths; `dog`, both shots and the folder keep their
 * shipped priority above the close kit; the standing bands follow the real
 * reach order of the kit; the crouching kit follows the guard and reach. The
 * fallback entries repeat an action under a lower priority with only its reach
 * window, reproducing the existing kit fallback while letting every band be
 * filtered by its own grants first.
 */
export const OFFICER_ROUTES: readonly OfficerRoute[] = [
  single('dogSummon', 'dog', 'dogSummon', 0, view => view.dogOpportunity, {
    terminal: true, blocksMeleeWhileReady: true,
    human: [{ ability: 'dogSummon', button: 'heavy', hold: ['up'] }],
  }),
  single('highBlock', 'block', 'block', 5, view => view.incomingHighAttack && view.canBlock),
  single('shotDown', 'shot', 'shotDown', 10, view => view.shotDownOpportunity, {
    blocksMeleeWhileReady: true,
    human: [{ ability: 'shotDown', button: 'light', chord: ['forward', 'back'] }],
  }),
  single('shot', 'shot', 'shot', 11, view => view.shotOpportunity, {
    blocksMeleeWhileReady: true,
    human: [{ ability: 'shot', button: 'light', chord: ['back', 'forward'] }],
  }),
  single('folder', 'folder', 'folder', 20, view => view.folderOpportunity, {
    human: [{ ability: 'folder', button: 'light', chord: ['forward', 'forward'] }],
  }),
  // Standing bands of the real reach order (#695): launcher, lead kick, the
  // alternating light pair, the baton single, the rear straight and the lunge.
  standing('batonUpperStand', 'batonUpperStand', 30, view => view.gap <= 240, {
    human: [{ ability: 'batonUpperStand', button: 'light', hold: ['up'] }],
  }),
  standing('officerLeadKick', 'officerLeadKick', 31, view => view.gap > 240 && view.gap <= 265, {
    human: [{ ability: 'officerLeadKick', button: 'leadKick' }],
  }),
  {
    id: 'light-band', start: 'melee', priority: 32, abilities: ['lightLeft', 'lightRight'],
    candidates: view => {
      if (!standingWindow(view) || view.gap <= 265 || view.gap > view.reach('lightRight')) return [];
      const kind = lightKindOf(view.lightHand, true);
      return view.gap <= view.reach(kind) ? [kind] : [];
    },
    human: [{ ability: 'lightLeft', button: 'light' }, { ability: 'lightRight', button: 'light' }],
  },
  standing('lightLeft', 'lightLeft', 33, view => view.gap > view.reach('lightRight') && view.gap <= view.reach('lightLeft') && view.lightHand === 'jab', {
    human: [{ ability: 'lightLeft', button: 'light' }],
  }),
  standing('baton', 'baton', 34, view => view.gap > view.reach('lightRight') &&
    (view.gap > view.reach('lightLeft') || view.lightHand === 'cross') && view.gap <= view.reach('baton'), {
    human: [{ ability: 'baton', button: 'heavy' }],
  }),
  standing('officerRearKick', 'officerRearKick', 35, view => view.gap > view.reach('baton') && view.gap <= view.reach('officerRearKick'), {
    human: [{ ability: 'officerRearKick', button: 'rearKick' }],
  }),
  standing('batonLunge', 'batonLunge', 36, view => view.gap > view.reach('officerRearKick') && view.gap <= view.reach('batonLunge'), {
    human: [{ ability: 'batonLunge', button: 'heavy', chord: ['forward', 'forward'] }],
  }),
  // The fallback order of the shipped kit: a band whose action is not owned or
  // live still leaves the other granted standing options inside their reach.
  standing('batonUpperStand-fallback', 'batonUpperStand', 40, view => view.gap <= view.reach('batonUpperStand')),
  standing('officerLeadKick-fallback', 'officerLeadKick', 41, view => view.gap <= view.reach('officerLeadKick')),
  standing('lightLeft-fallback', 'lightLeft', 42, view => view.gap <= view.reach('lightLeft')),
  standing('lightRight-fallback', 'lightRight', 43, view => view.gap <= view.reach('lightRight')),
  standing('baton-fallback', 'baton', 44, view => view.gap <= view.reach('baton')),
  standing('officerRearKick-fallback', 'officerRearKick', 45, view => view.gap <= view.reach('officerRearKick')),
  standing('batonLunge-fallback', 'batonLunge', 46, view => view.gap <= view.reach('batonLunge')),
  // The crouching kit (#696): the launcher beats a held low guard, then the
  // fast low, the short low kick and the outer sweep by reach. The ordered
  // filter picks the first granted one instead of stalling on an unowned band.
  melee('batonUpper', 'batonUpper', 50, view => crouchingWindow(view) && view.targetBlocking && view.gap <= view.reach('batonUpper'), {
    human: [{ ability: 'batonUpper', button: 'heavy', stance: 'crouched', hold: ['down'] }],
  }),
  melee('officerCrouchPunch', 'officerCrouchPunch', 51, view => crouchingWindow(view) && view.gap <= 240, {
    human: [{ ability: 'officerCrouchPunch', button: 'light', stance: 'crouched', hold: ['down'] }],
  }),
  melee('officerCrouchKick', 'officerCrouchKick', 52, view => crouchingWindow(view) && view.gap <= 310, {
    human: [{ ability: 'officerCrouchKick', button: 'leadKick', stance: 'crouched', hold: ['down'] }],
  }),
  melee('officerSweep', 'officerSweep', 53, view => crouchingWindow(view) && view.gap <= view.reach('officerSweep'), {
    human: [{ ability: 'officerSweep', button: 'leadKick', stance: 'crouched', hold: ['down', 'back'] }],
  }),
  // The one declared link route: it continues the landed baton single through
  // the catalog recipe; the follow-up reads it with the same installed set.
  melee('batonReturn', 'batonReturn', 60, () => false, {
    human: [{ ability: 'batonReturn', button: 'heavy', link: 'baton' }],
  }),
  // The shared movement paths come last: the crouch entry is traversed by a
  // crouched route when needed, and its own path declares the stance grant.
  { id: 'walk', start: 'walk', priority: 900, abilities: ['walk'], candidates: view => view.walkDirection !== 0 ? ['walk'] : [] },
  { id: 'crouch', start: 'crouch', priority: 1000, abilities: ['crouch'], candidates: () => [] },
];

/**
 * The static prerequisites of one request, compiled from the existing melee
 * route table and the category combo recipe: a crouched route needs the held
 * crouch, a link route needs its landed starter, and a standalone route starts
 * from neutral. Nothing here is a second hand-written path list.
 */
export function officerPath(ability: VoluntaryAbility): readonly VoluntaryAbility[] {
  if (ability === 'walk' || ability === 'crouch' || ability === 'block' || ability === 'dogSummon' ||
    ability === 'shot' || ability === 'shotDown' || ability === 'folder') return [ability];
  const route = meleeRoute(ability as Attack);
  if (!route) return [ability];
  const prerequisites: VoluntaryAbility[] = [];
  if (route.stance === 'crouched') prerequisites.push('crouch');
  if (route.entry === 'link') {
    const recipe = combatData.commands.combo.recipes.find(candidate => candidate.moves.at(-1) === ability);
    if (recipe) prerequisites.push(...recipe.moves.slice(0, -1));
  }
  return [...prerequisites, ability];
}

const routePaths: readonly (readonly VoluntaryAbility[])[] = OFFICER_ROUTES.flatMap(route =>
  route.abilities.map(ability => officerPath(ability)));

/** Every request path of the installed route set, deduplicated by its full prerequisite chain. */
export const OFFICER_POLICY_PATHS: readonly (readonly VoluntaryAbility[])[] =
  routePaths.filter((path, index) => routePaths.findIndex(candidate => candidate.join('>') === path.join('>')) === index);

/** Every request the installed route set can start, in path order. */
export const OFFICER_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(OFFICER_POLICY_PATHS.flat())];

/** The actual ordinary human binding of one migrated ability, when it has one. */
export function officerHumanBinding(ability: VoluntaryAbility): OfficerHumanBinding | null {
  for (const route of OFFICER_ROUTES) {
    const binding = route.human?.find(candidate => candidate.ability === ability);
    if (binding) return binding;
  }
  return null;
}

/**
 * A design exception for an action that intentionally has no CPU route. It
 * must name the fighter, the action and the controller mode it applies to;
 * an exception never covers another fighter or another controller.
 */
export interface HumanOnlyException {
  readonly fighter: string;
  readonly action: Attack;
  readonly mode: 'human' | 'ai';
}

/**
 * The registered human-only actions of the named policies (#720): the Slider's
 * Normie Nightmare scream (#970) ships its human chord and grant while the
 * named `slider` policy's scream route stays for the companion CPU task #971,
 * the Underfoot knee slide (#973) ships human-only until #974 wires its
 * CPU selection, and the Mane Windmill (#977) ships human-only until #978
 * wires its CPU selection.
 * The explicit fighter/action/mode record keeps the route audit honest instead
 * of a silent missing-route finding; #971 removes the record when it installs
 * the route.
 */
export const PRODUCTION_HUMAN_ONLY: readonly HumanOnlyException[] = [
  { fighter: 'slider', action: 'sliderScream', mode: 'ai' },
  { fighter: 'slider', action: 'sliderKneeSlide', mode: 'ai' },
  { fighter: 'slider', action: 'sliderManeWindmill', mode: 'ai' },
];

export type PolicyRouteFindingReason = 'missing-route' | 'incomplete-route';

/** One incomplete CPU-facing action of a policy-bearing fighter. */
export interface PolicyRouteFinding {
  readonly fighter: string;
  readonly action: VoluntaryAbility;
  readonly mode: 'human' | 'ai';
  readonly reason: PolicyRouteFindingReason;
  readonly missing: readonly VoluntaryAbility[];
}

export function isAttackAbility(ability: VoluntaryAbility): ability is Attack {
  return ability !== 'walk' && ability !== 'crouch' && ability !== 'block' && ability !== 'jump' && ability !== 'dodge' && ability !== 'dash' && ability !== 'dogSummon';
}

/**
 * The #720 route audit for the registered fighting repertoire. Every scoring
 * grant of a fighter with an active policy must be named by an installed route
 * whose whole static chain is owned, or be an explicit human-only exception
 * naming that fighter, action and mode. Test fixtures can run the same audit
 * with their own registry, so an incomplete declaration is visible before it
 * reaches a draw.
 */
export function policyRouteAudit(
  registry: { readonly ids: readonly string[]; descriptor(id: string): { readonly policy?: string; readonly grants: readonly VoluntaryAbility[] } },
  exceptions: readonly HumanOnlyException[] = [],
  pathsFor: (policy: string | undefined, seat: Seat) => readonly (readonly VoluntaryAbility[])[],
): readonly PolicyRouteFinding[] {
  const findings: PolicyRouteFinding[] = [];
  for (const id of registry.ids) {
    const descriptor = registry.descriptor(id);
    if (descriptor.policy === undefined) continue;
    const supported = (['p1', 'p2'] as const).filter(seat => pathsFor(descriptor.policy, seat).length > 0);
    if (!supported.length) continue;
    const granted = new Set(descriptor.grants);
    for (const action of descriptor.grants) {
      if (!isAttackAbility(action) && action !== 'dogSummon') continue;
      if (exceptions.some(exception => exception.fighter === id && exception.action === action && exception.mode === 'ai')) continue;
      const paths = pathsFor(descriptor.policy, supported[0]!).filter(path => path.includes(action));
      if (!paths.length) {
        findings.push({ fighter: id, action, mode: 'ai', reason: 'missing-route', missing: [action] });
        continue;
      }
      const complete = paths.find(path => path.every(ability => granted.has(ability)));
      if (!complete) {
        const missing = [...new Set(paths.flat().filter(ability => !granted.has(ability)))];
        findings.push({ fighter: id, action, mode: 'ai', reason: 'incomplete-route', missing });
      }
    }
  }
  return findings;
}
