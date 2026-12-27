/** The two approved Officer idle cels, then the six approved walk C cels, the three approved shot B cels, the six state/reaction cels, the two summon cels, the approved down-aim cel, the approved baton single cels, the approved baton return cels and the approved crouching uppercut cels; the light punches, the crouch kick, the grounded sweep and the standing lead kick own separately registered clip sets. */
export const officerIdleCount = 2;
export const officerWalkBase = officerIdleCount;
export const officerWalkCount = 6;
/** The approved shot B clip (#521): draw, b-ready and b-shot after the walk cels. */
export const officerShotBase = officerIdleCount + officerWalkCount;
export const officerShotCount = 3;
/**
 * The approved base state poses (#599) and reaction poses (#600) after the shot
 * cels: crouch A, high guard B, the revised low guard A, then hit B and the
 * fall/ground A pair.
 */
export const officerStateBase = officerShotBase + officerShotCount;
export const officerStateCount = 6;
/** The approved dog-summon call cels (#569): turn to camera and fingers-to-lips whistle after the state cels. */
export const officerSummonBase = officerStateBase + officerStateCount;
export const officerSummonCount = 2;
/** The approved down-aim cel (#522) after the summon cels: the downward shot's aim key. */
export const officerShotDownBase = officerSummonBase + officerSummonCount;
export const officerShotDownCount = 1;
/** The approved baton single (#654) after the down-aim cel: hidden draw, reveal, first contact and stow. */
export const officerBatonBase = officerShotDownBase + officerShotDownCount;
export const officerBatonCount = 4;
/** The approved baton return (#655) after the single: turn, second contact and the closing stow. */
export const officerBatonReturnBase = officerBatonBase + officerBatonCount;
export const officerBatonReturnCount = 3;
/** The approved crouching baton uppercut (#675) after the return: rise, rise-sweep, rise-finish, rise-stow and the upright finish. */
export const officerBatonUpperBase = officerBatonReturnBase + officerBatonReturnCount;
export const officerBatonUpperCount = 5;
/** The approved standing baton uppercut (#674) after it: the draw, the ascending sweep, the follow-through, the stow and the idle stance the GIF returns to. */
export const officerBatonUpperStandBase = officerBatonUpperBase + officerBatonUpperCount;
export const officerBatonUpperStandCount = 5;
/**
 * The approved Officer light punches (#651): the left step, its contact and
 * recover, then the planted right travel and contact. One clip set of five cels;
 * the left and right moves address it by pose. Its per-cel registrations carry
 * the approved step advance, so the drawings and the moving fighter stay aligned.
 */
export const officerLightLeftCount = 3;
export const officerLightRightBase = officerLightLeftCount;
export const officerLightRightCount = 2;
export const officerLightCount = officerLightLeftCount + officerLightRightCount;
/** The approved Officer crouch kick (#680): the crouched prepare and its contact, one clip set of two cels. */
export const officerCrouchKickCount = 2;
/** The approved Officer grounded sweep (#681): the crouched prepare and its contact, one clip set of two cels. */
export const officerSweepCount = 2;
/** The approved Officer standing lead kick (#678): the standing prepare and its contact, one clip set of two cels. */
export const officerLeadKickCount = 2;
/** The approved Officer standing rear kick (#679): the standing prepare and its extended contact, one clip set of two cels. */
export const officerRearKickCount = 2;
/** The approved Officer crouch punch (#677): the crouched prepare and its contact, one clip set of two cels. */
export const officerCrouchPunchCount = 2;
/** The approved passive story dummy (#791, #860): the resting and taking-hit poses plus the dedicated falling and grounded cels. */
export const storyDummyCount = 4;
/** The approved Animator base milestone (#830): two idle cels, the four-point crouch, the airborne fall and the grounded pose. */
export const animatorBaseCount = 5;
/** The approved upright strut (#832), including the final weight-transfer in-between, occupies the walk cels after the base cels. */
export const animatorWalkBase = animatorBaseCount;
export const animatorWalkCount = 7;
/** The approved Animator guards and crouched hit (#833): the standing guard, the crouching guard and the dedicated low hurt cel after the walk cels. */
export const animatorDefenseCount = 3;
/** The approved standing claw swipes (#843): left windup/contact and right turn/contact after the defense cels. */
export const animatorClawCount = 4;
/** The approved Animator crouching two-foot kick (#842): the lean, load and press push cels and the two-boot extend, after the claw cels. */
export const animatorKickCount = 4;
export const animatorCount = animatorBaseCount + animatorWalkCount + animatorDefenseCount + animatorClawCount + animatorKickCount;
/** The approved grounded high two-foot kick (#849): lean, load, press, rise and extend in its own clip set. */
export const animatorHighKickCount = 5;
/** The approved airborne Air Wheel (#884): takeoff spring, both alternating kicks, the exchange, the retraction and the four-point landing in its own clip set. */
export const animatorAirWheelCount = 6;
/** The approved two-paw claw pounce (#886): the existing idle and crouch drawings alongside windup and slash in their own clip set. */
export const animatorClawPounceCount = 4;
/** The approved off-screen claw jump (#895): the reused idle and crouch drawings, the calibrated edge takeoff, and the reused returning windup and strike in their own clip set. */
export const animatorEdgeReturnCount = 5;
/** The approved brick toss (#890): the reused idle, the covered-pocket search, the one-brick reveal, the overhead windup, the empty release and the follow-through settle in their own clip set. */
export const animatorBrickPocketCount = 6;
/** The approved chipped masonry brick projectile of the brick toss (#890): an independent prop sprite, not a fighter pose. */
export const animatorBrickCount = 1;
/** The approved standing Light bite (#907): the reused idle plus the open jaw and the snapped bite in their own clip set. */
export const animatorStandingBiteCount = 3;
/** The approved crouching Light bite (#907): the reused crouch plus the open jaw and the snapped bite in their own clip set. */
export const animatorCrouchingBiteCount = 3;
/** The approved forward crouch-jump bite (#916): the reused crouch, the open dart jaw, the closed dart bite and the reused recovery tuck in their own clip set. */
export const animatorHopDartCount = 4;
/** The approved rising crouch-jump bite (#916): the reused crouch, the open rising jaw, the closed rising bite and the reused recovery tuck in their own clip set. */
export const animatorHopRiseCount = 4;
/** The approved Bandit base kit v1 (#1043): two idle cels, four walking cels, crouch, both guards, hurt, falling and grounded/KO. */
export const banditCount = 12;
/** The four ordered walking cels inside the Bandit base set; the per-cel walk envelopes follow this ordinal. */
export const banditWalkCount = 4;
/** The approved Bandit near-hand light straight (#1051): the reused idle cel plus the hand-load preparation and the near-straight contact, in its own three-cel set. */
export const banditNearStraightCount = 3;
/** The approved Bandit far-hand light straight (#1052): the reused idle cel plus the hand-load preparation and the far-straight contact, in its own three-cel set. */
export const banditFarStraightCount = 3;
/** The approved Bandit standing downward heavy (#1053): the reused idle cel plus the hand-load preparation and the heavy-drop contact, in its own three-cel set. */
export const banditHeavyDropCount = 3;
/** The approved Bandit standing Lead Kick (#1054): the reused idle cel plus the kick-load preparation and the shoe-nudge contact, in its own three-cel set. */
export const banditShoeNudgeCount = 3;
/** The approved Bandit standing Rear Kick (#1055): the reused idle cel plus the kick-load preparation and the shoe-press contact, in its own three-cel set. */
export const banditShoePressCount = 3;
/** The approved Bandit crouching light straight (#1056): the reused crouch cel plus the low-hand-load preparation and the low-straight contact, in its own three-cel set. */
export const banditLowStraightCount = 3;
/** The approved Bandit crouching rising heavy (#1057): the reused crouch cel plus the low-hand-load preparation and the low-rising contact, in its own three-cel set. */
export const banditLowRisingCount = 3;
/** The approved Bandit crouching Lead Kick (#1058): the reused crouch cel plus the low-kick-load preparation and the low-shoe contact, in its own three-cel set. */
export const banditLowShoeCount = 3;
/** The approved Bandit crouching Rear Kick sweep (#1059): the reused crouch cel plus the low-kick-load preparation and the low-sweep contact, in its own three-cel set. */
export const banditLowSweepCount = 3;
/** The approved Bandit Belly Shove special (#1123): the reused base idle-a cel plus belly-load, belly-hit and belly-out in its own four-cel set. */
export const banditBellyShoveCount = 4;
/** The approved Bandit Running Headbutt special (#1125): the reused base idle-a cel plus run-load, run-stride, run-pass and run-hit in its own five-cel set. */
export const banditHeadlongCount = 5;
/** The approved Bandit Ground Wave special (#1126): reused base idle-a, slam-load, slam-hit and reused base crouch. */
export const banditGroundWaveCount = 4;
/** The approved Bandit Offscreen belly drop special (#1127): reused base idle-a and crouch plus drop-ascent, drop-descent and drop-land in its own five-cel set. */
export const banditSkyBellyCount = 5;
/** The approved Bandit Rolling knockdown and side transfer special (#1128): roll-load, five roll-tuck rotation slots and two reused base crouch recovery slots. */
export const banditTumbleCount = 8;
export const banditFloorTileCount = 7;
/** The approved Bandit Close grab and side throw special (#1124): grab-open, grab-hold, grab-turn, grab-release and reused base idle-a. */
export const banditSideThrowCount = 5;
/** The approved Bandit Red '9' can special (#1130): can-draw, can-tear, can-heal and two reused base idle-a recovery slots. */
export const banditNineCanCount = 5;
/** The three supplied left-facing Red '9' can drawings (`can-draw-left`, `can-tear-left`, `can-heal-left`) with an unmirrored white 9. */
export const banditNineCanLeftCount = 3;
/** The approved Angelika base kit v1 (#1092): two idle cels, four walking cels, crouch, both guards, hurt, falling and grounded/KO. */
export const angelikaCount = 12;
/** The four ordered walking cels inside the Angelika base set; the per-cel walk envelopes follow this ordinal. */
export const angelikaWalkCount = 4;
/** The approved Angelika near-hand shooing slap (#1093): the reused idle cel plus the light-load preparation and the near-palm contact, in its own three-cel set. */
export const angelikaNearPalmCount = 3;
/** The approved Angelika far-hand backhand (#1094): the reused idle cel plus the light-load preparation and the far-backhand contact, in its own three-cel set. */
export const angelikaFarBackhandCount = 3;
/** The approved Angelika standing Lead Kick (#1096): the reused idle cel plus the toe-load preparation and the toe-nudge contact, in its own three-cel set. */
export const angelikaToeNudgeCount = 3;
/** The approved Angelika crouching rising elbow (#1099): the reused crouch cel plus the low-hand-load preparation and the crouch-elbow contact, in its own three-cel set. */
export const angelikaCrouchElbowCount = 3;
/** The approved Angelika crouching light palm shove (#1098): the reused crouch cel plus the low-hand-load preparation and the crouch-shoo contact, in its own three-cel set. */
export const angelikaCrouchShooCount = 3;
/** The approved Angelika crouching Lead Kick (#1100): the reused crouch cel plus the low-kick-load preparation and the crouch-slip-nudge contact, in its own three-cel set. */
export const angelikaCrouchSlipNudgeCount = 3;
/** The approved Angelika standing Rear Kick (#1097): the reused idle cel plus the rear-load preparation and the rehearsal-kick contact, in its own three-cel set. */
export const angelikaRehearsalKickCount = 3;
/** The approved Angelika crouching rear-kick sweep (#1101): the reused crouch cel plus the sweep-load preparation and the crouch-sweep contact, in its own three-cel set. */
export const angelikaCrouchSweepCount = 3;
/** The approved Angelika Hot Set special (#1180): the reused idle-a, the load/reveal/armed cel, the release head flick and the recover cel in their own four-cel set. */
export const angelikaHotSetCount = 4;
/** The three tapered Hot Set spike prop silhouettes (#1180): short, silver and warm; independent projectile sprites, not fighter poses. */
export const angelikaHotSetSpikesCount = 3;
/** The approved Angelika standing Heavy shoulder bump (#1095): the reused idle cel plus the heavy-load preparation and the shoulder-bump contact, in its own three-cel set. */
export const angelikaShoulderBumpCount = 3;
/** The approved Angelika Back to Your Mark special (#1178): the open-hands invitation, the catch, the first pivot step, the completed turn, the release and the pointing, plus the reused idle-a stance slot, in its own seven-slot set. */
export const angelikaBackToMarkCount = 7;
/** Angelika's Take It from the Top special (#1179): reused idle-a, reset-stop cue, reset-back load, reused walk-2 return and reset-slap contact. */
export const angelikaStartAgainCount = 5;
/** The approved Angelika Starlight Entrance special (#1184): the lapel grip and the opened robe with its opaque lining, plus the reused idle-a stance slot, in its own three-slot set. */
export const angelikaStarlightCount = 3;
/** The approved Angelika Overhead Crack (#1185): the reused idle cel plus the a-load raise, the a-strike crack and the b-load gather, in its own four-cel set. */
export const angelikaOverheadCrackCount = 4;
/** The approved Angelika Lash Backhand (#1186): the reused idle cel plus the b-load hip load, the b-back shoulder turn and the b-strike contact, in its own four-cel set. */
export const angelikaLashBackhandCount = 4;
/** The approved Angelika Last Dance (#1188): the reused idle-a stance, the new low `cast` key and the reused whip `b-load` gather the tug draws, in its own three-cel set. */
export const angelikaLastDanceCount = 3;
/** The approved Grandma base kit v1 (#1021): two idle cels, four walking cels, crouch, both guards, hurt, falling and grounded/KO. */
export const grandmaCount = 12;
/** The four ordered walking cels inside the Grandma base set; the per-cel walk envelopes follow this ordinal. */
export const grandmaWalkCount = 4;
/** The approved Grandma near-hand light palm (#1027): the reused idle cel plus the open preparation and the crossed near-sleeve contact, in its own three-cel set. */
export const grandmaNearPalmCount = 3;
/** The approved Grandma far-hand light palm (#1028): the open-hands preparation and the far-palm contact, in its own two-cel set. */
export const grandmaFarPalmCount = 2;
/** The approved Grandma standing lead-kick scuff (#1030): the kick-open preparation and the scuff contact, in its own two-cel set. */
export const grandmaScuffCount = 2;
/** The approved Grandma standing rear-kick boot (#1031): the kick-open preparation and the boot contact, in its own two-cel set. */
export const grandmaBootCount = 2;
/** The approved Grandma standing heavy double-palm (#1029): the reused idle cel plus the shared open preparation and the both-palms contact, in its own three-cel set. */
export const grandmaDoublePalmCount = 3;
/** The approved Grandma crouching light palm (#1032): the low-open preparation and the low-palm contact, in its own two-cel set. */
export const grandmaLowPalmCount = 2;
/** The approved Grandma crouching Lead Kick (#1034): the low-kick-open preparation and the low-nudge contact, in its own two-cel set. */
export const grandmaLowNudgeCount = 2;
/** The approved Grandma crouching heavy palm (#1033): the low-open preparation and the raised open palm, in its own two-cel set. */
export const grandmaLowRiseCount = 2;
/** The approved Grandma Ticket No. 111 special (#1036): the call preparation and the point gesture, in its own two-cel set. */
export const grandmaTicketCount = 2;
export const grandmaQueueCount = 2;
/** The approved Grandma Umbrella Pop special (#1139): the closed ready pose and the bloom/contact pose, in its own two-cel set. */
export const grandmaUmbrellaPopCount = 2;
/** The approved Grandma Umbrella Flight special (#1143): flight-land opening/landing, airborne flight-up, closed fold and stance return in its own four-cel set. */
export const grandmaUmbrellaFlightCount = 4;
/** The approved Grandma Umbrella Poke special (#1140): closed ready, stepping press and horizontal tip-thrust drawings in its own three-cel set. */
export const grandmaUmbrellaPokeCount = 3;
/** The approved Grandma Umbrella Boomerang special (#1141): throw windup, release drawing, catch-ready and caught drawings in its own four-cel set. */
export const grandmaUmbrellaBoomerangCount = 4;
/** The shared open/closed umbrella props (#1139): separate prop sprites, not fighter poses. */
export const umbrellaClosedCount = 1;
export const umbrellaOpenCount = 1;
/** The approved Grandma Trolley Ride special (#1137): the mounted step-up and two-foot ride drawings, plus the reused idle-a beside the parked cart. */
export const grandmaTrolleyRideCount = 3;
/** The approved Grandma Trolley Wrap special (#1138): cart-mount push, cart-release push/catch and catch-ready drawings. */
export const grandmaTrolleyWrapCount = 3;
/** The shared tartan trolley prop of Grandma's trolley actions (#1137; separate sprite). */
export const trolleyCount = 1;
/** The approved Grandma crouching sweep (#1035): the low-kick-open preparation and the grounded sweep contact, in its own two-cel set. */
export const grandmaLowSweepCount = 2;
/** The approved Grandma Stool Backflip special (#1142): ten pose slots for placement, mount, seat perch, push release, four backward-turn keys, landing and stance return. */
export const grandmaStoolBackflipCount = 10;
/** The approved Grandma Low Tumble special (#1144): nine pose slots for crouch, toe-off, four curled active angles, turn completion, rising crouch and stance return. */
export const grandmaLowTumbleCount = 9;/** The approved Slider base kit v2 (#944): the stance-A idle, the four ordered walking cels, the crouch, both rock-horns guards, the dedicated hurt, the falling and the grounded/KO cel. */
export const sliderCount = 11;
/** The four ordered walking cels inside the base set; the per-cel walk envelopes follow this ordinal. */
export const sliderWalkCount = 4;
/** The approved Slider rock-horns jabs (#947): the left preparation and contact, the right preparation and contact and the double-horns finish, in the shared five-cel set. */
export const sliderJabCount = 5;
/** The approved Slider standing double-palm Encore (#962): the listening windup, the committed drive, the double-palm contact, the release and the recoil, in its own five-cel set. */
export const sliderEncoreCount = 5;
/** The approved Slider crouching rock-horns jab (#964): the reused kit crouch, the preparation, the straight rock-horns contact and the recovery, in its own four-cel set. */
export const sliderCrouchJabCount = 4;
/** The approved Slider Underfoot knee slide (#973): the drive, the two-kneepad slide, the leading-knee contact and the planted-boot recovery, in its own four-cel set. */
export const sliderKneeSlideCount = 4;
/**
 * The approved Slider standing Normie Nightmare scream (#970): the rock-horns
 * inhale windup (the approved jab coda drawing reused), the forward scream
 * release and the reused kit idle the recovery returns to, in its own
 * three-cel set.
 */
export const sliderScreamCount = 3;
/**
 * The approved Slider standing Mane Windmill (#977): the downward pass, the
 * backswing, the forward mane lash and the reused kit idle the finite series
 * settles into, in its own four-cel set.
 */
export const sliderManeWindmillCount = 4;
/** The approved upside-down black-metal cross of the scream's wave (#970): an independent VFX sprite, not a fighter pose. */
/** The approved Slider standing knee normal (#981): the dip preparation, the raised-knee contact and the stand-down recovery, in its own three-cel set. */
export const sliderStandingKneeCount = 3;
/** The approved Slider jumping knee normal (#982): the shared dip preparation (the certified copy of the standing knee's dip drawing), the takeoff lift, the airborne knee contact and the landing, in its own four-cel set. */
export const sliderJumpingKneeCount = 4;
export const sliderScreamCrossCount = 1;
/** The approved Slider Hair Whirl (#975): reused idle, the reach body, the pull and the recovered idle, in its own four-cel set. */
export const sliderHairWhirlCount = 4;
/** The approved Slider Double Plunge (#979): reverse-load, airborne reverse, aim and the two-dagger thrust, in its own four-cel set. */
export const sliderDoublePlungeCount = 4;
/** Distal lock and closing curl layered separately from the Hair Whirl body. */
export const sliderHairWhirlHairCount = 2;
/** Approved Boxer front and back keys of the Hair Whirl defender spin. */
export const sliderHairWhirlSpinCount = 2;
/** The approved shepherd set (#569): ten B-sprint cels, the planted landing, the lunge and five tug grips. */
export const dogRunCount = 10;
export const dogLanding = dogRunCount;
export const dogLunge = dogRunCount + 1;
export const dogTugBase = dogRunCount + 2;
export const dogTugCount = 5;

/**
 * The approved art composition. Each set draws consecutive files from index 0,
 * so adding an approved frame means bumping `count` here; the loader, pose validation
 * and manifest metadata check all read this registry. Resource paths and browser images
 * stay in the loader adapter (`render.ts`). The `boxer` and `worker` sets own the pose
 * indices of their move catalogs; `officer` owns the two approved campaign idle cels,
 * the six approved walk C cels, the three approved shot B cels, the six
 * state/reaction cels, the two summon cels, the approved down-aim cel, the four
 * baton single cels, the three baton return cels, the five crouching uppercut
 * cels and the five standing uppercut cels; the `officerLight` set owns the five
 * approved light-punch cels, the `officerCrouchKick` set the two approved
 * crouch-kick cels (#680), the
 * `officerSweep` set the two approved grounded-sweep cels (#681), the
 * `officerLeadKick` set the two approved standing front-kick cels (#678) and
 * the `officerRearKick` set the two approved standing rear-kick cels (#679), the
 * `officerCrouchPunch` set the two approved crouching-punch cels (#677), the
 * `storyDummy` set the rest, taking-hit, falling and grounded passive
 * story-dummy cels (#791, #860), the
 * `animator` set the five approved Animator base cels (#830), the seven
 * upright-walk cels (#832), the three approved guard and crouched-hit cels
 * (#833), the four standing claw-swipe cels (#843), the four approved
 * crouching-kick cels (#842) and the `animatorHighKick` set's five approved
 * high two-foot kick cels (#849), the `animatorAirWheel` set's six approved
 * airborne Air Wheel cels (#884), the `animatorClawPounce` set's four approved
 * claw-pounce cels (#886), the `animatorBrickPocket` set's six approved brick
 * toss cels (#890), the `animatorEdgeReturn` set's five approved off-screen
 * claw-jump cels (#895), the `animatorStandingBite` and `animatorCrouchingBite`
 * sets' three approved Light-bite cels each (#907), the `animatorHopDart` and
 * `animatorHopRise` sets' four approved crouch-jump bite cels each (#916) and
 * the `animatorBrick` set's
 * one approved brick prop
 * (#890), the `slider` set's eleven approved Slider base-kit-v2 cels (#944), the
 * `sliderJabs` set's five approved rock-horns jab cels (#947), the
 * `sliderEncore` set's five approved standing double-palm Encore cels (#962),
 * the `sliderCrouchJab` set's four approved crouching rock-horns jab cels
 * (#964), the `sliderKneeSlide` set's four approved Underfoot knee-slide cels
 * (#973), the `sliderScream` set's three approved Normie Nightmare cels (#970),
 * the `sliderManeWindmill` set's four approved Mane Windmill cels (#977),
 * the `sliderStandingKnee` set's three approved standing-knee cels (#981),
 * the `sliderHairWhirl` set's four approved Hair Whirl cels (#975), the
 * crouching-kick cels (#842) and the `animatorHighKick` set's five approved
 * `sliderDoublePlunge` set's four approved Double Plunge cels (#979), the
 * `sliderHairWhirlHair` lock and curl layers, the `sliderHairWhirlSpin` Boxer
 * front and back keys, the `sliderJabReact` set's one approved Boxer comic-recoil drawing (#947) and the
 * pose geometry follows. Worker poses 21..26 are the approved walk A «Ровный
 * шаг» cycle; Officer poses 2..7 are walk C, 8..10 are shot B, 11..16 are the
 * crouch, both guards, hit, fall and ground poses, 17..18 are the summon call
 * cels, 19 is the down-aim cel (#522), 20..23 are the baton single (#654), 24..26
 * the baton return (#655), 27..31 the crouching baton uppercut (#675) and 32..36
 * the standing baton uppercut (#674). Animator poses 5..11 are the upright
 * strut, 12..14 the guards and the crouched hit, 15..18 the claw swipes and
 * 19..22 the crouching kick. Slider poses 1..4 are the four ordered walking
 * cels and 5..10 the crouch, both guards, hurt, falling and grounded poses.
 * Grandma poses 0..1 are the two idle cels, 2..5 the four walking cels and
 * 6..11 the crouch, both guards, hurt, falling and grounded poses. Bandit
 * poses 0..1 are the two idle cels, 2..5 the four walking cels and 6..11 the
 * crouch, both guards, hurt, falling and grounded poses. The
 * `grandmaNearPalm` set's three cels are the reused idle-a drawing plus the
 * open preparation and the crossed near-sleeve contact of the pinned attack
 * package (#1027), and the `grandmaDoublePalm` set's three cels are the same
 * idle-a reuse plus the shared open preparation and the both-palms contact of
 * the standing heavy (#1029). The `grandmaLowPalm` set's two cels are the
 * low-open preparation and the low-palm contact of the crouching light palm
 * (#1032) at the kit's crouch registration, and the `grandmaLowNudge` set's
 * two cels are the low-kick-open preparation and the low-nudge contact of the
 * crouching Lead Kick (#1034) at that same registration.
 * (#1032) at the kit's crouch registration. The `banditNearStraight` set's
 * (#1032) at the kit's crouch registration, and the `grandmaLowRise` set's
 * two cels are the same low-open preparation and the raised open palm of the
 * crouching heavy palm (#1033).
 * The `banditNearStraight` set's * three cels are the reused idle-a drawing plus the hand-load preparation and
 * the near-straight contact of the pinned attack package (#1051). The
 * `angelikaNearPalm` set's three cels are the reused idle-a drawing plus the
 * light-load preparation and the near-palm contact of Angelika's pinned
 * normals package (#1093). */
export const spriteSets = {
  boxer: { count: 28 },
  worker: { count: 27 },
  officer: { count: officerIdleCount + officerWalkCount + officerShotCount + officerStateCount + officerSummonCount + officerShotDownCount + officerBatonCount + officerBatonReturnCount + officerBatonUpperCount + officerBatonUpperStandCount },
  /** The approved Officer light punches (#651): left step/contact/recover and the planted right travel/contact. */
  officerLight: { count: officerLightCount },
  /** The approved Officer crouch kick (#680): the crouched prepare and its contact on the shared origin. */
  officerCrouchKick: { count: officerCrouchKickCount },
  /** The approved Officer grounded sweep (#681): the crouched prepare and its contact on the shared origin. */
  officerSweep: { count: officerSweepCount },
  /** The approved Officer standing lead kick (#678): the standing prepare and its contact on the shared origin. */
  officerLeadKick: { count: officerLeadKickCount },
  /** The approved Officer standing rear kick (#679): the standing prepare and its extended contact on the shared origin. */
  officerRearKick: { count: officerRearKickCount },
  /** The approved Officer crouch punch (#677): the crouched prepare and its contact on the shared origin. */
  officerCrouchPunch: { count: officerCrouchPunchCount },
  /** The approved passive story dummy (#791, #860): the rest and body-hit poses plus the dedicated fall and grounded cels on the shared ground line. */
  storyDummy: { count: storyDummyCount },
  /** The approved Animator WIP art: the #830 base states, the seven-cel upright strut (#832), the #833 guards and crouched hit, the #843 claw swipes and the #842 crouching kick. */
  animator: { count: animatorCount },
  /** The approved Animator grounded high two-foot kick (#849): lean, load, press, rise and extend. */
  animatorHighKick: { count: animatorHighKickCount },
  /** The approved Animator airborne Air Wheel (#884): spring, both kicks, exchange, retraction and landing. */
  animatorAirWheel: { count: animatorAirWheelCount },
  /** The approved Animator two-paw claw pounce (#886): idle, crouch, windup and slash on the shared foot line. */
  animatorClawPounce: { count: animatorClawPounceCount },
  /** The approved Animator brick toss (#890): the reused idle plus search, reveal, windup, release and settle on the shared foot line. */
  animatorBrickPocket: { count: animatorBrickPocketCount },
  /** The approved Animator off-screen claw jump (#895): the reused idle and crouch, the calibrated edge takeoff and the reused returning windup and strike on the shared root convention. */
  animatorEdgeReturn: { count: animatorEdgeReturnCount },
  /** The approved Animator standing Light bite (#907): the reused idle, the open jaw and the snapped bite on the shared foot line. */
  animatorStandingBite: { count: animatorStandingBiteCount },
  /** The approved Animator crouching Light bite (#907): the reused crouch, the open jaw and the snapped bite on the shared foot line. */
  animatorCrouchingBite: { count: animatorCrouchingBiteCount },
  /** The approved Animator forward crouch-jump bite (#916): the reused crouch, the open dart jaw, the closed dart bite and the reused recovery tuck on the shared root convention. */
  animatorHopDart: { count: animatorHopDartCount },
  /** The approved Animator rising crouch-jump bite (#916): the reused crouch, the open rising jaw, the closed rising bite and the reused recovery tuck on the shared root convention. */
  animatorHopRise: { count: animatorHopRiseCount },
  /** The approved Grandma base kit v1 (#1021): the two idle cels, four walking cels, crouch, both guards, hurt and the fall/grounded pair on the pinned handoff anchors. */
  grandma: { count: grandmaCount },
  /** The approved Grandma near-hand light palm (#1027): the reused idle cel, the open preparation and the near-sleeve contact at the pinned handoff anchors. */
  grandmaNearPalm: { count: grandmaNearPalmCount },
  /** The approved Grandma far-hand light palm (#1028): the open-hands preparation and the far-palm contact at the kit's standing registration. */
  grandmaFarPalm: { count: grandmaFarPalmCount },
  /** The approved Grandma standing heavy double-palm (#1029): the reused idle cel, the shared open preparation and the both-palms contact at the pinned handoff anchors. */
  grandmaDoublePalm: { count: grandmaDoublePalmCount },
  /** The approved Grandma standing lead-kick scuff (#1030): the kick-open preparation and the scuff contact at the kit's standing registration. */
  grandmaScuff: { count: grandmaScuffCount },
  /** The approved Grandma standing rear-kick boot (#1031): the kick-open preparation and the boot contact at the kit's standing registration. */
  grandmaBoot: { count: grandmaBootCount },
  /** The approved Grandma crouching light palm (#1032): the low-open preparation and the low-palm contact at the kit's crouch registration. */
  grandmaLowPalm: { count: grandmaLowPalmCount },
  /** The approved Grandma crouching heavy palm (#1033): the low-open preparation and the raised open palm at the kit's crouch registration. */
  grandmaLowRise: { count: grandmaLowRiseCount },
  /** The approved Bandit base kit v1 (#1043): the two idle cels, four walking cels, crouch, both guards, hurt and the fall/grounded pair on the pinned handoff anchors. */
  bandit: { count: banditCount },
  /** The approved Angelika base kit v1 (#1092): the two idle cels, four walking cels, crouch, both guards, hurt and the fall/grounded pair on the pinned handoff anchors. */
  angelika: { count: angelikaCount },
  /** The approved Angelika near-hand shooing slap (#1093): the reused idle cel, the light-load preparation and the near-palm contact at the pinned package anchors. */
  angelikaNearPalm: { count: angelikaNearPalmCount },
  /** The approved Angelika far-hand backhand (#1094): the reused idle cel, the light-load preparation and the far-backhand contact at the pinned package anchors. */
  angelikaFarBackhand: { count: angelikaFarBackhandCount },
  /** The approved Angelika standing Lead Kick (#1096): the reused idle cel, the toe-load preparation and the toe-nudge contact at the pinned handoff anchors. */
  angelikaToeNudge: { count: angelikaToeNudgeCount },
  /** The approved Angelika crouching light palm shove (#1098): the reused crouch cel, the low-hand-load preparation and the crouch-shoo contact at the pinned handoff anchors. */
  angelikaCrouchShoo: { count: angelikaCrouchShooCount },
  /** The approved Angelika standing Heavy shoulder bump (#1095): the reused idle cel, the heavy-load preparation and the shoulder-bump contact at the pinned handoff anchors. */
  angelikaShoulderBump: { count: angelikaShoulderBumpCount },
  /** The approved Angelika Back to Your Mark special (#1178): the invitation, catch, both pivot drawings, release and pointing plus the reused idle-a slot at the pinned handoff anchors. */
  angelikaBackToMark: { count: angelikaBackToMarkCount },
  /** The approved Angelika Starlight Entrance special (#1184): the lapel grip, the opened robe and the reused idle-a slot at the pinned handoff anchors. */
  angelikaStarlight: { count: angelikaStarlightCount },
  /** The approved Angelika crouching rising elbow (#1099): the reused crouch cel, the low-hand-load preparation and the crouch-elbow contact at the pinned handoff anchors. */
  angelikaCrouchElbow: { count: angelikaCrouchElbowCount },
  /** The approved Angelika crouching Lead Kick (#1100): the reused crouch cel, the low-kick-load preparation and the crouch-slip-nudge contact at the pinned handoff anchors. */
  angelikaCrouchSlipNudge: { count: angelikaCrouchSlipNudgeCount },
  /** The approved Angelika standing Rear Kick (#1097): the reused idle cel, the rear-load preparation and the rehearsal-kick contact at the pinned handoff anchors. */
  angelikaRehearsalKick: { count: angelikaRehearsalKickCount },
  /** The approved Angelika crouching rear-kick sweep (#1101): the reused crouch cel, the sweep-load preparation and the crouch-sweep contact at the pinned handoff anchors. */
  angelikaCrouchSweep: { count: angelikaCrouchSweepCount },
  /** Angelika's Take It from the Top special (#1179): the five-cel stop-palm, retreat load, return step, palm contact and hand-back clip. */
  angelikaStartAgain: { count: angelikaStartAgainCount },
  /** The approved Angelika Overhead Crack (#1185): the reused idle cel, the a-load raise, the a-strike crack and the b-load gather at the pinned handoff anchors. */
  angelikaOverheadCrack: { count: angelikaOverheadCrackCount },
  /** The approved Angelika Lash Backhand (#1186): reused idle-a, b-load, b-back and b-strike at the pinned handoff anchors. */
  angelikaLashBackhand: { count: angelikaLashBackhandCount },
  /** The approved Angelika Last Dance (#1188): the reused idle-a stance, the new low cast key and the reused b-load gather at the pinned handoff anchors. */
  angelikaLastDance: { count: angelikaLastDanceCount },
  /** The approved Grandma Ticket No. 111 special (#1036): the call preparation and the point gesture at the kit's standing registration. */
  grandmaTicket: { count: grandmaTicketCount },
  grandmaQueue: { count: grandmaQueueCount },
  /** The approved Grandma crouching sweep (#1035): the low-kick-open preparation and the grounded sweep contact at the kit's crouch registration. */
  grandmaLowSweep: { count: grandmaLowSweepCount },
  /** The approved Grandma crouching Lead Kick (#1034): the low-kick-open preparation and the low-nudge contact at the kit's crouch registration. */
  grandmaLowNudge: { count: grandmaLowNudgeCount },
  /** The approved Grandma Stool Backflip special (#1142): placement, mount, perch, push, four flip keys, landing and stance return. */
  grandmaStoolBackflip: { count: grandmaStoolBackflipCount },
  /** The approved Grandma Low Tumble special (#1144): crouch, toe-off tuck, four forward-roll angles, turn finish, rising crouch and stance return. */
  grandmaLowTumble: { count: grandmaLowTumbleCount },
  /** The approved Bandit near-hand light straight (#1051): the reused idle cel, the hand-load preparation and the near-straight contact at the pinned handoff anchors. */
  banditNearStraight: { count: banditNearStraightCount },
  /** The approved Bandit far-hand light straight (#1052): the reused idle cel, the hand-load preparation and the far-straight contact at the pinned handoff anchors. */
  banditFarStraight: { count: banditFarStraightCount },
  /** The approved Bandit standing downward heavy (#1053): the reused idle cel, the hand-load preparation and the heavy-drop contact at the pinned handoff anchors. */
  banditHeavyDrop: { count: banditHeavyDropCount },
  /** The approved Bandit standing Lead Kick (#1054): the reused idle cel, the kick-load preparation and the shoe-nudge contact at the pinned handoff anchors. */
  banditShoeNudge: { count: banditShoeNudgeCount },
  /** The approved Bandit standing Rear Kick (#1055): the reused idle cel, the kick-load preparation and the shoe-press contact at the pinned handoff anchors. */
  banditShoePress: { count: banditShoePressCount },
  /** The approved Bandit crouching light straight (#1056): the reused crouch cel, the low-hand-load preparation and the low-straight contact at the pinned handoff anchors. */
  banditLowStraight: { count: banditLowStraightCount },
  /** The approved Bandit crouching rising heavy (#1057): the reused crouch cel, the low-hand-load preparation and the low-rising contact at the pinned handoff anchors. */
  banditLowRising: { count: banditLowRisingCount },
  /** The approved Bandit crouching Lead Kick (#1058): the reused crouch cel, the low-kick-load preparation and the low-shoe contact at the pinned handoff anchors. */
  banditLowShoe: { count: banditLowShoeCount },
  /** The approved Bandit crouching Rear Kick sweep (#1059): the reused crouch cel, the low-kick-load preparation and the low-sweep contact at the pinned handoff anchors. */
  banditLowSweep: { count: banditLowSweepCount },
  banditBellyShove: { count: banditBellyShoveCount },
  banditHeadlong: { count: banditHeadlongCount },
  banditGroundWave: { count: banditGroundWaveCount },
  banditSkyBelly: { count: banditSkyBellyCount },
  banditTumble: { count: banditTumbleCount },
  slider: { count: sliderCount },
  /** The approved Slider rock-horns jabs (#947): the two preps, both contacts and the double-horns finish at the calibrated kit registration. */
  sliderJabs: { count: sliderJabCount },
  /** The approved Slider standing double-palm Encore (#962): the listening windup, the committed drive, the sole double-palm contact, the release and the recoil at the calibrated kit registration. */
  sliderEncore: { count: sliderEncoreCount },
  /** The approved Slider crouching rock-horns jab (#964): the reused kit crouch, the preparation, the straight rock-horns contact and the recovery at the kit's crouch registration. */
  sliderCrouchJab: { count: sliderCrouchJabCount },
  /** The approved Slider standing Normie Nightmare scream (#970): the reused rock-horns inhale, the forward scream release and the reused kit idle at the handoff registrations. */
  sliderScream: { count: sliderScreamCount },
  /** The approved Slider standing Mane Windmill (#977): the downward pass, the backswing, the forward mane lash and the reused kit idle at the handoff registrations. */
  sliderManeWindmill: { count: sliderManeWindmillCount },
  /** The approved upside-down black-metal cross of the scream's wave (#970): one VFX sprite, not a fighter pose. */
  sliderScreamCross: { count: sliderScreamCrossCount },
  /** The approved Slider Underfoot knee slide (#973): the drive, the two-kneepad slide, the leading-knee contact and the planted-boot recovery at the calibrated kit registration. */
  sliderKneeSlide: { count: sliderKneeSlideCount },
  /** The approved Slider Hair Whirl (#975): reused idle, reach body, pull and recovered idle at the calibrated kit registration. */
  sliderHairWhirl: { count: sliderHairWhirlCount },
  /** The approved Slider Double Plunge (#979): reverse-load, airborne reverse, aim and thrust at the calibrated kit registration. */
  sliderDoublePlunge: { count: sliderDoublePlungeCount },
  /** Distal Hair Whirl lock and closing curl, drawn apart from the Slider body. */
  sliderHairWhirlHair: { count: sliderHairWhirlHairCount },
  /** Approved Boxer front and back keys of the Hair Whirl defender spin. */
  sliderHairWhirlSpin: { count: sliderHairWhirlSpinCount },
  /** The approved Slider standing knee normal (#981): the dip preparation, the raised-knee contact and the stand-down recovery at the calibrated kit registration. */
  sliderStandingKnee: { count: sliderStandingKneeCount },
  /** The approved Boxer-only comic recoil of the Slider's rock-horns contacts (#947): one Boxer drawing, not a Slider pose. */
  /** The approved Slider jumping knee normal (#982): the shared dip copy, the takeoff lift, the airborne knee contact and the landing at their own calibrated registration. */
  sliderJumpingKnee: { count: sliderJumpingKneeCount },
  sliderJabReact: { count: 1 },
  /** The approved chipped masonry brick prop of the brick toss (#890): one projectile sprite, not a fighter pose. */
  animatorBrick: { count: animatorBrickCount },
  /** The approved shepherd cels (#569): one scale for the whole summon, the registered 1.189. */
  /** The approved shepherd cels (#569): ten B-sprint cels, the planted landing, the lunge and five tug grips. */
  dog: { count: dogRunCount + 2 + dogTugCount },
  jab: { count: 2 },
  cross: { count: 1 },
  walk: { count: 4 },
  /** Dirt clod projectile sprite of the approved worker dirt flick (not a fighter pose). */
  dirtClod: { count: 1 },
  /** Ticket No. 111 projectile sprite of Grandma's approved special (#1036; not a fighter pose). */
  ticketProjectile: { count: 1 },
  /** The approved Grandma Umbrella Pop clip (#1139): closed ready and bloom/contact drawings. */
  grandmaUmbrellaPop: { count: grandmaUmbrellaPopCount },
  /** The shared closed umbrella prop of Grandma's umbrella actions (#1139; separate sprite). */
  umbrellaClosed: { count: umbrellaClosedCount },
  /** The shared open umbrella canopy prop of Grandma's umbrella actions (#1139; separate sprite). */
  umbrellaOpen: { count: umbrellaOpenCount },
  /** The approved Grandma Trolley Ride clip (#1137): the one-foot mount, two-foot ride and parked idle drawings. */
  grandmaTrolleyRide: { count: grandmaTrolleyRideCount },
  /** The approved Grandma Trolley Wrap clip (#1138): the push and catch drawings. */
  grandmaTrolleyWrap: { count: grandmaTrolleyWrapCount },
  /** The shared tartan trolley prop of Grandma's trolley actions (#1137; separate sprite). */
  trolley: { count: trolleyCount },
  /** Kicked stool projectile sprite of Grandma's Stool Backflip (#1142; separate prop, not a fighter pose). */
  stoolProjectile: { count: 1 },
  /** The Bandit's low floor shockwave layer sprite (#1126): an independent VFX layer, not a fighter pose. */
  banditWaveFx: { count: 1 },
  /** The Bandit's landing-dust VFX layer sprite (#1127): an independent floor effect layer, not a fighter pose. */
  banditDustFx: { count: 1 },
  /** The approved Grandma Umbrella Flight clip (#1143): opening/landing, airborne, closed fold and residence drawings. */
  grandmaUmbrellaFlight: { count: grandmaUmbrellaFlightCount },
  /** The approved Grandma Umbrella Poke clip (#1140): closed ready, stepping press and tip-thrust drawings. */
  grandmaUmbrellaPoke: { count: grandmaUmbrellaPokeCount },
  /** The approved Grandma Umbrella Boomerang clip (#1141): throw windup, release drawing and the two catch drawings. */
  grandmaUmbrellaBoomerang: { count: grandmaUmbrellaBoomerangCount },
  /** The Bandit's approved Floor slab throw («Кусок пола», #1129): grab, lift, open-hand release and reused follow-through cels. */
  banditFloorTile: { count: banditFloorTileCount },
  /** The approved Bandit Close grab and side throw clip (#1124): open-arms tell, catch hold, turn, release and reused base idle stance. */
  banditSideThrow: { count: banditSideThrowCount },
  /** The Bandit's approved Red '9' can clip (#1130): present from jacket, tear gag, lower dented can completion and recovery. */
  banditNineCan: { count: banditNineCanCount },
  /** Left-facing unmirrored can drawings of Red '9' can (#1130): drawn with canvas scaleX 1 when model faces left so the white 9 reads upright. */
  banditNineCanLeft: { count: banditNineCanLeftCount },
  /** The Bandit's Floor slab prop sprites (#1129): slab in flight, cosmetic floor crack and shatter chips; not fighter poses. */
  banditFloorTileFx: { count: 3 },
  /** The approved Angelika Hot Set clip (#1180): reused idle-a, load/reveal, release and recover cels. */
  angelikaHotSet: { count: angelikaHotSetCount },
  /** The Angelika Hot Set spike prop sprites (#1180): short, silver and warm silhouettes; not fighter poses. */
  angelikaHotSetSpikes: { count: angelikaHotSetSpikesCount },
} as const;

export type SpriteCategory = keyof typeof spriteSets;
export const spriteCategories = Object.keys(spriteSets) as SpriteCategory[];
/**
 * The registered frame set of every separately drawn Officer clip. A move
 * listed here indexes its cel poses in that set instead of the base `officer`
 * set, so a pose outside the clip's own drawings is a registration error rather
 * than a missing frame. The base-set clips (the shots, the baton pair, both
 * uppercuts, the lunge and the summon) stay absent and draw the base set.
 */
export const officerClipSets = {
  lightLeft: 'officerLight', lightRight: 'officerLight', folder: 'officerLight',
  officerCrouchKick: 'officerCrouchKick', officerSweep: 'officerSweep',
  officerLeadKick: 'officerLeadKick', officerRearKick: 'officerRearKick',
  officerCrouchPunch: 'officerCrouchPunch',
} as const satisfies Readonly<Record<string, SpriteCategory>>;
/** Highest drawing index a registered Officer clip draws: its own frame set, else the base `officer` set. */
export function officerClipPoseLimit(kind: string): number {
  const set = (officerClipSets as Readonly<Record<string, SpriteCategory>>)[kind] ?? 'officer';
  return spriteSets[set].count - 1;
}
/** Registered Animator clips drawn outside the base `animator` set; the claw swipes stay on the base set. */
export const animatorClipSets = {
  animatorHighKick: 'animatorHighKick',
  animatorAirWheel: 'animatorAirWheel',
  animatorClawPounce: 'animatorClawPounce',
  animatorStandingBite: 'animatorStandingBite',
  animatorCrouchingBite: 'animatorCrouchingBite',
  animatorHopDart: 'animatorHopDart',
  animatorHopRise: 'animatorHopRise',
  animatorBrickPocket: 'animatorBrickPocket',
  animatorEdgeReturn: 'animatorEdgeReturn',
} as const satisfies Readonly<Record<string, SpriteCategory>>;
/** Highest drawing index a registered Animator clip draws: its own frame set, else the base `animator` set. */
export function animatorClipPoseLimit(kind: string): number {
  const set = (animatorClipSets as Readonly<Record<string, SpriteCategory>>)[kind] ?? 'animator';
  return spriteSets[set].count - 1;
}
/** Registered Grandma clips drawn outside the base `grandma` set; the palms (#1027, #1028), the lead-kick scuff (#1030), the rear-kick boot (#1031), the crouching palm (#1032), the crouching kick (#1034) and the Ticket No. 111 cast (#1036) form the separately drawn attack kit. */
export const grandmaClipSets = {
  grandmaNearPalm: 'grandmaNearPalm',
  grandmaFarPalm: 'grandmaFarPalm',
  grandmaDoublePalm: 'grandmaDoublePalm',
  grandmaScuff: 'grandmaScuff',
  grandmaBoot: 'grandmaBoot',
  grandmaLowPalm: 'grandmaLowPalm',
  grandmaLowNudge: 'grandmaLowNudge',
  grandmaLowRise: 'grandmaLowRise',
  grandmaTicket: 'grandmaTicket',
  grandmaQueue: 'grandmaQueue',
  grandmaLowSweep: 'grandmaLowSweep',
  grandmaUmbrellaPop: 'grandmaUmbrellaPop',
  grandmaUmbrellaFlight: 'grandmaUmbrellaFlight',
  grandmaUmbrellaPoke: 'grandmaUmbrellaPoke',
  grandmaUmbrellaBoomerang: 'grandmaUmbrellaBoomerang',
  grandmaStoolBackflip: 'grandmaStoolBackflip',
  grandmaLowTumble: 'grandmaLowTumble',
  grandmaTrolleyRide: 'grandmaTrolleyRide',
  grandmaTrolleyWrap: 'grandmaTrolleyWrap',
} as const satisfies Readonly<Record<string, SpriteCategory>>;
/** Highest drawing index a registered Grandma clip draws: its own frame set, else the base `grandma` set. */
export function grandmaClipPoseLimit(kind: string): number {
  const set = (grandmaClipSets as Readonly<Record<string, SpriteCategory>>)[kind] ?? 'grandma';
  return spriteSets[set].count - 1;
}
/** Registered Bandit clips drawn outside the base `bandit` set; the standing near-hand straight (#1051), the far-hand straight (#1052), the downward heavy (#1053), the standing Lead Kick (#1054), the standing Rear Kick (#1055), the crouching light straight (#1056), the crouching rising heavy (#1057), the crouching Lead Kick (#1058) and the crouching Rear Kick sweep (#1059) form the separately drawn attack sets. */
export const banditClipSets = {
  banditNearStraight: 'banditNearStraight',
  banditFarStraight: 'banditFarStraight',
  banditHeavyDrop: 'banditHeavyDrop',
  banditShoeNudge: 'banditShoeNudge',
  banditShoePress: 'banditShoePress',
  banditLowStraight: 'banditLowStraight',
  banditLowRising: 'banditLowRising',
  banditLowShoe: 'banditLowShoe',
  banditLowSweep: 'banditLowSweep',
  banditBellyShove: 'banditBellyShove',
  banditHeadlong: 'banditHeadlong',
  banditGroundWave: 'banditGroundWave',
  banditSkyBelly: 'banditSkyBelly',
  banditTumble: 'banditTumble',
  banditFloorTile: 'banditFloorTile',
  banditSideThrow: 'banditSideThrow',
  banditNineCan: 'banditNineCan',
} as const satisfies Readonly<Record<string, SpriteCategory>>;
/** Highest drawing index a registered Bandit clip draws: its own frame set, else the base `bandit` set. */
export function banditClipPoseLimit(kind: string): number {
  const set = (banditClipSets as Readonly<Record<string, SpriteCategory>>)[kind] ?? 'bandit';
  return spriteSets[set].count - 1;
}
/** Registered Angelika clips drawn outside the base `angelika` set; the near-hand shooing slap (#1093), the far-hand backhand (#1094), the standing Lead Kick (#1096), the crouching light palm shove (#1098), the standing Heavy shoulder bump (#1095) and the crouching rising elbow (#1099) form the separately drawn attack kit. */
export const angelikaClipSets = {
  angelikaNearPalm: 'angelikaNearPalm',
  angelikaFarBackhand: 'angelikaFarBackhand',
  angelikaToeNudge: 'angelikaToeNudge',
  angelikaCrouchShoo: 'angelikaCrouchShoo',
  angelikaShoulderBump: 'angelikaShoulderBump',
  angelikaCrouchElbow: 'angelikaCrouchElbow',
  angelikaCrouchSlipNudge: 'angelikaCrouchSlipNudge',
  angelikaRehearsalKick: 'angelikaRehearsalKick',
  angelikaCrouchSweep: 'angelikaCrouchSweep',
  angelikaHotSet: 'angelikaHotSet',
  angelikaBackToMark: 'angelikaBackToMark',
  angelikaStartAgain: 'angelikaStartAgain',
  angelikaStarlight: 'angelikaStarlight',
  angelikaOverheadCrack: 'angelikaOverheadCrack',
  angelikaLashBackhand: 'angelikaLashBackhand',
  angelikaLastDance: 'angelikaLastDance',
} as const satisfies Readonly<Record<string, SpriteCategory>>;
/** Highest drawing index a registered Angelika clip draws: its own frame set, else the base `angelika` set. */
export function angelikaClipPoseLimit(kind: string): number {
  const set = (angelikaClipSets as Readonly<Record<string, SpriteCategory>>)[kind] ?? 'angelika';
  return spriteSets[set].count - 1;
}
/** The base set that owns pose indices and pose-indexed hurt geometry of a fighter. */
export const fighterSet = (worker: boolean): 'boxer' | 'worker' => worker ? 'worker' : 'boxer';
/** Highest pose index a fighter set draws: its drawings are exactly `0 .. count - 1`. */
export const poseLimit = (worker: boolean): number => spriteSets[fighterSet(worker)].count - 1;

/** Measured visible silhouette bounds in source pixels: `[left, top, right, bottom]`, right/bottom exclusive. */
export type VisibleBounds = readonly [left: number, top: number, right: number, bottom: number];
export interface SpriteFrame {
  width: number; height: number; anchorX: number; anchorY: number; scale: number;
  /** Registered alpha bounds of the drawing; placement uses them to keep the silhouette inside the arena. */
  visibleBounds?: VisibleBounds;
}
export type SpriteManifest = { [K in SpriteCategory]: SpriteFrame[] };

export class SpriteManifestError extends Error {}

const FRAME_FIELDS = ['width', 'height', 'anchorX', 'anchorY', 'scale'] as const;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const invalid = (where: string): never => { throw new SpriteManifestError(`Invalid sprite manifest: ${where}`); };

function bounds(value: unknown, width: number, height: number, where: string): VisibleBounds {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(entry => typeof entry === 'number' && Number.isInteger(entry))) {
    return invalid(`${where}: visibleBounds`);
  }
  const [left, top, right, bottom] = value as number[];
  if (left! < 0 || top! < 0 || right! > width || bottom! > height || left! >= right! || top! >= bottom!) {
    return invalid(`${where}: visibleBounds`);
  }
  return [left!, top!, right!, bottom!];
}

export function validateSpriteFrame(value: unknown, where: string): SpriteFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(where);
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  const hasBounds = Object.hasOwn(raw, 'visibleBounds');
  if (keys.length !== FRAME_FIELDS.length + (hasBounds ? 1 : 0)
    || !FRAME_FIELDS.every(field => Object.hasOwn(raw, field))
    || keys.some(key => key !== 'visibleBounds' && !(FRAME_FIELDS as readonly string[]).includes(key))) return invalid(where);
  const { width, height, anchorX, anchorY, scale } = raw;
  if (!finite(width) || width <= 0 || !finite(height) || height <= 0) return invalid(`${where}: size`);
  if (!finite(anchorX) || !finite(anchorY)) return invalid(`${where}: anchor`);
  if (!finite(scale) || scale <= 0 || scale > 3) return invalid(`${where}: scale`);
  if (hasBounds) return { width, height, anchorX, anchorY, scale, visibleBounds: bounds(raw.visibleBounds, width, height, where) };
  return { width, height, anchorX, anchorY, scale };
}

// These runtime drawings are exact copies of frames with approved registration.
const reusedFrames = [
  ['grandmaNearPalm', 0, 'grandma', 0],
  ['grandmaDoublePalm', 0, 'grandma', 0],
  ['banditNearStraight', 0, 'bandit', 0],
  ['banditFarStraight', 0, 'bandit', 0],
  ['banditHeavyDrop', 0, 'bandit', 0],
  ['banditShoeNudge', 0, 'bandit', 0],
  ['banditShoePress', 0, 'bandit', 0],
  ['banditLowStraight', 0, 'bandit', 6],
  ['banditLowRising', 0, 'bandit', 6],
  ['banditLowShoe', 0, 'bandit', 6],
  ['banditLowSweep', 0, 'bandit', 6],
  ['banditBellyShove', 0, 'bandit', 0],
  ['banditHeadlong', 0, 'bandit', 0],
  ['banditGroundWave', 0, 'bandit', 0],
  ['banditGroundWave', 3, 'bandit', 6],
  ['banditSkyBelly', 0, 'bandit', 0],
  ['banditSkyBelly', 1, 'bandit', 6],
  ['banditTumble', 2, 'banditTumble', 1],
  ['banditTumble', 3, 'banditTumble', 1],
  ['banditTumble', 4, 'banditTumble', 1],
  ['banditTumble', 5, 'banditTumble', 1],
  ['banditTumble', 6, 'bandit', 6],
  ['banditTumble', 7, 'bandit', 6],
  ['angelikaNearPalm', 0, 'angelika', 0],
  ['angelikaFarBackhand', 0, 'angelika', 0],
  ['angelikaToeNudge', 0, 'angelika', 0],
  ['angelikaCrouchShoo', 0, 'angelika', 6],
  ['angelikaCrouchElbow', 0, 'angelika', 6],
  ['angelikaCrouchSlipNudge', 0, 'angelika', 6],
  ['angelikaRehearsalKick', 0, 'angelika', 0],
  ['angelikaCrouchSweep', 0, 'angelika', 6],
  ['angelikaShoulderBump', 0, 'angelika', 0],
  ['angelikaHotSet', 0, 'angelika', 0],
  ['angelikaBackToMark', 6, 'angelika', 0],
  ['angelikaStartAgain', 0, 'angelika', 0],
  ['angelikaOverheadCrack', 0, 'angelika', 0],
  ['angelikaLashBackhand', 0, 'angelika', 0],
  ['angelikaLastDance', 0, 'angelika', 0],
  ['angelikaLastDance', 2, 'angelikaOverheadCrack', 3],
  ['angelikaStartAgain', 3, 'angelika', 3],
  ['angelikaStarlight', 2, 'angelika', 0],
  ['animatorEdgeReturn', 0, 'animator', 0],
  ['animatorEdgeReturn', 1, 'animator', 2],
  ['animatorEdgeReturn', 3, 'animatorClawPounce', 2],
  ['animatorEdgeReturn', 4, 'animatorClawPounce', 3],
  ['sliderScream', 0, 'sliderJabs', 4],
  ['sliderScream', 2, 'slider', 0],
  ['sliderManeWindmill', 3, 'slider', 0],
  ['sliderHairWhirl', 0, 'slider', 0],
  ['sliderHairWhirl', 3, 'slider', 0],
  ['grandmaTrolleyRide', 2, 'grandma', 0],
  ['grandmaTrolleyWrap', 0, 'grandmaTrolleyRide', 0],
  ['grandmaUmbrellaFlight', 2, 'grandmaUmbrellaPop', 0],
  ['grandmaUmbrellaFlight', 3, 'grandma', 0],
  ['grandmaUmbrellaPoke', 0, 'grandmaUmbrellaPop', 0],
  ['grandmaUmbrellaPoke', 1, 'grandmaUmbrellaPop', 1],
  ['grandmaUmbrellaBoomerang', 2, 'grandmaTrolleyWrap', 2],
  ['grandmaUmbrellaBoomerang', 3, 'grandmaUmbrellaPop', 1],
  ['banditFloorTile', 3, 'banditFloorTile', 2],
  ['banditFloorTile', 4, 'banditBellyShove', 3],
  ['banditFloorTile', 5, 'bandit', 0],
  ['banditFloorTile', 6, 'bandit', 0],
  ['banditSideThrow', 4, 'bandit', 0],
  ['banditNineCan', 3, 'bandit', 0],
  ['banditNineCan', 4, 'bandit', 0],
] as const satisfies readonly (readonly [SpriteCategory, number, SpriteCategory, number])[];

/** The canonical reused source slot for an exact-reuse frame, or undefined when the slot owns its own drawing. */
export function reusedFrameSource(category: SpriteCategory, index: number): { category: SpriteCategory; index: number } | undefined {
  const entry = reusedFrames.find(([set, idx]) => set === category && idx === index);
  return entry ? { category: entry[2], index: entry[3] } : undefined;
}

/** Parses the manifest and binds exact reuse to the source frame's registration. */
export function validateSpriteManifest(value: unknown, categories: readonly SpriteCategory[] = spriteCategories): SpriteManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('root');
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== spriteCategories.length || !spriteCategories.every(category => Object.hasOwn(raw, category))) {
    return invalid('sets');
  }
  const manifest = Object.fromEntries(spriteCategories.map(category => {
    const frames = raw[category];
    if (!Array.isArray(frames) || frames.length !== spriteSets[category].count) return invalid(`${category}: frames`);
    return [category, frames.map((entry, index) => validateSpriteFrame(entry, `${category}[${index}]`))];
  })) as SpriteManifest;
  bindReusedSpriteFrames(manifest, categories);
  return manifest;
}

export function bindReusedSpriteFrames(manifest: SpriteManifest, categories: readonly SpriteCategory[]): void {
  for (const [set, index, sourceSet, sourceIndex] of reusedFrames) {
    if (!categories.includes(set)) continue;
    const drawing = manifest[set][index]!, source = manifest[sourceSet][sourceIndex]!;
    if (FRAME_FIELDS.some(field => drawing[field] !== source[field])
      || Boolean(drawing.visibleBounds) !== Boolean(source.visibleBounds)
      || drawing.visibleBounds?.some((edge, i) => edge !== source.visibleBounds?.[i])) {
      invalid(`${set}[${index}]: registration differs from reused ${sourceSet}[${sourceIndex}]`);
    }
    manifest[set][index] = source;
  }
}
