import { combatData } from './combat-data.ts';
import { ruleBearingFighterData, type FighterRegistry } from './fighters.ts';

/**
 * Identity of the simulation rules behind a training moment.
 *
 * Three versions stay distinct: the moment file schema (`SNAPSHOT_VERSION`), the
 * editor profile of cels (`MOVES_PROFILE_VERSION`) and this rules identity. A new
 * moment stores `rules: {version, digest}` and import refuses a file recorded
 * under different rules instead of silently continuing on the current mechanics.
 *
 * The digest is taken over the canonical form of the rule-bearing catalog
 * (`combat-data.json`): moves with their strikes, commands and combos,
 * difficulties, geometry, the getup policy, units, arena and the simulation rate.
 * Object key order does not change the identity; array order and values do.
 * The editor profile of cels is not part of the identity: it travels in the file
 * separately and loads on a compatible baseline.
 *
 * The digest covers JSON data only, never TypeScript code. Any change to the
 * simulation mechanics — the step order, contact resolution, movement, command
 * recognition, the worker brain or getup logic — must bump `RULES_IDENTITY_VERSION`
 * here in the same change; there is no automatic check that compares code to code.
 * Version 8 is that bump for the worker's hit-history adaptation (#407–#414), which
 * changed the brain's behavior while the catalog digest stayed the same (#426).
 * Version 9 is that bump for tying the whiff punish to the observed execution's
 * own end (#428). Version 10 is that bump for the worker's approved walk A cycle
 * (#434): worker seats now keep a directed walk phase in the state, the walk pose
 * carries its own hurt and face zones, and moment files record the wider phase range.
 * Version 11 is that bump for answering a whiff on the last live recovery step:
 * the punish deadline now reads the already-advanced poll timers exactly (#438).
 * Version 12 is that bump for closing that window on the observed execution's own
 * completion step (#442): the answer also requires the live action to still be the
 * observed whiff, so the float drift between the separately accumulated s.time and
 * action timers can no longer punish an execution FightSession has cleaned up.
 * Version 13 is that bump for the side-change dash (#441): every fighter and both seats
 * gained the three-phase dash past a close opponent, the fighter state carries it, and
 * the CPU Worker may choose it as an escape from being pinned.
 * Version 14 is that bump for naming the observed whiff by its execution (#446): every started
 * execution carries its id from its first frame, and the prepared counter answers only the very
 * execution the poll observed — a fresh move begun on the old one's completion step no longer
 * spends the prepared defense.
 * Version 15 is that bump for the CPU dash's exclusive control (#447): while the Worker's
 * escape dash is in flight its brain neither guards, steps nor strikes, so a moment taken
 * before the fix replays with a different escape.
 * Version 16 is that bump for the bounded separation after a side-change dash (#448): a pair that
 * is still overlapped when the committed travel ends now separates over several steps from the
 * positions both bodies really have, instead of jumping to the symmetric layout in one step.
 * Version 17 is that bump for keeping that bounded separation responsible for the leftover
 * overlap until the pair is apart (#461): the dash's recovery timer expiring no longer hands a
 * still overlapped pair back to the one-step layout, which snapped a retreating body at a wall.
 * Version 18 is that bump for the CPU Worker's medium-range space-gain dash (#481): above the
 * pinned close band a visible still-recovering whiff inside the shared reach now lets the
 * brain cross without the pinned meter, so a moment saved before the change replays with a
 * different escape decision at the same positions.
 * Version 19 is that bump for verifying the observed whiff on the decision step (#487): the
 * medium-range window now requires the very observed execution to still be alive, contactless
 * and recovering when the dash is decided, so a moment whose heavy ends or is replaced before
 * the decision replays without the escape it used to fire.
 * Version 20 is that bump for restoring the metered escape's previous-observation window (#500):
 * the close-band and wall attempts judge the whiff from the poll that filled the meter again,
 * while only the medium-range space gain verifies the observed execution on the decision step
 * (#487), so a moment whose heavy only enters recovery between the poll and the decision
 * replays without the metered escape it used to fire.
 * Version 21 is that bump for the campaign Officer and the shared voluntary ability gate (#497):
 * AI and human starts now revalidate an explicit per-character grant and the live state before
 * activation, the Officer's empty set always idles, and the catalog gains his idle hurt geometry.
 * Version 22 is that bump for the Officer's walk C (#504): he is granted ground walking, the
 * campaign policy approaches, retreats and holds by distance, and a walk phase advances on the
 * resolved voluntary displacement through six own hurt envelopes at the shared 1.07 scale.
 * Version 23 is that bump for the fighter descriptor registry (#510): the rule-bearing slice of
 * the declarations (vitals slot, control and geometry families, base art set, answered commands,
 * grants, named policy and wake-up mode) joins the catalog in the digest, so a descriptor change
 * that moves simulation behavior refuses old moment files like any other mechanics change.
 * Presentation-only descriptor data (roster flag, name key, portrait, clip timing) stays out.
 * Version 24 is that bump for the Officer's limited-ammo shot (#520): the shot joins the
 * catalog and the step order with a per-seat magazine, one release boundary on the unfrozen
 * clock and a bounded hitscan contact through the shared gate, so a moment recorded before
 * the shot replays under other rules and stays rejected.
 * Version 25 is that bump for the Officer's owned shot B integration (#521): the production
 * Officer declares the shot grant, his clip cels reference the three approved keys and carry
 * their measured hurt envelopes, and the catalog gains the CPU pacing cadence, so a moment
 * recorded before the grant replays under other rules and stays rejected.
 * Version 26 is that bump for tying an armed shot release to the execution that started it
 * (#575): a cleared or replaced shot action — a training dummy change included — now disarms
 * the window before the boundary instead of spending a cartridge from a dead pose.
 * Version 27 is that bump for the Officer's shepherd summon combat model (#568): the
 * standing call, its whistle boundary, the dog's entry and run, the three outcomes and
 * the tug hold join the step order and the state, so a moment recorded before the dog
 * replays under other rules and stays rejected.
 * Version 28 is that bump for the walk data the simulation reads (#533): each descriptor's
 * walk clip — its sprite set, drawing indices and stride — joins the rule-bearing slice,
 * because the stride bounds the seat's walk phase and the drawing that phase resolves
 * carries its own hurt geometry, so a moment recorded before the change replays with
 * another phase and other contacts. Idle clip, roster flag, name key and portrait stay
 * presentation-only.
 * Version 29 is that bump for the Officer's crouch and guards (#599): he is granted the
 * shared crouch and block declarations, so held down and guard now change his stance,
 * defense and what hits him, and a moment recorded before the guards replays under
 * other rules and stays rejected.
 * Version 30 is that bump for the production dog call (#569): the Officer owns the
 * summon grant and answers its heavy-button chord, so the human and CPU request paths
 * reach a capability the earlier rules did not hand out.
 * Version 31 is that bump for answering only the declared buttons (#529): an ordinary
 * press of a button the seated fighter does not list in `commands` is refused before it
 * is recognized or buffered, so a moment recorded before the change replays with
 * another command history.
 * Version 32 is that bump for the Officer's downward shot (#522): the production
 * Officer declares the shotDown grant, the catalog gains its clip, measured hurt
 * envelope, authored muzzle and data-defined descending query on the shared magazine,
 * and the facing-guard rule covers the descending line with a crouching guard — so a
 * moment recorded before the aim replays under other rules and stays rejected.
 * Version 33 is that bump for authorizing each Officer chord aim by its own grant
 * (#627): the back → forward and forward → back windows answer a press only when the
 * seated character declares the aim the open window resolves to, so a moment recorded
 * before the change replays with another command history for a single-aim shooter.
 * Version 34 is that bump for refusing an ungranted chord before it reaches ordinary
 * attack selection (#635): a shot-capable seat resolves an open chord window to a
 * firearm aim first, so a declared melee button no longer answers that press through
 * the Worker mapping and a moment recorded before the change replays with another
 * command history and another buffered request.
 * Version 35 is that bump for the guarded shot's outright guard break (#642): a shot
 * that reaches a valid facing guard now applies the ordinary break reaction with zero
 * HP damage instead of the meter chip, so a moment recorded before the change replays
 * with other contact outcomes and stays rejected.
 * Version 36 is that bump for restoring the plain-button mapping of the shot-declaring
 * Officer profile (#636): an ordinary press resolves to its own raw kind again instead of
 * the Worker's, so a moment recorded with such a press replays with another command
 * history and another buffered request.
 * Version 37 is that bump for the shared special cooldowns (#641): both shot aims and
 * the dog call gate on per-seat readiness the same way for the human and the CPU — the
 * timer starts at a confirmed release or the whistle, so a moment recorded before the
 * change replays with another request cadence and stays rejected.
 * Version 38 is that bump for the repeatable dog call (#644): the per-round call cap
 * leaves the state, the catalog and the gate, and the seat's own cooldown is the one
 * limiter, so a moment recorded before the change replays with another request cadence
 * and stays rejected.
 * Version 39 is that bump for the Officer's standing baton single (#654): the catalog
 * gains its four-key clip, measured envelope and one contact, and the plain heavy press
 * of his profile now resolves to that move instead of an ungranted raw kind, so a
 * moment recorded before the change replays with another command history and another
 * contact result.
 * Version 40 is that bump for the linked baton return (#655): a landed first single
 * opens one return link with its own clip, envelope, contact and finite recipe, so a
 * moment recorded before the change replays with another command history and another
 * contact result.
 * Version 41 is that bump for the #645 cadence rebalance: the shared shot wait retunes
 * 1.1 → 2.2 s after the Story/Versus playtest while the dog keeps its 8 s playtest
 * value, so a moment recorded mid-wait under the old cadence replays with another
 * remaining wait and another request cadence and stays rejected.
 * Version 42 is that bump for the Officer's standalone light punches (#651): the Light
 * button now resolves through the shared hand alternation to his approved left/right
 * clips, the left carries its registered forward step in the catalog and the shared
 * worker motion applies it once, so a moment recorded before the change replays with
 * another command history and another body position.
 * Version 43 is that bump for the Officer's chained light double (#652): a second
 * Light press inside the ordinary hit-confirm corridor continues a landed left with
 * the approved planted right through the finite light-double recipe, so a moment
 * recorded before the change replays with another command history and another
 * contact result.
 * Version 44 is that bump for the Officer's crouching baton uppercut (#675): the
 * catalog gains the approved five-key rise, its one measured contact and the
 * crouch-route mapping of the heavy button, so a moment recorded before the
 * change replays with another command history and another contact result.
 * Version 45 is that bump for the Officer's crouch kick (#680): the declared Lead
 * Kick button now resolves the grounded crouching route to the approved two-cel
 * low kick with its own measured contact, so a moment recorded before the change
 * replays with another command history and another contact result.
 * Version 46 is that bump for the Officer's grounded crouching sweep (#681): the
 * crouching route now resolves Down + relative Back to his approved two-cel sweep
 * with the `down` knockdown instead of the ungranted braced sweep, so a moment
 * recorded before the change replays with another command history and another
 * contact result.
 * Version 47 is that bump for the Officer's standing rear kick (#679): the
 * declared Rear Kick button now resolves the approved two-cel standing rear-leg
 * straight with its own measured mid contact, so a moment recorded before the
 * change replays with another command history and another contact result.
 * Version 48 is that bump for the Officer's standing lead kick (#678): the plain
 * standing press of his Lead Kick button now resolves to the approved two-cel
 * standing kick with its own measured mid contact instead of the ungranted raw
 * kind, so a moment recorded before the change replays with another command
 * history and another contact result.
 * Version 49 is that bump for the Officer's crouch punch (#677): the Light
 * button now resolves the grounded crouching route to the approved two-cel low
 * punch with its own measured contact, so a moment recorded before the change
 * replays with another command history and another contact result.
 * Version 50 is that bump for the Officer's standing baton uppercut (#674): the
 * Light button now resolves the held Up route to the approved four-key standing
 * launcher and its idle recovery with its own measured high contact, so a moment
 * recorded before the change replays with another command history and another
 * contact result. It follows the standing lead kick (#678), which reached main at
 * the same time from another branch.
 * Version 51 is that bump for the Officer's pose-specific crouch and low-guard
 * hurt geometry (#698): a grounded crouch or low guard now collides with its own
 * measured state envelope instead of the standing torso, so a high swing passes
 * over the displayed crouched silhouette where it used to reach the standing box,
 * and a moment recorded before the change replays with another contact result.
 * Version 52 is that bump for the Officer's close standing melee answer (#695).
 * Version 53 is that bump for the Officer's close crouching answer (#696): the
 * named policy now enters the held crouch and plays its shipped low, sweep and
 * launcher against a crouching opponent, so a recorded fight replays with another
 * decision history and another contact result.
 * Version 54 is that bump for resolving the standing Lead Kick from the seat's
 * declared kick (#694): an Officer-profile shooter that grants only the generic
 * standing kick now starts it where the recognizer used to buffer the ungranted
 * Officer kick, so a recorded command history replays with another start.
 * Version 55 is that bump for the standing requirement of the Officer's rear kick
 * (#688): a Rear Kick press held Down now answers no command and leaves no
 * buffered kick, and the shared gate refuses the standing kick out of the crouch,
 * so a moment recorded before the change replays with another command history.
 * Version 56 is that bump for the readable Warmup shepherd call (#713): the story
 * CPU's call cue holds longer and its dog runs slower before first contact, so a
 * moment recorded mid-call or mid-run replays with another call clock and stays
 * rejected unless it was recorded under the same Warmup timeline.
 * Version 57 is that bump for the Officer's closing baton lunge (#734): the
 * forward → forward chord with the heavy button now starts a sliding baton
 * thrust from mid range, the guarded contact stops the slide and the same
 * policy answers that band, so a moment recorded before the change replays with
 * another command history, another policy decision and another contact result.
 * Version 57 is that bump for the Officer's closing baton lunge (#734): the
 * forward → forward chord with the heavy button now starts a sliding baton
 * thrust from mid range, the guarded contact stops the slide and the same
 * policy answers that band, so a moment recorded before the change replays with
 * another command history, another policy decision and another contact result.
 * Version 58 is that bump for Case Closed (#733): the forward → forward chord
 * with the light button now starts a folder throw, the catalog carries its clip,
 * release window, high flight and ordinary block rule, and the production policy
 * answers the band beyond the lunge, so a moment recorded before the change
 * replays with another command history, another projectile and another decision.
 * Version 59 is that bump for the declared melee route contract (#716): a
 * neutral direct crouching macro is refused before the buffer, the shared gate
 * refuses a crouched route out of the stance and a link-only return without its
 * landed starter, and the one authorized start releases the launcher's crouch,
 * so a moment recorded before the change replays with another command history
 * and another contact result.
 * Version 60 is that bump for the travelling Officer shots (#732): both aims now
 * release one visible fixed-direction projectile that resolves its contact against
 * the target's pose and guard at arrival instead of the release step, the state
 * carries the flights and the catalog carries their speed, so a moment recorded
 * before the change replays with another launch-to-contact timing and outcome.
 * Version 61 is that bump for holding the Officer's folder through the hitstop
 * (#746): a frozen step no longer sweeps the live passes, so a pass released on
 * the step that opened the hitstop waits for the thaw instead of landing its
 * contact through a degenerate standing sweep, and a moment recorded before the
 * change replays with another contact result.
 * Version 62 is that bump for resolving every migrated Officer pose through one
 * explicit registration (#722): the crouch, both guards, the walk drawings, the
 * launcher and every other Officer clip bind a pose identity to its frame set,
 * frame and measured contact envelope once, an editor or profile pose outside
 * the registered frame set is refused before it can draw, and the registration
 * and the declared state poses join the rule-bearing slice — so a pose-dependent
 * contact change always moves the identity.
 * Version 63 is that bump for the readable Warmup gun (#712): the story CPU holds
 * the aimed pose before either release and waits longer after a committed shot,
 * so a moment recorded before the change replays with another aim clock and
 * another request cadence and stays rejected.
 * Version 64 is that bump for the swept shot guard facing (#762): the contact
 * reads the flight's fixed travel direction instead of the segment start, so a
 * muzzle released inside the far half of the hurtbox meets the facing guard it
 * faced at mid-range, and a moment recorded before the change replays with
 * another guarded-arrival outcome.
 * Version 65 is that bump for the Worker's prepared counter on a still-live heavy
 * (#769): the answer follows the observed execution and the session's current
 * recovery phase, so the separately accumulated punish deadline can no longer veto
 * a whiff the session has not cleaned up, and a moment recorded before the change
 * replays with another counter on that last live step.
 * Version 66 is that bump for the passive story dummy (#791): the registry gains
 * the `story-dummy` identity with its own vitals slot, measured rest and
 * taking-hit envelopes and pose registration, so a moment recorded before the
 * change replays under a different catalog and stays rejected.
 * Version 67 is that bump for the outcome-dependent recovery extensions (#817):
 * `upper` and `batonUpper` add a clean-hit recovery tail to the live action
 * deadline used by expiry, Worker punish observation, training timing and the
 * snapshot/Replay bounds, the Officers' policy gains the narrow high-block
 * response, so a moment recorded before the change replays under other timing
 * and stays rejected.
 * Version 68 is that bump for the defender-side combo budget (#818): every seat
 * carries a finite sequence budget over its accepted control-denying contacts,
 * successive airborne launches lose lift in 75%/50% stages, a contact that fills
 * the airborne or overall budget ends the sequence as the shared terminal
 * knockdown with one protected hand-back step, and moment files store the
 * per-seat budget — so a moment recorded before the change replays with another
 * contact result and stays rejected.
 * Version 69 is that bump for the Animator work-in-progress milestone (#830):
 * the registry gains the `animator` identity with the measured standing,
 * crouch, fall and grounded envelopes and pose registration, so a moment
 * recorded before the change replays under a different catalog and stays
 * rejected.
 * Version 70 is that bump for the Animator's approved upright walk (#832): the
 * human stand seat gains ground walking, the signed 570 px clip and its seven
 * measured envelopes join the rules data, and a moment recorded before the
 * change replays with another movement and contact history.
 * Version 71 is that bump for the Animator guards and crouched hit (#833): the
 * `animator` registration gains the measured standing-guard, crouching-guard
 * and low-hurt envelopes and the crouched-hit pose context rides the stored
 * moments, so a moment recorded before the change replays under a different
 * catalog and stays rejected.
 * Version 72 changes the guard cost of both shot aims and their guarded-arrival
 * reaction. Older recordings replay those contacts under different rules.
 * Version 73 is that bump for the Animator's standing claw swipes (#843): the
 * human stand seat gains the Light button, two independently grounded attacks
 * through the shared hand alternation, and four measured action cels, while
 * the neutral CPU and combo-free route stay explicit in the registry.
 * Version 74 makes a clod collected during protected combo recovery emit a
 * suppressed zero-power contact instead of a damaging hit or guard outcome.
 * Version 75 combines the Animator's grounded crouch kick (#842) and grounded
 * high two-foot kick (#849): the human stand seat gains the declared Lead Kick
 * route for the crouching two-foot push, the declared Rear Kick button and one
 * planted standing high kick through the shared gate, with their registered
 * clips and measured contact envelopes, while the neutral CPU, roster scope
 * and combo-free route stay explicit in the registry.
 * Version 76 is that bump for the Animator's named CPU policy (#857): the
 * registered identity gains the seat-aware brain that closes on foot,
 * alternates the approved swipes, extends the standing band with the approved
 * high kick, answers a crouching target with the approved crouch kick and
 * guards or backs off through the shared gate, so a moment recorded before the
 * change replays with another decision history and another contact result.
 * Version 77 is that bump for the Story dummy's dedicated fall and grounded
 * cels (#860): the rule-bearing pose registration and reaction state map gain
 * the two authored reaction poses while keeping the existing taking-hit
 * envelope, so the descriptor digest changes while collision, health and
 * outcomes stay unchanged.
 * Version 78 releases the Animator into ordinary play (#858): the registered
 * identity swaps the stand-only `dummy` vitals slot for the catalog's combat
 * `worker` slot, so the same contacts take a real health pool to finish and
 * the walk speed reads from the opponent slot, while the roster and picker
 * flags stay presentation-only outside this identity.
 * Version 79 changes the Animator's close crouch spacing at a wall (#872):
 * when the legal retreat cannot reopen the installed kick's contact band, the
 * policy advances until that retreat is available, so an earlier moment replays
 * with another decision and contact history.
 * Version 80 registers the Animator's approved two-paw claw pounce artwork and
 * poses (#886): the catalog gains the separate four-cel pose-set geometry
 * (idle, crouch, windup and slash) and the pose registration binds its measured
 * envelopes, while the windup and slash action, input and CPU use stay for the
 * companion release (#887).
 * Version 81 registers the Animator's approved airborne Air Wheel art and
 * poses (#884): the catalog gains the six-cel clip, its measured envelopes and
 * its two extended-leg strike zones as art/pose data, while grants, input and
 * the CPU decision stay untouched until the companion release task wires them,
 * so a moment recorded before the change digests a different catalog.
 * Version 82 releases the Animator's higher two-paw claw pounce (#887): the
 * held Up + Light route starts one grounded special with the existing low
 * crouch, a diagonal parabolic flight, one committed claw contact on ascent,
 * descent or touchdown, the slash pose on the contact step and through landing,
 * and punishable recovery; the named CPU gains its pounce route, so a moment
 * recorded before the change replays with another command, motion, contact and
 * policy decision.
 * Version 83 registers the Animator's approved brick toss artwork and poses
 * (#890): the catalog gains the six-cel brick-pocket clip, its measured
 * envelopes, the independent brick prop sprite and the registered launch
 * origin as art/registration data, while grants, input, the launcher and the
 * CPU use stay untouched until the companion release task #891 wires them, so
 * a moment recorded before the change digests a different catalog.
 * Version 84 releases the Animator's forward-hop Air Wheel (#885): the shared
 * double-forward + Lead Kick chord starts one grounded special with one
 * bounded parabolic hop, two independent boot strike windows that end before the
 * four-point landing and a punishable recovery, while the named CPU gains its
 * routed advancing opportunity with bounded reuse, so a moment recorded before
 * the change replays with another command, motion, contact and policy decision.
 * Version 85 moves the Animator's standing claw swipes to the Heavy hand
 * attacks (#894): the plain neutral standing Heavy press starts one swipe
 * through the shared hand alternation, the plain and crouching Light presses
 * start nothing, and both swipes answer with the heavy hit reaction, so a
 * moment recorded before the change replays with another command and contact
 * response.
 * Version 86 is that bump for ending the Animator's pounce travel at touchdown
 * (#905): the arc is spent only while the authored flight is open, so the step
 * that begins before touchdown keeps its final in-flight displacement and
 * grounded recovery no longer replays distance the wall or the body gap
 * refused in the air, and a moment recorded before the change replays with
 * another body position.
 * Version 87 releases the Animator's brick toss (#891): the grounded held-Back
 * + Heavy chord starts the throw before the plain Heavy swipe mapping on every
 * device, the release spawns one independent brick from the registered launch
 * origin on its fixed shallow arc with its swept contact, guard and lifecycle,
 * the seat's own reuse cooldown commits at the release, and the named CPU
 * gains its long-range brick route, so a moment recorded before the change
 * replays with another command, flight, contact and policy decision.
 * Version 88 is that bump for registering the Animator's standing and crouching
 * Light bite cels (#907): the catalog geometry gains the two three-cel bite sets
 * and their measured envelopes, so the rules digest of every recorded moment
 * changes with this art slice.
 * Version 89 registers the Animator's approved off-screen claw jump artwork
 * (#895): the catalog gains the five-cel edge-return clip with its calibrated
 * takeoff, measured envelopes and the preserved claw contact envelope as
 * art/registration data, while grants, input, the trajectory and the CPU use
 * stay untouched until the companion task #896 wires them, so a moment
 * recorded before the change digests a different catalog.
 * Version 90 releases the Light bites (#908) on top of that registration: the
 * plain standing Light press starts the standing bite and the held-Down press
 * the crouching bite on the shared gate, both new catalog moves own their
 * contact, tuning and stance routes, and the named CPU gains both close-band
 * routes with their repeat guard, so a moment recorded before the change
 * replays with another command, contact and policy decision.
 * Version 91 records the Animator's counterplay policy (#881): advancing
 * openers lead into close range and a completed close move leaves a pause.
 * Version 92 releases the off-screen claw jump (#896): the clip gains its
 * real strike, the reentry window and landing swing share one claw contact
 * envelope, the held Forward + Heavy chord and the named CPU's edge-return
 * route start the committed flight, and the action carries its departure and
 * landing plan, so a moment recorded before the change replays with another
 * command, flight, contact and policy decision.
 * Version 93 paces the named Animator CPU's observation and offense (#899):
 * the per-difficulty pacing profile joins the catalog, reactive guard, stance
 * answers and the pounce punish wait for one decided cue episode, every
 * offensive start is charged to a burst whose full run ends in the longer
 * player-actionable yield, and the basic neutral gap starts at the action's
 * real completion or interruption, so a moment recorded before the change
 * replays with other policy decisions and waits.
 * Version 94 is that bump for registering the Animator's crouch-jump bite cels
 * (#916): the catalog geometry gains the two four-cel hop-bite sets, their
 * measured envelopes and the shared tuck reuse, so the rules digest of every
 * recorded moment changes with this art slice.
 * Version 95 is that bump for releasing both crouch-jump bites (#917): the
 * catalog gains the `animatorHopDart` and `animatorHopRise` attacks with their
 * pinned flight paths, command chords and CPU routes, so the rules digest of
 * every recorded moment changes with the released moves.
 * Version 96 is that bump for the Animator's shared weighted offensive decision
 * (#931): the per-difficulty offense weights join the catalog, the named CPU
 * pools its offensively eligible route candidates and commits one seed-backed
 * weighted draw per tactical decision with a bounded family recency penalty and
 * a finite walk-in approach, the per-round seed and the draw state ride the
 * policy memory and moments, and the forward dart's advancing branch covers the
 * band only when the Air Wheel cannot start, so a moment recorded before the
 * change replays with other policy decisions and draws.
 * Version 97 is that bump for the Animator's adaptive outcome feedback (#932):
 * the per-difficulty feedback thresholds join the catalog, started attacks are
 * attributed to their execution id and their commitment setup, the settled
 * results join a round-local history that reweights the same draw, and the
 * adaptive bite approach closes on foot under sustained comparable guards, so
 * a moment recorded before the change replays with other policy decisions.
 * Version 98 opens the Animator's off-screen claw jump as an open-space
 * special (#930): the committed departure clears the immutable world edge from
 * any legal launch root, the named CPU reads that same corridor with its own
 * contact band and can draw the side switch after an opener, and a moment
 * recorded under version 97 is refused rather than replayed on the old
 * corner-only arc. Policy memory still defaults a missing edge-return pause
 * to 0, matching a fresh round.
 * Version 99 is that bump for the staged Slider base kit (#944): the registry
 * gains the `slider` identity with its declared walk clip and the measured
 * idle, walk, guard, hurt, fall and grounded envelopes and pose registration,
 * so a moment recorded before the change replays under a different catalog
 * and stays rejected.
 * Version 100 is that bump for the Slider's rock-horns jab clips (#947): the
 * one common world-scale calibration doubles the staged kit's measured
 * envelopes, and the registered clip geometry joins the catalog, so a moment
 * recorded before the change replays under a different contact geometry and
 * stays rejected.
 * Version 101 is that bump for the Slider's standing Light jabs (#948): the
 * two short-range normals, both pair recipes and the Boxer comic-recoil
 * context join the live fight, so a moment recorded before the change
 * replays under different grants, contacts and restore fields and stays
 * rejected.
 * Version 102 is that bump for the named Slider CPU policy (#949): the staged
 * identity now walks, guards and scores with the approved jab pair under its
 * own brain, and the per-seat decision memory joins the restore fields, so a
 * moment recorded before the change replays with other policy decisions.
 * Version 103 is that bump for the Slider's standing double-palm Encore
 * (#962): the registered five-cel heavy joins the live fight with its measured
 * envelopes, one palm-merged contact, its committed-step advance and the
 * declared Heavy route and grant, and the named policy gains the reuse-paused
 * reach-band start with its extended memory, so a moment recorded before the
 * change replays under different grants, motion, contacts and policy
 * decisions and stays rejected.
 * Version 104 is that bump for the Slider's crouching rock-horns jab (#964):
 * the registered four-cel clip joins the live fight with its measured
 * envelopes, the one merged horn-tip contact, the declared crouched route and
 * grant on the shared Down + Light convention, so a moment recorded before
 * the change replays under different grants, contacts and command routes and
 * stays rejected.
 * Version 105 is that bump for the Slider's standing Normie Nightmare scream
 * (#970) and the Underfoot knee slide (#973): the registered three-cel wave
 * special joins the live fight through the shared back → forward + Heavy
 * chord with its measured envelopes, the sole wave strike zone, the
 * release-keyed wave record and its one voice, and the registered four-cel
 * knee-slide clip, low knockdown, side-swap transfer and Back → Forward +
 * Lead Kick chord join it, so a moment recorded before the change replays
 * under different grants, releases, contacts and command routes and stays
 * rejected.
 * Version 106 is that bump for the named Slider CPU policy's Underfoot start
 * (#974): the same `slider` brain now chooses and starts the registered slide
 * through the shared gate, and the per-seat reuse pause joins the restore
 * fields, so a moment recorded before the change replays with other policy
 * decisions.
 * Version 107 is that bump for the named Slider CPU policy's scream start
 * (#971): the same `slider` brain now chooses and starts the registered wave
 * through the shared gate on a grounded advance or a recovering standing
 * mistake inside the measured wave reach, and the per-seat scream reuse pause
 * joins the restore fields, so a moment recorded before the change replays
 * with other policy decisions.
 * Version 108 is that bump for the Slider's Hair Whirl grab (#975): the
 * registered four-cel clip, distal hair layers, standing Forward → Back +
 * Heavy chord, one confirmed capture and the bounded defender spin join the
 * live fight, so a moment recorded before the change replays under different
 * grants, contacts, restore fields and command routes and stays rejected.
 * Version 109 is that bump for the named Slider CPU policy's Hair Whirl start
 * (#976): the same `slider` brain now chooses and starts the registered grab
 * through the shared gate on a recovering standing mistake or an approach
 * opening inside the measured hair reach, and the per-seat whirl reuse pause
 * joins the restore fields, so a moment recorded before the change replays
 * with other policy decisions.
 * Version 110 is that bump for the Slider's standing knee normal (#981): the
 * registered three-cel clip joins the live fight with its measured envelopes,
 * the one knee contact, the declared standing route and grant on the plain
 * neutral Lead Kick press while the reserved Underfoot chord keeps its
 * precedence, and the named policy gains the pair-cadenced close answer, so a
 * moment recorded before the change replays under different grants, contacts,
 * command routes and policy decisions and stays rejected.
 * Version 111 is that bump for the Slider's Double Plunge special (#979): the
 * registered four-cel clip, Forward → Forward + Lead Kick chord and authored
 * airborne arc join the live fight, so a moment recorded before the change
 * replays under different grants, contacts and command routes and stays
 * rejected. CPU selection stays #980.
 * Version 112 is that bump for the Slider's jumping knee normal (#982): the
 * registered airborne clip joins the live fight with its measured envelopes,
 * the one airborne knee contact on its own short forward arc, the declared
 * standing route, grant and declared Rear Kick button on the plain neutral
 * press, and the named policy gains the corridor answer, so a moment recorded
 * before the change replays under different grants, contacts, command routes
 * and policy decisions and stays rejected.
 * Version 113 is that bump for the named Slider CPU policy's Double Plunge start
 * (#980): the same `slider` brain now chooses and starts the registered airborne
 * special through the shared gate on a recovering or retreating standing
 * opening inside the measured arc corridor, and the per-seat plunge reuse
 * pause joins the restore fields, so a moment recorded before the change
 * replays with other policy decisions.
 * Version 114 is that bump for the Slider's standing Mane Windmill three-lash
 * special (#977): the registered clip joins the live fight with its measured
 * envelopes, the one extended-mane strike zone and the declared Heavy route,
 * and the named policy gains the three-lash series with its reuse pause, so a
 * moment recorded before the change replays under different grants, contacts
 * and policy decisions and stays rejected.
 * Version 115 is that bump for the Underfoot lead-in and glide (#1005): the
 * registered slide keeps its approved cels, 362-unit travel and low contact,
 * but the drive now lasts 150 ms, declared travel ends at 650 ms and the
 * recover finishes at 950 ms, so a moment recorded before the change replays
 * with other contacts, travel and recovery and stays rejected.
 * Version 116 is that bump for the Slider CPU's opener priority (#1006): the
 * same `slider` brain now opens with Underfoot anywhere inside the genuine
 * slide corridor, lets the signature techniques answer before the ordinary
 * jabs and knees, and keeps the reuse pauses as the only repeat bounds, so a
 * moment recorded before the change replays with other policy decisions.
 * Version 117 is that bump for the staged Grandma base kit (#1021): the
 * registered identity joins the shared registry with walk, crouch and both
 * guards, dedicated hurt/fall/down cels and dummy vitals, so a moment recorded
 * before the change replays under a different fighter catalog and stays
 * rejected. Public pickers and the Story queue placeholder stay unchanged
 * until #1020.
 * Version 118 is that bump for the staged Grandma's near-hand light palm
 * (#1027): the staged identity gains the declared Light command, the
 * Version 118 is that bump for the staged Grandma's near-hand light palm
 * (#1027): the staged identity gains the declared Light command, the
 * `grandmaNearPalm` grant with its registered clip and measured envelopes.
 * Version 119 is the combined catalog after the far-hand light palm (#1028)
 * joins that same grant: both standing Light palms share the one alternation.
 * Version 120 is the same bump for the standing heavy double-palm (#1029):
 * the staged identity gains the declared Heavy command and the
 * `grandmaDoublePalm` grant with its registered clip, measured envelopes and
 * the small committed advance, so a moment recorded under either single-palm
 * build replays under a different Grandma catalog and stays rejected.
 * Version 121 is that bump for the staged Grandma's standing lead-kick scuff
 * (#1030): the staged identity gains the declared Lead Kick command and the
 * `grandmaScuff` grant with its registered clip, measured envelopes and one
 * low contact, so a moment recorded before the change replays under a
 * different Grandma catalog and stays rejected.
 * Version 122 was the separate bump on each single-move main: the standing
 * rear-kick boot (#1031) on one and the crouching light palm (#1032) on the
 * other. Version 123 is the combined catalog where both joins landed together:
 * the staged identity gains the declared Rear Kick command with the
 * `grandmaBoot` grant and keeps the `grandmaLowPalm` grant on the shared
 * crouched route, each with its registered clip, measured envelopes and one
 * mid contact, so a moment recorded under either single-move build replays
 * under a different Grandma catalog and stays rejected.
 * Version 124 was the separate bump on each single-move main: the staged
 * Grandma's crouching Lead Kick (#1034) and the staged Bandit base kit
 * (#1043) on different mains. Version 125 is the combined catalog where both
 * joins landed together: the staged identity keeps the `grandmaLowNudge`
 * grant on the shared crouched route with its registered clip, measured
 * envelopes and one low contact, and the registered Bandit identity joins the
 * shared registry with walk, crouch and both guards, dedicated hurt/fall/down
 * cels and dummy vitals, so a moment recorded under either single-move build
 * replays under a different fighter catalog and stays rejected.
 * Version 126 is the combined catalog where the Bandit's declared near-hand
 * light straight (#1051) joins that combined registry: the staged Bandit
 * identity gains the declared Light command with the `banditNearStraight`
 * grant and its registered clip, measured envelopes and one mid contact, so a
 * moment recorded under the single-move build replays under a different
 * fighter catalog and stays rejected.
 * Version 127 is the combined catalog where the staged Grandma's crouching
 * heavy palm «Кто последний?» (#1033) joins it: the staged identity gains the
 * `grandmaLowRise` grant on the shared crouched route with its registered
 * clip, measured envelopes and one mid contact, so a moment recorded under
 * any earlier build replays under a different fighter catalog and stays
 * rejected. The named CPU proof (#1026) and the public releases (#1020,
 * #1042) stay their own tasks.
 * Version 128 is the combined catalog after the staged Bandit's standing
 * far-hand light straight (#1052) joins: the staged identity adds the
 * `banditFarStraight` grant with its registered clip, measured envelopes and
 * one mid contact beside the near-hand straight, both sharing the light-hand
 * alternation, so a moment recorded under the single-straight build replays
 * under a different Bandit catalog and stays rejected. The named CPU proof
 * stays #1050 and the public release stays #1042.
 * Version 129 is the combined catalog after the staged Bandit's standing
 * downward heavy (#1053) joins: the staged identity gains the declared Heavy
 * command with the `banditHeavyDrop` grant, its registered clip, measured
 * envelopes, one blockable mid contact and the authored 5 px follow-through,
 * so a moment recorded under the two-straight build replays under a
 * different Bandit catalog and stays rejected. The named CPU proof stays
 * #1050 and the public release stays #1042.
 * Version 130 is the combined catalog after the staged Bandit's standing Lead
 * Kick (#1054) joins: the staged identity gains the declared Lead Kick
 * command with the `banditShoeNudge` grant, its registered clip, measured
 * envelopes, one blockable mid contact at low-body height and a fixed root,
 * so a moment recorded under the downward-heavy build replays under a
 * different Bandit catalog and stays rejected. The named CPU proof stays
 * #1050 and the public release stays #1042.
 * Version 131 is the combined catalog after the staged Bandit's standing Rear
 * Kick (#1055) joins: the staged identity gains the declared Rear Kick
 * command with the `banditShoePress` grant, its registered clip, measured
 * envelopes, one blockable mid contact at the higher mid band, the committed
 * kick timing and the staged 5 px follow-through, so a moment recorded under
 * the Lead Kick build replays under a different Bandit catalog and stays
 * rejected. The named CPU proof stays #1050 and the public release stays #1042.
 * Version 132 is the combined catalog after the staged Bandit's crouching
 * light straight (#1056) joins: the staged identity gains the
 * `banditLowStraight` grant on the shared crouched route with its registered
 * clip, measured envelopes and one blockable mid contact, launched by the
 * held-Down Light press and holding the crouch through its return without
 * moving the standing Light hand selection, so a moment recorded under the
 * Rear Kick build replays under a different Bandit catalog and stays
 * rejected. The named CPU proof stays #1050 and the public release stays #1042.
 * Version 133 is the combined catalog after the staged Bandit's crouching
 * rising heavy (#1057) joins: the staged identity gains the `banditLowRising`
 * grant on the shared crouched route with its registered clip, measured
 * envelopes and one blockable mid contact with heavy commitment, launched by
 * the held-Down Heavy press and holding the crouch through its return while
 * the neutral standing Heavy keeps its own route, so a moment recorded under
 * the crouching-straight build replays under a different Bandit catalog and
 * stays rejected. The named CPU proof stays #1050 and the public release stays
 * #1042.
 * Version 134 is the combined catalog after the staged Bandit's crouching
 * Lead Kick (#1058) joins: the staged identity gains the `banditLowShoe`
 * grant on the shared crouched route with its registered clip, measured
 * envelopes and one blockable low contact, launched by the held-Down Lead
 * Kick press and holding the crouch through its return while the neutral
 * standing Lead Kick keeps its own route, so a moment recorded under the
 * rising-heavy build replays under a different Bandit catalog and stays
 * rejected. The named CPU proof stays #1050 and the public release stays
 * #1042.
 * Version 135 is the combined catalog after the staged Bandit's crouching
 * Rear Kick sweep (#1059) joins: the staged identity gains the
 * `banditLowSweep` grant on the shared crouched route with its registered
 * clip, measured envelopes, one blockable low contact with the ordinary
 * knockdown and the measured whole-body advance, launched by the held-Down
 * Rear Kick press and holding the crouch through its return while the neutral
 * standing Rear Kick keeps its own route, so a moment recorded under the
 * crouching-Lead-Kick build replays under a different Bandit catalog and
 * stays rejected. The named CPU proof stays #1050 and the public release stays
 * #1042.
 * Version 136 is that bump for the named Bandit CPU policy (#1050): the staged
 * identity now names its own `bandit` brain, walks, guards and scores with the
 * complete grounded normal kit under the seeded opening draw and response
 * pacing, and the per-seat decision memory joins the restore fields, so a
 * moment recorded before the change replays with other policy decisions. The
 * public release stays #1042.
 * Seat binding (#719) does not bump this version. A new moment digests the two
 * recorded seats and the validated move profile (`momentRulesIdentity`), not the
 * whole default registry. `currentRulesIdentity` stays the full-registry token of
 * this version so a stock moment recorded before the binding still loads. A custom
 * moment that only carries that token cannot prove the rules it was played under.
 * Version 134 is that bump for the staged Grandma's Ticket No. 111
 * special (#1036): the staged identity gains the `grandmaTicket` grant on the
 * relative Back → Forward + Light chord with its registered clip, measured
 * envelopes and the flying ticket projectile that carries the one blockable
 * contact, so a moment recorded before the change replays under a different
 * Grandma catalog and stays rejected. The named CPU proof (#1026) and the
 * public release (#1020) stay their own tasks.
 * Version 135 is that bump for the staged Grandma's Ticket No. 111
 * special (#1036): the staged identity gains the `grandmaTicket` grant on the
 * relative Back → Forward + Light chord with its registered clip, measured
 * envelopes and the flying ticket projectile that carries the one blockable
 * contact, so a moment recorded before the change replays under a different
 * Grandma catalog and stays rejected. The named CPU proof (#1026) and the
 * public release (#1020) stay their own tasks.
 * Version 137 is the combined catalog where the named Bandit CPU policy
 * (#1050) and the staged Grandma's Ticket No. 111 special (#1036) meet: the
 * staged Bandit names its own brain with per-seat decision memory and the
 * staged Grandma gains the ticket grant and projectile, so a moment recorded
 * under either single change replays under a different catalog and stays
 * rejected.
 * Version 138 is that bump for the staged Grandma's Queue Starts Here
 * special (#1037): the staged identity gains the `grandmaQueue` grant on the
 * relative Forward → Forward + Heavy chord with its registered clip, measured
 * envelopes and the stationary queue barrier zone effect that carries the one
 * blockable repulsion pulse, so a moment recorded before the change replays
 * under a different Grandma catalog and stays rejected. The named CPU proof
 * (#1026) and the public release (#1020) stay their own tasks.
 * Version 139 is that bump for the staged Grandma's crouching sweep
 * (#1035): the staged identity gains the `grandmaLowSweep` grant on the
 * shared crouched route with its registered clip, measured envelopes, one
 * low contact and the declared whole-body advance, so a moment recorded
 * before the change replays under a different Grandma catalog and stays
 * rejected. The named CPU proof (#1026) and the public release (#1020) stay
 * their own tasks.
 * Version 140 is that bump for the named Grandma CPU policy (#1026): the staged
 * identity now names its own `grandma` brain, walks, guards and scores with the
 * complete authored kit, its specials and the per-seat decision memory that
 * joins the restore fields, so a moment recorded before the change replays
 * with other policy decisions. The public release stays #1020.
 * Version 141 is that bump for the ticket contact fix (#1079): a clean
 * Ticket No. 111 contact passes the configured push through the shared hurt
 * reaction, so the defender is displaced away from the caster in both facings
 * where the previous build held the position, and a moment recorded before
 * the change replays under a different contact result and stays rejected.
 * Version 142 is that bump for the staged Angelika base kit (#1092): the
 * registered identity joins the shared registry with walk, crouch and both
 * guards, dedicated hurt/fall/down cels and dummy vitals, so a moment
 * recorded before the change replays under a different fighter catalog and
 * stays rejected. The named CPU proof and the public release stay #1090's
 * follow-up tasks.
 * Version 143 is that bump for the staged Angelika's far-hand backhand
 * (#1094): the staged identity gains the declared Light command and the
 * `angelikaFarBackhand` grant with its registered clip, measured envelopes
 * and one chest-high standing contact, so a moment recorded before the change
 * replays under a different Angelika catalog and stays rejected.
 * Version 144 is that bump for the staged Angelika's standing Lead Kick
 * (#1096): the staged identity gains the declared Lead Kick command with the
 * `angelikaToeNudge` grant, its registered clip, measured envelopes and one
 * blockable low contact at shin height, so a moment recorded under the
 * base-only build replays under a different Angelika catalog and stays
 * rejected. The named CPU proof stays #1091 and the public release stays
 * #1090.
 * Version 145 is the combined catalog where the staged Angelika's crouching
 * light palm shove (#1098) joins: the staged identity declares the Light
 * command and gains the `angelikaCrouchShoo` grant alongside the standing
 * Lead Kick on the shared crouched route with its registered clip, measured
 * envelopes and one blockable mid contact at the marked palm, so a moment
 * recorded before the combined change replays under a different fighter
 * catalog and stays rejected. The named CPU proof stays #1091 and the public
 * release stays #1090.
 * Version 146 is that bump for the staged Angelika's standing Heavy shoulder
 * bump (#1095): the staged identity declares the Heavy command and gains the
 * `angelikaShoulderBump` grant on the shared standing route with its registered
 * clip, measured standing envelopes, one blockable mid contact at the measured
 * front shoulder and the short committed weight advance, so a moment recorded
 * before the change replays under a different Angelika catalog and stays
 * rejected. The named CPU proof stays #1091 and the public release stays #1090.
 * Version 147 is the combined catalog where the staged Angelika's crouching
 * rising elbow (#1099) joins: the staged identity keeps the declared Heavy
 * command and gains the `angelikaCrouchElbow` grant alongside the far-hand
 * backhand, the standing Lead Kick, the crouching light palm shove and the
 * standing shoulder bump — the held-Down Heavy press takes the shared
 * crouched route with its registered clip, measured envelopes and one
 * blockable mid contact at the marked elbow, while the plain neutral Heavy
 * keeps the standing shoulder bump — so a moment recorded before the
 * combined change replays under a different fighter catalog and stays
 * rejected. The named CPU proof stays #1091 and the public release stays
 * Version 148 is the combined catalog where the staged Angelika's crouching
 * Lead Kick (#1100) joins alongside the crouching rising elbow (#1099): the
 * staged identity gains the `angelikaCrouchSlipNudge` grant on the shared
 * crouched route with its registered clip, measured crouched envelopes and
 * one blockable low slipper contact near the floor, while the standing Lead
 * Kick keeps its own grant and route and the neutral Heavy keeps the
 * standing shoulder bump, so a moment recorded before the combined change
 * replays under a different fighter catalog and stays rejected. The named
 * CPU proof stays #1091 and the public release stays #1090.
 * Version 149 is the combined catalog where the staged Angelika's crouching
 * rear-kick sweep (#1101) joins: the staged identity declares the Rear Kick
 * command and gains the `angelikaCrouchSweep` grant alongside the far-hand
 * backhand, the standing Lead Kick, the crouching light palm shove, the
 * standing shoulder bump, the crouching rising elbow and the crouching Lead
 * Kick — the held-Down Rear Kick press takes the shared crouched route with
 * its registered clip, measured envelopes and one blockable low contact at
 * the marked slipper tip with the ordinary knockdown, while the plain
 * neutral Rear Kick answers nothing and the kick button never moves the
 * Light hand selector — so a moment recorded before the combined change
 * replays under a different fighter catalog and stays rejected. The named
 * CPU proof stays #1091 and the public release stays #1090.
 * Version 150 is that bump for the staged Angelika's near-hand shooing slap
 * (#1093) and the standing Rear Kick (#1097): the staged identity's declared
 * Light button also resolves standing through the shared hand alternation —
 * now across the granted near palm and the far-hand backhand (#1094) — to
 * the `angelikaNearPalm` grant with its registered clip, measured envelopes
 * and one close mid contact, and the plain neutral Rear Kick takes the
 * `angelikaRehearsalKick` grant with its committed kick timing, measured
 * envelopes, one blockable mid contact at waist height and front-slipper
 * planted support, so a moment recorded before the change replays under a
 * different Angelika catalog and stays rejected. Public pickers and the
 * Story service placeholder stay unchanged until #1090; the named CPU proof
 * stays #1091.
 * Version 151 is that bump for the named Angelika CPU policy (#1091): the staged
 * identity names its own `angelika` brain with per-seat decision memory, the
 * shared cue observation and the grounded kit's paced draw and recovery fields,
 * so a moment recorded before the change replays under a different catalog and
 * stays rejected. Public pickers and the Story service placeholder stay
 * unchanged until #1090.
 * Version 152 is that bump for Bandit's Belly Shove special (#1123): the released
 * Bandit descriptor gains the standing banditBellyShove grant with its own
 * registered four-cel clip, measured envelopes, belly mid zone, guard push and
 * bounded advance on the relative Back → Forward + Light route, and the named
 * bandit policy gains its close pressure decision memory and route, so a moment
 * recorded before the change replays under a different catalog and stays
 * rejected. Public pickers and the Story route stay unchanged.
 * Version 153 is that bump for the #1134 standing-matchup calibration. Grandma
 * now draws every approved frame at the 1.35 runtime scale multiplier around
 * its floor anchor with her hurt envelopes, attack zones, advance and stride
 * scaled by the same factor, raising her standing silhouette from 339.2 to
 * 457.92 world units beside Boxer's 570. Boxer's close standing Light still
 * uses the ordinary high jab there; when an upright grounded opponent's
 * standing hurt geometry ends below the Boxer's standard 420..493 jab band
 * (Angelika, Bandit) the active frame draws the existing approved boxer-8
 * body-jab drawing and collides with that same drawing's measured hurt and hit
 * geometry. The approved art files and short opponents' scale stay untouched,
 * and a moment recorded before the change replays with another contact result.
 * Version 160 combines the two version 159 rules lines — Low Tumble plus Umbrella
 * Flight on main and Bandit's Ground Wave on the feature branch — into one ruleset
 * so moments and replays recorded under either version 159 catalog stay distinct.
 * Version 159 combines the version 157 rules line with Grandma's Low Tumble
 * (#1144) and Grandma's Umbrella Flight (#1143): the `grandmaLowTumble` grant
 * and melee knockdown clip with its registered nine-pose set, measured
 * envelopes, relative Forward -> Forward + Light route and the named `grandma`
 * policy's short [150, 210] px low-roll corridor; together with the standing
 * `grandmaUmbrellaFlight` grant on the relative Forward -> Back + Rear Kick
 * chord, its registered four-pose clip set, measured envelopes, shared
 * open/closed umbrella props and one-umbrella availability slot, bounded
 * steering over the arena and past the rival, release/timeout descent, shadowed
 * altitude and the named `grandma` policy's advancing or wall-pinned mid-range
 * relocation selection.
 *
 * Version 157 adds Grandma's Trolley Wrap (#1138) to the combined rules line:
 * the standing `grandmaTrolleyWrap` grant on the relative Back -> Forward +
 * Heavy chord with its registered three-cel push clip and catch drawing, the
 * shared owned tartan trolley prop and busy slot, the independent grounded
 * outbound/off-screen-transit/return/catch route with one blockable low
 * outbound contact into the ordinary knockdown, the harmless return and the
 * named `grandma` policy's grounded approach-band selection.
 *
 * Version 156 combined the 154 rules line with Grandma's Trolley Ride,
 * Stool Backflip and Bandit's Running Headbutt specials plus Grandma's
 * Umbrella Pop:
 *
 * - Trolley Ride (#1137) adds the standing `grandmaTrolleyRide` grant on the
 *   relative Forward -> Forward + Lead Kick chord with its registered three-cel
 *   clip, the separate shared tartan trolley prop, measured envelopes, a low
 *   front contact into ordinary knockdown, bounded mounted ride travel with
 *   wall and body stops, the shared owned trolley busy slot and the named
 *   `grandma` policy's retreating/exposed approach-band selection.
 * - Stool Backflip (#1142) adds the `grandmaStoolBackflip` grant and catalog
 *   clip with its registered ten-pose set, measured envelopes, kicked stool
 *   projectile tuning and state, the relative Forward -> Back + Heavy route
 *   and the named `grandma` policy's boxed-in retreat-and-throw path.
 * - Umbrella Pop (#1139) adds the standing `grandmaUmbrellaPop` grant on the
 *   relative Forward -> Back + Light chord, its registered two-cel clip,
 *   separate open/closed props, canopy mid pulse, guard push, shared owned
 *   umbrella slot and the named `grandma` policy's short canopy-band path.
 * - Running Headbutt (#1125) adds the standing `banditHeadlong` grant with its
 *   registered five-cel set, measured envelopes, forehead mid zone and bounded
 *   slide travel budget on the relative Forward -> Forward + Heavy route, plus
 *   the named bandit policy's observed-retreat decision memory and route.
 *
 * Version 162 combines the Version 161 lines of Grandma's Umbrella Poke
 * (#1140), Bandit's Ground Wave (#1126) and Bandit's Offscreen belly drop
 * (#1127):
 * - Grandma's Umbrella Poke adds the standing `grandmaUmbrellaPoke` grant on
 *   the relative Back -> Forward + Lead Kick chord, its registered three-cel
 *   closed-umbrella clip and measured envelopes, the calibrated tip-only mid
 *   strike at medium range, the shared owned umbrella availability gate and
 *   the named `grandma` policy's tip-band step-check and whiff-punish corridor.
 * - Bandit's Ground Wave adds the standing `banditGroundWave` grant on
 *   relative Back → Forward + Heavy with its registered clip and measured
 *   envelopes, the `projectile.banditWave` low floor-hazard tuning and
 *   independent wave state, and the named bandit policy's observed-standoff
 *   decision memory and route.
 * - Bandit's Offscreen belly drop adds the standing `banditSkyBelly` grant on
 *   relative Forward → Back + Rear Kick with its registered five-cel clip,
 *   measured envelopes, committed exit-snapshot flight plan, landing-dust
 *   layer and one overhead landing hit, and the named bandit policy's
 *   observed-lull decision memory and route.
 *
 * Version 163 combined the Version 162 rules lines of Grandma's Umbrella Poke
 * (#1140) and Bandit's Rolling knockdown and side transfer (#1128) into one
 * ruleset: alongside the standing `grandmaUmbrellaPoke` grant and policy
 * corridor, the released Bandit descriptor gains the standing `banditTumble`
 * grant on relative Forward → Forward + Lead Kick with its registered
 * eight-slot rotation clip, measured rotated envelopes, one shared mid strike
 * window, shared roll travel and bounded side-transfer landing on clean hit,
 * and the named bandit policy's observed spacing/position-swap decision memory
 * and shared approach budget.
 *
 * Version 164 adds Grandma's Umbrella Boomerang (#1141) to the 163 rules line:
 * the standing `grandmaUmbrellaBoomerang` grant on the relative Back ->
 * Forward + Rear Kick chord with its four-pose registered clip, measured
 * envelopes, shared closed-umbrella prop and one-umbrella away gate, the
 * `projectile.umbrellaBoomerang` independent outbound arc / higher return
 * lane / catch tuning and state, and the named `grandma` policy's standing
 * medium-far outbound-opening candidate that keeps normal and trolley
 * alternatives reachable.
 *
 * Version 165 adds Bandit's Floor slab projectile (#1129) to the 164 rules
 * line: the registered seven-slot `banditFloorTile` cast with no melee strike
 * joins Bandit's grants and ranged attacks on the standing Back → Forward +
 * Rear Kick chord and releases one independent low-arc mid slab from the
 * open-hand windup boundary through `projectile.banditTile` with
 * one-slab-per-owner cap and release-keyed reuse cooldown; per-seat
 * `banditTile` flights, reuse deadlines and Floor slab policy memory join
 * moment state, and the named `bandit` policy gains its long-range separation
 * route and response windows, alongside Boomerang's umbrella slot and route
 * state.
 *
 * Version 166 combines that Floor slab rules line with Angelika's and Bandit's
 * runtime scale calibration (#1160). Every approved frame of either short
 * fighter now draws at its uniform multiplier around the registered floor
 * anchor — Angelika 1.56 (standing hurt top 313.7 → 489.37) and Bandit 1.32
 * (370.9 → 489.59) beside Boxer's 570 — with their measured hurt envelopes,
 * attack hit zones, root advances, slide distances and walk strides scaled by
 * the same factor, including the registered Floor slab frames. Boxer's close
 * standing Light therefore uses the ordinary high jab against both instead of
 * the #1134 boxer-8 body-jab fallback. Any moment recorded before this change
 * replays under a different catalog and stays rejected; public pickers and the
 * Story route stay unchanged.
 *
 * Version 168 combines the two version-167 lines: Bandit's Close grab and
 * side throw (#1124) on the standing relative Forward → Back + Light chord
 * with its six-cel registered clip, measured envelopes, front-only active
 * catch zone, hand-socket aligned hold, release-boundary single damage,
 * side-swap or bounded same-side knockdown, post-release facing resolution and
 * per-seat throw policy memory; and Bandit's Red '9' can and small recovery
 * (#1130) on the standing relative Forward → Back + Heavy chord, with its
 * five-cel `banditNineCan` self-heal, left-facing `banditNineCanLeft` drawings
 * and unmirrored white 9, one round charge spent at reveal, one 8% max-HP heal
 * capped at max HP at the `can-heal` completion boundary, per-seat
 * `banditNineCan` charge/pending-heal ledger, and the named `bandit` policy's
 * confirmable close-grab and sub-half-HP separation routes with their
 * observed reads, response windows and replayable memory. Both right-facing
 * `banditNineCan` and left-facing `banditNineCanLeft` geometry tables scale by
 * `BANDIT_SCALE` and frames calibrate via `calibrateFighterFrame`. Any moment
 * recorded under version 167 or earlier stays rejected.
 *
 * Version 169 calibrates Angelika's internal proportions against the
 * dressing-room cutscene face-off (#1171). Instead of one uniform multiplier,
 * Angelika draws every approved frame at the shared horizontal multiplier
 * (`ANGELIKA_X_SCALE`) and maps vertical positions above her registered floor
 * anchor through her standing or crouching segment curves (the grounded KO
 * drawing scales uniformly at the horizontal multiplier), so head/coiffure,
 * torso and legs follow the cutscene reference and her crown-to-sole height is
 * ~96.6% of Boxer's. Hurt envelopes and attack strike zones run through the
 * identical coordinate map and root advances and walk stride scale by the
 * horizontal multiplier. Any moment recorded under version 168 or earlier
 * stays rejected.
 *
 * Version 174 combines Angelika's Hot Set («Горячая укладка», #1180), Back to
 * Your Mark (#1178), Take It from the Top («Сначала», #1179), Overhead Crack
 * (#1185) and Lash Backhand (#1186) on the 169 rules line. `angelikaHotSet`
 * crosses the standing Back → Forward + Lead Kick chord with its four-cel clip
 * and twelve independent fixed-heading spike projectiles driven by
 * `projectile.hotSet` with per-spike collision, hit or block resolution, flight
 * and lifetime, arena/TTL cleanup and the policy's medium-range corridor,
 * reuse/response pacing and snapshot/replay state; `angelikaBackToMark` adds
 * its standing geometry table, relative Forward → Forward + Light chord,
 * front-only catch contact, linked pivot, side-swap or same-side release plan
 * and policy guard-read branch; `angelikaStartAgain` runs its five-drawing
 * standing clip on relative Back → Forward + Heavy with a finite
 * backward/forward model-root curve, one blockable mid palm strike and
 * observed approach/rush policy reads; `angelikaOverheadCrack` and
 * `angelikaLashBackhand` add their standing geometry tables and four-drawing
 * whip clips with authored upper-line and torso-line tip contacts, no root
 * travel and no combo recipe links, and the named policy's visible openings
 * under the shared heavy reuse pause. Any moment recorded under version 173 or
 * earlier stays rejected.
 *
 * Version 177 combines the two version 176 lines: Angelika's Starlight Entrance
 * (#1184) and Angelika's Last Dance (#1188) on top of the version 175 rules
 * line (Hot Set #1180 and the native-facing Back to Your Mark alignment #1195
 * alongside #1178/#1179/#1185/#1186). Starlight adds the `angelikaStarlight`
 * catalog entry and standing geometry table, the free relative Back → Forward
 * + Rear Kick chord (disjoint from every Angelika Light, Lead Kick, Heavy and
 * Rear Kick normal/special route), the front-only flash contact, the timed
 * blind status with zero direct damage, the suspended automatic tracking, the
 * blinded CPU seat's refused offensive starts, the flash-keyed reuse cooldown
 * and the named Angelika policy's special branch. Last Dance adds the
 * `angelikaLastDance` catalog entry and standing geometry table, the standing
 * Down → Back + Heavy chord with its complete-history precedence, the low cast
 * with its single active catch window, the looped latch, the committed tug
 * with its bounded same-side travel, the one release into an ordinary
 * knockdown, the low-guard block answer and the named policy's Last Dance
 * route. Any moment recorded under version 176 or earlier stays rejected.
 *
 * Version 178 anchors the Last Dance loop and its fitted free lash to the caught
 * fighter's posed leading ankle and pulls the rival root along a bounded tug
 * path from its catch position (#1197). Any moment recorded under version 177
 * or earlier stays rejected.
 * Version 179 changes CPU decisions, roster health, guard recovery and the timing reward.
 * Version 180 changes Street Bandit's spacing against repeated kicks and Ground Wave miss events.
 * Version 181 changes Street Grandma's spacing and Umbrella Poke replies after repeated kicks.
 * Version 182 counts guarded dog contacts in the defending seat's replay statistics.
 * Version 183 lets Animator protect exposed feet against repeated low punches and records interrupted kicks during hitstop.
 */
export const RULES_IDENTITY_VERSION = 183;

export interface RulesIdentity { version: number; digest: string }

/** Canonical JSON text: object keys sorted recursively, arrays kept in order. */
export function canonicalRulesText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(entry => canonicalRulesText(entry)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalRulesText(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** FNV-1a over the canonical text: a change detector for rule data, not a security hash. */
export function rulesDigest(data: unknown = combatData): string {
  const text = canonicalRulesText(data);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/** The exact payload the current identity digests: the catalog plus the rule-bearing descriptor slice. */
export function currentRulesData(): Record<string, unknown> {
  return { catalog: combatData, fighters: ruleBearingFighterData() };
}

let cachedDigest: string | null = null;
/**
 * The full-registry token of this mechanics version. Stock moments recorded before
 * seat binding (#719) carry it. A new moment stores `momentRulesIdentity` instead.
 */
export function currentRulesIdentity(): RulesIdentity {
  cachedDigest ??= rulesDigest(currentRulesData());
  return { version: RULES_IDENTITY_VERSION, digest: cachedDigest };
}

/** One validated cel the moment identity covers: timing, pose and the hit boxes that contact reads. */
export interface MomentProfileCel {
  phase: string;
  duration: number;
  pose: number;
  hit: readonly { readonly left: number; readonly bottom: number; readonly right: number; readonly top: number }[];
}
export type MomentProfile = Readonly<Record<string, readonly MomentProfileCel[]>>;

/** The contact-bearing slice of a validated profile. Derived hurt stays out: the pose already names it. */
function ruleBearingProfile(profile: MomentProfile): unknown {
  return Object.fromEntries(Object.keys(profile).map(kind => [kind, profile[kind]!.map(cel => ({
    phase: cel.phase,
    duration: cel.duration,
    pose: cel.pose,
    hit: cel.hit.map(box => ({ left: box.left, bottom: box.bottom, right: box.right, top: box.top })),
  }))]));
}

/**
 * The rules a moment was actually played under (#719): the catalog, the two recorded
 * seats (policy, commands, grants, movement and the pose bindings that contact reads)
 * and the validated move profile. An unused registered fighter, a label or a portrait
 * is not part of the payload. The mechanics version stays beside the digest.
 */
export function momentRulesData(
  fighters: FighterRegistry,
  match: { readonly p1: string; readonly p2: string },
  profile: MomentProfile,
): Record<string, unknown> {
  const slice = ruleBearingFighterData(fighters);
  return {
    catalog: combatData,
    seats: { p1: slice[match.p1], p2: slice[match.p2] },
    profile: ruleBearingProfile(profile),
  };
}

/** The identity a new moment stores and a re-import under the same rules must match. */
export function momentRulesIdentity(
  fighters: FighterRegistry,
  match: { readonly p1: string; readonly p2: string },
  profile: MomentProfile,
): RulesIdentity {
  return { version: RULES_IDENTITY_VERSION, digest: rulesDigest(momentRulesData(fighters, match, profile)) };
}
