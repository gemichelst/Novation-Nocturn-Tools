import type { KnobAttributeMeta, PatternPreset, SampleTrack } from '../types/sequencer';

export const KNOB_ATTRIBUTES: KnobAttributeMeta[] = [
  {
    key: 'volume',
    label: 'Volume',
    shortLabel: 'VOL',
    unit: '%',
    description: 'Sample output level before master bus.',
    formatValue: (v) => `${Math.round((v / 127) * 100)}%`,
  },
  {
    key: 'attack',
    label: 'ADSR Attack',
    shortLabel: 'ATK',
    unit: 'ms',
    description: 'Envelope rise time from trigger to peak.',
    formatValue: (v) => `${Math.round(1 + Math.pow(v / 127, 2) * 499)}ms`,
  },
  {
    key: 'decay',
    label: 'ADSR Decay',
    shortLabel: 'DEC',
    unit: 'ms',
    description: 'Time from peak down to sustain level.',
    formatValue: (v) => `${Math.round(15 + Math.pow(v / 127, 2) * 1485)}ms`,
  },
  {
    key: 'sustain',
    label: 'ADSR Sustain',
    shortLabel: 'SUS',
    unit: '%',
    description: 'Held envelope level after decay.',
    formatValue: (v) => `${Math.round((v / 127) * 100)}%`,
  },
  {
    key: 'release',
    label: 'ADSR Release',
    shortLabel: 'REL',
    unit: 'ms',
    description: 'Tail fade-out after envelope hold.',
    formatValue: (v) => `${Math.round(15 + Math.pow(v / 127, 2) * 1985)}ms`,
  },
  {
    key: 'filter',
    label: 'Filter Cutoff',
    shortLabel: 'FLT',
    unit: 'Hz',
    description: 'Low-pass filter cutoff frequency.',
    formatValue: (v) => {
      const hz = 80 * Math.pow(18000 / 80, v / 127);
      return hz >= 1000 ? `${(hz / 1000).toFixed(1)}kHz` : `${Math.round(hz)}Hz`;
    },
  },
  {
    key: 'reverb',
    label: 'FX Reverb',
    shortLabel: 'REV',
    unit: '%',
    description: 'Send amount to stereo studio reverb.',
    formatValue: (v) => `${Math.round((v / 127) * 100)}%`,
  },
  {
    key: 'delay',
    label: 'FX Delay',
    shortLabel: 'DLY',
    unit: '%',
    description: 'Send amount to tempo-synced delay.',
    formatValue: (v) => `${Math.round((v / 127) * 100)}%`,
  },
];

// Hardware autocrap MIDI map constants (from nocturn-midi.json, Channel 13)
export const NOCTURN_MIDI = {
  channel: 13,
  knobInBase: 64, // CC 64..71
  knobOutBase: 64, // CC 64..71 (LED rings)
  knobTouchBase: 95, // CC 95..102 (nocturn-midi.json)
  knobTouchOscBase: 96, // CC 96..103 (nocturn-osc.json fallback)
  buttonInBase: 112, // CC 112..127
  buttonOutBase: 112, // CC 112..127 (Button LEDs)
  speedDialIn: 74,
  speedDialOut: 80, // LED ring
  speedDialButtonIn: 81,
  speedDialTouchIn: 82,
  xfaderCoarseIn: 72,
  xfaderFineIn: 73,
  xfaderTouchIn: 83,
} as const;

const strToPattern = (str: string): boolean[] =>
  str
    .replace(/\s+/g, '')
    .split('')
    .slice(0, 16)
    .map((ch) => ch === 'x' || ch === 'X' || ch === '1');

export const PATTERN_PRESETS: PatternPreset[] = [
  {
    id: 'house',
    name: 'House 4/4',
    bpm: 124,
    swing: 12,
    patterns: [
      strToPattern('x... x... x... x...'), // Kick
      strToPattern('.... x... .... x...'), // Snare
      strToPattern('..x. ..x. ..x. ..x.'), // Closed Hat
      strToPattern('.... ..x. .... ..x.'), // Open Hat
      strToPattern('.... x... .... x..x'), // Clap
      strToPattern('...x ..x. .... .x..'), // Low Tom
      strToPattern('..x. .... .x.. ....'), // Rim
      strToPattern('x... ...x ..x. ....'), // FM Perc
    ],
  },
  {
    id: 'boombap',
    name: 'Boom-Bap',
    bpm: 92,
    swing: 32,
    patterns: [
      strToPattern('x... ..x. ..x. ....'),
      strToPattern('.... x... .... x...'),
      strToPattern('x.x. x.x. x.x. x.xx'),
      strToPattern('.... .... ..x. ....'),
      strToPattern('.... x... .... x...'),
      strToPattern('.... .... ...x ..x.'),
      strToPattern('..x. .... .x.. ....'),
      strToPattern('x... .... .... ....'),
    ],
  },
  {
    id: 'electro',
    name: 'Electro 808',
    bpm: 128,
    swing: 8,
    patterns: [
      strToPattern('x..x ..x. .... x...'),
      strToPattern('.... x... .... x...'),
      strToPattern('xxxx xxxx xxxx xxxx'),
      strToPattern('..x. .... ..x. ...x'),
      strToPattern('.... x... ..x. x..x'),
      strToPattern('.x.. .... .x.. ....'),
      strToPattern('x... .x.. ..x. ....'),
      strToPattern('..x. ...x .x.. .x..'),
    ],
  },
  {
    id: 'techno',
    name: 'Minimal Techno',
    bpm: 132,
    swing: 5,
    patterns: [
      strToPattern('x... x... x... x...'),
      strToPattern('.... .... .... ....'),
      strToPattern('..x. ..x. ..x. ..x.'),
      strToPattern('..x. ..x. ..x. .xx.'),
      strToPattern('.... x... .... x...'),
      strToPattern('...x .... ..x. ....'),
      strToPattern('x..x ..x. .x.. ...x'),
      strToPattern('.x.. ...x .x.. ..x.'),
    ],
  },
  {
    id: 'empty',
    name: 'Empty Pattern',
    bpm: 120,
    swing: 0,
    patterns: Array.from({ length: 8 }, () => Array(16).fill(false)),
  },
];

export const DEFAULT_STEP_VELOCITY = 96;

export const DEFAULT_LED_CHASE_SETTINGS = {
  mode: 'pulseOn' as const,
  gatePercent: 60,
  autoSelectOnKnobTurn: true,
  syncOnEveryEvent: true,
  // In Rust autocrap configs "channel": 13 is 0-indexed (0xB0 | 13 = 0xBD = MIDI Ch 14).
  // Auto-detect will lock onto whatever channel the hardware actually sends.
  midiOutChannel: 14,
  autoDetectChannel: true,
  ledOnValue: 127,
  paceMs: 2,
};

function makeVelocities(steps: boolean[]): number[] {
  return steps.map((on, i) => {
    if (!on) return DEFAULT_STEP_VELOCITY;
    return i % 4 === 0 ? 114 : 94;
  });
}

export function createInitialTracks(): SampleTrack[] {
  const house = PATTERN_PRESETS[0].patterns;

  return [
    {
      index: 0,
      name: 'Kick',
      voiceKind: 'kick',
      customSampleName: null,
      muted: false,
      steps: [...house[0]],
      velocities: makeVelocities(house[0]),
      accentHex: '#f59e0b',
      params: { volume: 112, attack: 0, decay: 44, sustain: 0, release: 28, filter: 118, reverb: 6, delay: 0 },
    },
    {
      index: 1,
      name: 'Snare',
      voiceKind: 'snare',
      customSampleName: null,
      muted: false,
      steps: [...house[1]],
      velocities: makeVelocities(house[1]),
      accentHex: '#fb923c',
      params: { volume: 96, attack: 0, decay: 38, sustain: 0, release: 24, filter: 108, reverb: 24, delay: 8 },
    },
    {
      index: 2,
      name: 'Closed Hat',
      voiceKind: 'closedHat',
      customSampleName: null,
      muted: false,
      steps: [...house[2]],
      velocities: makeVelocities(house[2]),
      accentHex: '#facc15',
      params: { volume: 82, attack: 0, decay: 18, sustain: 0, release: 12, filter: 122, reverb: 14, delay: 18 },
    },
    {
      index: 3,
      name: 'Open Hat',
      voiceKind: 'openHat',
      customSampleName: null,
      muted: false,
      steps: [...house[3]],
      velocities: makeVelocities(house[3]),
      accentHex: '#eab308',
      params: { volume: 78, attack: 0, decay: 58, sustain: 10, release: 42, filter: 120, reverb: 22, delay: 24 },
    },
    {
      index: 4,
      name: 'Clap',
      voiceKind: 'clap',
      customSampleName: null,
      muted: false,
      steps: [...house[4]],
      velocities: makeVelocities(house[4]),
      accentHex: '#f97316',
      params: { volume: 90, attack: 2, decay: 40, sustain: 0, release: 30, filter: 104, reverb: 34, delay: 14 },
    },
    {
      index: 5,
      name: 'Low Tom',
      voiceKind: 'lowTom',
      customSampleName: null,
      muted: false,
      steps: [...house[5]],
      velocities: makeVelocities(house[5]),
      accentHex: '#fb7185',
      params: { volume: 88, attack: 0, decay: 52, sustain: 0, release: 36, filter: 86, reverb: 20, delay: 12 },
    },
    {
      index: 6,
      name: 'Rimshot',
      voiceKind: 'rim',
      customSampleName: null,
      muted: false,
      steps: [...house[6]],
      velocities: makeVelocities(house[6]),
      accentHex: '#38bdf8',
      params: { volume: 84, attack: 0, decay: 22, sustain: 0, release: 14, filter: 112, reverb: 28, delay: 32 },
    },
    {
      index: 7,
      name: 'FM Perc',
      voiceKind: 'fmPerc',
      customSampleName: null,
      muted: false,
      steps: [...house[7]],
      velocities: makeVelocities(house[7]),
      accentHex: '#34d399',
      params: { volume: 76, attack: 0, decay: 34, sustain: 6, release: 26, filter: 100, reverb: 36, delay: 42 },
    },
  ];
}
