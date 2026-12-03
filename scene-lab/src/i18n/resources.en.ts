/**
 * English catalog. Mirrors the RU key schema exactly; parity is enforced by
 * `tests/i18n.test.ts`. Keys present only in one language would silently fall
 * back to Russian at runtime — the unit test keeps that from drifting.
 */

export const common = {
  actions: {
    retry: 'Retry',
    menu: 'Menu',
  },
  nav: {
    practice: 'PRACTICE ↗',
  },
  sound: {
    template: 'SOUND {{state}}',
    on: 'ON',
    off: 'OFF',
    unavailable: 'SOUND UNAVAILABLE',
  },
  lang: {
    label: 'Interface language',
    ru: 'Русский язык интерфейса',
    en: 'English interface',
  },
  pad: {
    ready: 'GAMEPAD: {{family}} — READY',
    unsupported: 'GAMEPAD: STANDARD LAYOUT REQUIRED · KEYBOARD AND TOUCH WORK',
    disconnected: 'GAMEPAD DISCONNECTED · CONNECT IT AND PRESS A BUTTON',
    unavailable: 'GAMEPAD: API UNAVAILABLE · KEYBOARD AND TOUCH WORK',
    unseen: 'NO GAMEPAD · PRESS A BUTTON ON THE CONTROLLER',
  },
  padLayout:
    'A / × — light · X / □ — heavy · B / ○ — front leg · Y / △ — rear leg · ' +
    'LB/RB — block · LT/L2 — jump · RT/R2 — dodge · Menu/Options — pause',
};

export const game = {
  menu: {
    label: 'Main menu',
    newGame: 'New game',
    practice: 'Practice',
    backstory: 'Backstory',
    devTools: 'DEV tools',
    settings: 'Settings',
  },
  settings: {
    label: 'Game settings',
    kicker: "BOXER'S REVENGE II",
    title: 'SETTINGS',
    tabsLabel: 'Settings sections',
    tabs: {
      game: 'GAME',
      dev: 'DEV',
    },
    back: 'Back to menu',
    game: {
      sound: 'SOUND',
      language: 'LANGUAGE',
      fullscreen: 'FULLSCREEN',
      fullscreenOn: 'EXIT',
      fullscreenOff: 'ENTER',
      fullscreenUnsupported: 'Unavailable in this browser',
      reset: 'RESTORE DEFAULTS',
      resetDone: 'Settings restored to defaults.',
    },
    dev: {
      hitboxes: 'HITBOXES',
      hitboxesNote: 'Show strike and hurt zones in the fight.',
      camera: 'COMBAT CAMERA',
      cameraNote: 'Follow and zoom in fights. The editor, practice and reduced motion keep the full frame.',
    },
  },
  system: {
    fullscreenAria: 'Fullscreen',
    exitFullscreenAria: 'Exit fullscreen',
    fullscreenError: 'Fullscreen is unavailable in this browser.',
  },
  dev: {
    title: 'WORKSHOP',
    back: 'Back to menu',
    tools: {
      fight: 'Fight and editor',
      animations: 'Animations',
      scenes: 'Scenes and the film',
      lighting: 'Light',
    },
  },
  opponents: {
    worker: 'Worker',
    precinct: 'Beat officer',
    animator: 'Animator',
    slider: 'Street punk',
    service: 'Angelika',
    queue: 'Old woman',
    bandit: 'Bandit',
  },
  stub: {
    eyebrow: 'THE FIGHT IS STILL AHEAD',
    continue: 'Continue the story',
  },
  completed: {
    eyebrow: 'STORY COMPLETE',
    back: 'Main menu',
  },
  intro: {
    skip: 'Skip intro →',
  },
  cutscene: {
    next: 'Next ▸',
    hold: 'Hold to skip the scene',
    holdActive: 'Skipping scene',
    holdActiveShort: 'Skip',
    holdRelease: 'Release for next',
    holdStatus: 'Skipping the scene',
    nextAria: 'Next. Hold to skip the scene.',
    holdAria: 'Skipping the scene. Release to go to the next slide.',
    input: {
      space: 'Space',
      pad: 'A / ×',
      touch: 'Touch',
    },
  },
  load: {
    art: 'Loading artwork…',
  },
  errors: {
    artLoad: 'Failed to load the artwork.',
    fightLoad: 'Failed to load the fight.',
    audio: 'Audio is unavailable in this browser. Playback continues without sound.',
  },
};

export const hud = {
  names: {
    boxer: 'BOXER',
    worker: 'WORKER',
  },
  guard: {
    label: 'GUARD',
  },
  roundNote: 'ONE ROUND',
  aria: {
    shell: 'Fight arena',
    arena: 'Fight against the Worker. Controls are described below the arena.',
    hud: 'Fight state',
    playerHealth: 'Boxer health',
    playerGuard: 'Boxer guard',
    workerHealth: 'Worker health',
    workerGuard: 'Worker guard',
    touch: 'Touch controls',
    instructions: 'How to play',
  },
  guardLowSuffix: ' · low guard',
  canvas: {
    block: 'BLOCK',
    guardBreak: 'GUARD BROKEN',
  },
  intro: {
    eyebrow: 'THE YARD BY THE PRECINCT',
    titleHtml: 'TIME TO<br><em>MOVE ASIDE.</em>',
  },
  difficulty: {
    label: 'Difficulty',
    street: 'Street',
    warmup: 'Warm-up',
  },
  load: {
    art: 'LOADING ARTWORK…',
    prepare: 'Preparing the yard and the fighters.',
    startPage: 'START THE FIGHT →',
    reload: 'RETRY LOADING',
    readyPage: 'Keyboard or the buttons under the arena.',
    readyEmbedded: 'The fight is ready.',
    prepareFail: 'Failed to prepare the fight.',
    timeout: 'Loading did not finish within {{seconds}} s. Check the connection and try again.',
    image: 'Failed to load artwork: {{name}}',
    manifest: 'Failed to load the artwork list.',
    poses: 'The fighter pose list is corrupted.',
    canvas: 'This browser does not support canvas drawing.',
  },
  pause: {
    eyebrow: 'A BREATHER',
    title: "DON'T GO FAR.",
    note: 'The fight is paused.',
    exportSaved: 'Fight file saved.',
    exportError: 'Could not save the fight recording.',
  },
  actions: {
    resume: 'RESUME',
    guide: 'Moves',
    restartFight: 'Restart',
    exportFight: 'DOWNLOAD FIGHT',
    again: 'ONE MORE',
    continue: 'CONTINUE →',
    nextScene: 'Next — to the precinct ↗',
    toMenu: 'MENU',
  },
  guide: {
    eyebrow: 'MOVE LIST',
    title: 'BOXER MOVES',
    back: 'Back to pause',
    or: 'or',
    previewLabel: 'Preview',
    pauseBadge: 'PAUSE',
    operators: '×2 — two presses · + — together · → — then',
    nav: '↑↓ choose · SPACE preview · ESC back to pause',
    operator: {
      and: 'together',
      then: 'then',
      or: 'or',
      twice: 'two presses',
    },
    use: 'When to use',
    risk: 'Watch out',
    preview: 'Looping move preview',
    previewError: 'The preview did not start. Text and exit stay available.',
    play: 'Play preview',
    pause: 'Pause preview',
    stepBack: 'Frame back',
    stepForward: 'Frame forward',
    catalog: 'Catalog',
    prevMove: 'Previous move',
    nextMove: 'Next move',
    groups: {
      punches: 'Punches',
      kicks: 'Kicks',
      series: 'Series',
      defense: 'Defense',
    },
    device: {
      keyboard: 'Keyboard',
      pad: 'Gamepad',
      touch: 'Touch',
    },
    legend: {
      keyboard: 'Toward the opponent: forward is {{fwd}} · back is {{back}}',
      pad: 'Toward the opponent: forward is {{fwd}} · back is {{back}}',
      touch: 'Toward the opponent: forward is {{fwd}} · back is {{back}}',
    },
    buttons: {
      light: 'HIT',
      heavy: 'STRONG',
      leadKick: 'FRONT LEG',
      rearKick: 'REAR LEG',
      block: 'BLOCK',
    },
  },
  result: {
    labelTime: 'TIME IS UP',
    labelWin: 'THE WAY IS CLEAR',
    labelEnd: 'THE FIGHT IS OVER',
    titleWin: 'MATTER SETTLED.',
    titleDraw: 'HONOURS EVEN.',
    titleLoss: 'THE WRONG ARGUMENT.',
    copyWin: 'The Worker raised no more objections.',
    copyDraw: 'This calls for another discussion.',
    copyLoss: 'The shovel had arguments of its own. Try blocking and countering.',
    koTime: 'TIME!',
    ko: 'K.O.',
    koDouble: 'DOUBLE K.O.',
  },
  stats: {
    hits: 'HITS',
    hits_one: 'HIT',
    hits_few: 'HITS',
    hits_other: 'HITS',
    blocks: 'BLOCKS',
    blocks_one: 'BLOCK',
    blocks_few: 'BLOCKS',
    blocks_other: 'BLOCKS',
    timeLabel: 'FIGHT TIME',
  },
  callout: {
    versus: 'BOXER VS THE WORKER',
    fight: 'FIGHT!',
    combo: '{{count}} HITS IN A ROW',
    combo_one: '{{count}} HIT IN A ROW',
    combo_few: '{{count}} HITS IN A ROW',
    combo_other: '{{count}} HITS IN A ROW',
    comboDamage: '−{{damage}} HP ({{percent}}%)',
  },
  toolbar: {
    pause: 'PAUSE ',
    resume: 'RESUME ',
    fullscreen: 'FULLSCREEN ↗',
    fullscreenError: 'Fullscreen is unavailable in this browser.',
  },
  technique: {
    template: 'MOVE: {{name}}',
    stance: 'STANCE',
    heavyRight: 'RIGHT HOOK',
    heavyLeft: 'LEFT HOOK',
  },
  moves: {
    jab: 'JAB',
    cross: 'CROSS',
    heavy: 'HEAVY',
    low: 'LOW',
    upper: 'UPPERCUT',
    rising: 'STANDING UPPERCUT',
    leadKick: 'FRONT-LEG STRAIGHT',
    rearKick: 'REAR-LEG STRAIGHT',
    doublePiston: 'DOUBLE PISTON',
    heelSlide: 'HEEL SLIDE',
    crouchKick: 'CROUCH STRAIGHT',
    crouchSweep: 'BRACED SWEEP',
    long: 'LONG STRAIGHT',
    overhand: 'OVERHAND',
    backfist: 'BACKFIST',
    ram: 'RAM STRAIGHT',
    counter: 'STEP → ONE-TWO',
    poke: 'POKE',
    sweep: 'SWEEP',
    overhead: 'OVERHEAD',
    thrust: 'LUNGE',
    spin: 'SPIN',
    shove: 'SHAFT PUSH',
    lowHigh: 'SWEEP → OVERHEAD',
  },
  worker: {
    state: 'WORKER · {{stage}}/3 · {{phase}}{{swap}}',
    swap: ' · SWITCHING GRIP',
    hold: 'HOLDS DISTANCE',
    press: 'PRESSING FORWARD',
    tired: 'GASPING OUT',
  },
  hints: {
    gripSwap: 'GRIP SWITCH — TIME TO ATTACK',
    idle: 'BAIT THE LUNGE. STEP IN AFTER THE MISS.',
    recover: 'RETURNS THE SHOVEL — WINDOW TO ANSWER',
    shove: 'SHAFT PUSH — BLOCK OR STEP OUT OF THE CORNER',
    lowHighLow: 'COMBO: LOW FIRST — CROUCH BLOCK',
    lowHighHigh: 'COMBO: NOW OVERHEAD — STAND AND BLOCK',
    sweep: 'SHOVEL LOW — CROUCH BLOCK OR BACK OFF',
    overhead: 'OVERHEAD STRIKE — STANDING BLOCK OR RETREAT',
    spin: 'SPIN — TWO STRIKES. BLOCK AND ANSWER AFTER IT STOPS',
    thrust: 'LONG LUNGE — RETREAT OR RAISE YOUR GUARD',
    poke: 'POKE — CROUCH OR RAISE YOUR GUARD',
  },
  guardText: {
    idle: 'HOLD L TO BLOCK',
    inactive: 'L — BLOCK · S + L — LOW',
    paused: 'BLOCKING PAUSED',
    broken: 'GUARD BROKEN',
    impactHigh: 'STANDING BLOCK · STRIKE ABSORBED',
    impactLow: 'LOW BLOCK · STRIKE ABSORBED',
    high: 'STANDING BLOCK · STOPS OVERHEAD',
    low: 'LOW BLOCK · STOPS SWEEPS',
    afterAttack: 'BLOCK AFTER THE STRIKE ENDS',
    airborne: 'NO BLOCKING IN THE AIR',
    afterDodge: 'BLOCK AFTER THE DODGE',
    stunned: 'STUNNED · BLOCKING UNAVAILABLE',
  },
  phases: {
    menu: 'The yard by the precinct',
    countdown: 'Boxer vs the Worker',
    fighting: 'The fight is on',
    ending: 'Ending the fight',
    paused: 'Paused',
    win: 'Boxer wins',
    loss: 'Worker wins',
    draw: 'Draw',
    koLabel: 'Knockout',
    timeUp: 'Time is up',
  },
  touch: {
    left: 'Move left',
    down: 'Crouch',
    right: 'Move right',
    up: 'Up',
    dodge: 'DODGE',
    block: 'BLOCK',
    light: 'STRIKE',
    heavy: 'HEAVY',
    leadKick: 'FRONT LEG · N',
    rearKick: 'REAR LEG · M',
    crouchKick: 'CROUCH STRAIGHT · ↓ + N',
    crouchSweep: 'BRACED SWEEP · ↓ + back + N',
    doublePiston: 'PISTON · FORWARD ×2 + N',
    heelSlide: 'HEEL SLIDE · BACK → FORWARD + N',
    ram: 'RAM · FORWARD ×2 + J',
    counter: 'ONE-TWO · BACK → FORWARD + J',
    long: 'LONG STRAIGHT',
    overhand: 'OVERHAND',
    backfist: 'BACKFIST',
    moreMoves: 'MORE MOVES',
  },
  controls: {
    quick: 'A / D — step · J / K — strikes · L — block · N / M — kicks · ESC — pause',
  },
  instructions: {
    titleMove: 'MOVEMENT',
    moveHtml:
      '<kbd>A</kbd><kbd>D</kbd> step <span class="divider">/</span> <kbd>W</kbd> up ' +
      '<span class="divider">/</span> <kbd>S</kbd> crouch',
    moveNote: 'Arrow keys work too · Space — jump',
    titleMoves: 'ARGUMENTS',
    movesHtml:
      '<kbd>J</kbd> fast <span class="divider">/</span> <kbd>K</kbd> heavy ' +
      '<span class="divider">/</span> <kbd>L</kbd> block <span class="divider">/</span> <kbd>U</kbd> dodge',
    movesNoteHtml:
      'N — front-leg straight · M — rear-leg straight<br>' +
      '↓ + N — crouch straight · ↓ + back + N — braced sweep. Both are blocked low.<br>' +
      'Forward, forward + N — double piston: front → rear, the second strike knocks back harder.<br>' +
      'Back, forward + N — heel slide: a low sliding strike with a sweep; blocked low.<br>' +
      'Regular kicks hit the body from the ground. The rear one reaches further and pushes harder; the front one recovers faster.<br>' +
      '↑ + J — hopping uppercut · ↓ + J — low strike<br>' +
      '↓ + K — uppercut from the crouch · ↑ + K — overhead<br>' +
      'Press again for every strike. A combo can be buffered in advance; a block or a miss breaks it.<br>' +
      'Combos: J → J → K · J → K → uppercut<br>' +
      'Forward, forward + K — long straight · Back + K — backfist<br>' +
      'Forward, forward + J — ram: two strikes, the second knocks the opponent down.<br>' +
      'Back, forward + J — step and one-two: straight → hook, the opponent stays standing.<br>' +
      'Overhead beats a low block. The backfist is a sweeping strike that knocks back.<br>' +
      'New moves are thrown from the ground. Directions are relative to the opponent. Two directions within 280 ms; then J, K or N within 250 ms.',
    titleBlock: 'HOW BLOCKING WORKS',
    blockHelpHtml:
      'Hold L or the BLOCK button.<br>' +
      'Standing — against pokes, lunges, spins and overhead strikes.<br>' +
      'S + L or ↓ + BLOCK — against sweeps.<br>' +
      'Blocking is unavailable while striking, jumping or stunned.<br>' +
      'Blocking spends guard, not health. Release it to recover.<br>' +
      'At zero the guard breaks — a window for a strike opens.',
  },
};

/** Practice page: short game exercises, their goals, causes and quick outcomes. */
export const practice = {
  start: 'TRAINING READY',
  aria: { shell: 'Practice exercise arena', canvas: 'Practice exercise. The task and controls are in the card next to the arena.' },
  intro: {
    eyebrow: 'CONTINUOUS TRAINING',
    titleHtml: 'SHORT TASKS.<br><em>NO EXAM.</em>',
    copy: 'Pick an exercise and train at once: a hint explains the miss and the next exchange starts by itself.',
  },
  label: 'EXERCISE',
  goalLabel: 'GOAL',
  live: 'TRAINING',
  roundNote: 'TRAINING',
  progress: '{{step}}/{{total}}',
  stepsLabel: 'Task steps',
  pickInPause: 'CHANGE THE EXERCISE',
  lessons: {
    combo: 'Combo J → J → K',
    mixed: 'Combo J → J → N → M',
    ram: 'Ram straight',
    lowHigh: 'Low → high',
    punish: 'Punish the whiff',
    heelSwap: 'Slide and turn',
  },
  goals: {
    combo: 'Land three strikes as one confirmed combo: light, second light and heavy without a break.',
    mixed: 'Land four strikes as one combo: two lights, the lead leg and the rear leg without a break.',
    ram: 'Enter forward, forward + J and carry the ram through both contacts.',
    lowHigh: 'Take the Worker’s first strike with a low block and the second with a standing block.',
    punish: 'Hold the distance, let the far thrust whiff and land in the recovery window.',
    heelSwap: 'Slide with the throw, turn around and ram from the new side.',
  },
  hints: {
    combo: 'A NEW PRESS FOR EVERY STRIKE',
    mixed: 'HANDS, THEN BOTH LEGS · A NEW PRESS FOR EVERY STRIKE',
    ram: 'LAND BOTH CONTACTS',
    lowHigh: 'LOW CROUCHING · HIGH STANDING',
    punish: 'HOLD THE DISTANCE · STRIKE AFTER THE WHIFF',
    heelSwap: 'AFTER THE THROW THE COMMAND FOLLOWS THE NEW SIDE',
  },
  state: {
    loading: 'PREPARING THE ARENA',
    training: 'TRAINING',
    switching: 'NEW TASK AFTER THE EXCHANGE',
  },
  summary: 'DONE {{success}} · MISSES {{failure}}',
  pauseNote: 'Training is paused.',
  note: 'Continuous training without progression or rewards: a goal, its input, a short hint and the next exchange. Pause and a hidden tab stop the fight.',
  successNote: 'That worked. Keep going.',
  attemptStats: 'Hits: {{hits}} · HP removed: {{damage}} ({{percent}}%)',
  exit: {
    menu: 'TO MENU ↗',
    fight: 'TO THE FIGHT ↗',
  },
  demo: {
    show: 'EXAMPLE',
    showAria: 'Show an example',
    title: 'THE EXERCISE EXAMPLE',
    play: 'PLAY',
    pause: 'PAUSE',
    replay: 'FROM THE START',
    close: 'CLOSE',
    error: 'The example did not start. The text and the exit stay available.',
    note: 'The example runs in its own session and stops the fight: it never counts as the exchange and no sound is played.',
    verdict: {
      running: 'The example is running through the same checker.',
      success: 'The example passes the check.',
      failure: 'The example falls short — see the task steps.',
    },
  },
  diagnosis: {
    recognized: 'Recognized: {{move}}.',
    expected: 'Required: {{move}}.',
    guard: 'Guard needed: {{level}}.',
    levels: { crouch: 'crouching low', stand: 'standing' },
  },
  reason: { command: 'WRONG COMMAND', distance: 'DISTANCE', block: 'BLOCK', time: 'TIME' },
  codes: {
    'wrong-command': 'A different move came out.',
    'wrong-technique': 'A different move landed. The required combo needs its own strikes.',
    whiff: 'The move did not reach the opponent. Close the distance.',
    'opponent-blocked': 'The strike met a block. Hit an open target.',
    'blocked-thrust': 'You blocked the thrust. This exercise needs distance instead.',
    taken: 'The Worker’s strike reached you. Keep the distance.',
    'guard-missed': 'The block was the wrong level. Crouching stops the low strike, standing stops the high one.',
    'out-of-range': 'The Worker could not reach you. Stay in range and block.',
    'series-broken': 'The combo broke. Each follow-up only continues after a hit.',
    'early-window': 'Too early: the recovery window has not opened yet.',
    'late-window': 'Too late: the recovery window has closed.',
    wakeup: 'The opponent was still getting up after the throw. Wait, then strike.',
  },
};
