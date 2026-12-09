export type NoteDirectionId = 'A' | 'A#' | 'B' | 'C' | 'C#' | 'D' | 'D#' | 'E';

export type StrokePhase = 'idle' | 'listening_sound' | 'drawing';

export interface StrokeSample {
  hue: number;
  widthPx: number;
}

export interface CompletedNoteSegment {
  noteId: NoteDirectionId;
  dx: number;
  dy: number;
  durationSec: number;
  samples: StrokeSample[];
}

export interface NoteSpec {
  id: NoteDirectionId;
  semitonesFromA: number; // 0 = A, 1 = A#, ..., 7 = E
  baseA4RefHz: number; // 4th-octave reference frequency
  directionLabel: string;
  arrow: string;
  dx: number;
  dy: number;
}

const DIAG = Math.SQRT1_2;

export const NOTE_SPECS: NoteSpec[] = [
  {
    id: 'A',
    semitonesFromA: 0,
    baseA4RefHz: 440.0,
    directionLabel: 'Up',
    arrow: '↑',
    dx: 0,
    dy: -1,
  },
  {
    id: 'A#',
    semitonesFromA: 1,
    baseA4RefHz: 466.16,
    directionLabel: 'Up-Right',
    arrow: '↗',
    dx: DIAG,
    dy: -DIAG,
  },
  {
    id: 'B',
    semitonesFromA: 2,
    baseA4RefHz: 493.88,
    directionLabel: 'Right',
    arrow: '→',
    dx: 1,
    dy: 0,
  },
  {
    id: 'C',
    semitonesFromA: 3,
    baseA4RefHz: 261.63,
    directionLabel: 'Right-Down',
    arrow: '↘',
    dx: DIAG,
    dy: DIAG,
  },
  {
    id: 'C#',
    semitonesFromA: 4,
    baseA4RefHz: 277.18,
    directionLabel: 'Down',
    arrow: '↓',
    dx: 0,
    dy: 1,
  },
  {
    id: 'D',
    semitonesFromA: 5,
    baseA4RefHz: 293.66,
    directionLabel: 'Down-Left',
    arrow: '↙',
    dx: -DIAG,
    dy: DIAG,
  },
  {
    id: 'D#',
    semitonesFromA: 6,
    baseA4RefHz: 311.13,
    directionLabel: 'Left',
    arrow: '←',
    dx: -1,
    dy: 0,
  },
  {
    id: 'E',
    semitonesFromA: 7,
    baseA4RefHz: 329.63,
    directionLabel: 'Left-Up',
    arrow: '↖',
    dx: -DIAG,
    dy: -DIAG,
  },
];

export const NOTE_MAP: Record<NoteDirectionId, NoteSpec> = NOTE_SPECS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<NoteDirectionId, NoteSpec>
);

export const ACCURACY_THRESHOLD_PCT = 80;
// 100% at 0 cents off, 80% at +-20 cents off, 0% at +-100 cents (1 semitone) off
export const MAX_CENTS_FOR_SCALE = 100;
export const PASS_ZONE_CENTS = 20;

export interface NoteMatch {
  note: NoteSpec;
  targetHzInOctave: number;
  detectedOctave: number;
  /** Chromatic position relative to A wrapped into [-2.5, +9.5] for scale visualization */
  scaleSemitonesFromA: number;
  centsOff: number;
  absCents: number;
  accuracyPct: number;
  isAccurate: boolean;
}

/**
 * Matches any detected pitch (Hz) to the closest note in A..E ignoring octave number,
 * and computes musical accuracy percentage (80% = within +-20 cents).
 */
export function matchMusicalNote(hz: number): NoteMatch {
  const safeHz = Math.max(40, hz);
  const midiFloat = 69 + 12 * Math.log2(safeHz / 440);
  const semisAboveA = (((midiFloat - 9) % 12) + 12) % 12;

  let bestNote = NOTE_SPECS[0];
  let bestDiffSemi = 999;

  for (const candidate of NOTE_SPECS) {
    let diff = semisAboveA - candidate.semitonesFromA;
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    if (Math.abs(diff) < Math.abs(bestDiffSemi)) {
      bestNote = candidate;
      bestDiffSemi = diff;
    }
  }

  const centsOffFloat = bestDiffSemi * 100;
  const absCents = Math.abs(centsOffFloat);
  const rawAccuracy = Math.max(0, Math.min(100, 100 * (1 - absCents / MAX_CENTS_FOR_SCALE)));
  const accuracyPct = Math.round(rawAccuracy);

  const targetHzInOctave = safeHz * Math.pow(2, -centsOffFloat / 1200);
  const nearestMidi = Math.round(69 + 12 * Math.log2(targetHzInOctave / 440));
  const detectedOctave = Math.floor(nearestMidi / 12) - 1;

  const scaleSemitonesFromA = semisAboveA >= 9.5 ? semisAboveA - 12 : semisAboveA;

  return {
    note: bestNote,
    targetHzInOctave,
    detectedOctave,
    scaleSemitonesFromA,
    centsOff: Math.round(centsOffFloat),
    absCents,
    accuracyPct,
    isAccurate: accuracyPct >= ACCURACY_THRESHOLD_PCT,
  };
}

export interface SyllableHueStop {
  syllables: number;
  badge: string;
  colorName: string;
  hue: number;
  example: string;
}

export const SYLLABLE_HUE_PALETTE: SyllableHueStop[] = [
  { syllables: 1, badge: '1', colorName: 'Red', hue: 6, example: '"la"' },
  { syllables: 2, badge: '2', colorName: 'Amber', hue: 40, example: '"la-la"' },
  { syllables: 3, badge: '3', colorName: 'Emerald', hue: 138, example: '"la-la-la"' },
  { syllables: 4, badge: '4', colorName: 'Cyan', hue: 188, example: '4 pulses' },
  { syllables: 5, badge: '5', colorName: 'Cobalt', hue: 228, example: '5 pulses' },
  { syllables: 6, badge: '6', colorName: 'Violet', hue: 276, example: '6 pulses' },
  { syllables: 7, badge: '7+', colorName: 'Magenta', hue: 324, example: '7+ pulses' },
];

export function syllablesToHue(syllableCount: number): { hue: number; colorName: string } {
  const count = Math.max(1, Math.round(syllableCount));
  if (count <= 6) {
    const stop = SYLLABLE_HUE_PALETTE[count - 1];
    return { hue: stop.hue, colorName: stop.colorName };
  }
  const extraSteps = count - 7;
  const hue = (324 + extraSteps * 42) % 360;
  return { hue, colorName: count === 7 ? 'Magenta' : `${count} syl` };
}

export const MIN_LINE_WIDTH_PX = 2;
export const MAX_LINE_WIDTH_PX = 28;
export const DEFAULT_LINE_WIDTH_PX = 6;
export const STROKE_LIGHTNESS_PCT = 50;

/**
 * Maps normalized loudness (0..1) to line width: quiet = thin (2 px), loud = thick (28 px).
 */
export function volumeToWidthPx(volumeNorm: number): number {
  const clamped = Math.max(0, Math.min(1, volumeNorm));
  const curved = Math.pow(clamped, 0.9);
  return Number((MIN_LINE_WIDTH_PX + curved * (MAX_LINE_WIDTH_PX - MIN_LINE_WIDTH_PX)).toFixed(1));
}

/**
 * Returns the 8-way direction label & arrow for a travel vector (including after 90-degree bounces).
 */
export function findCardinalDirection(
  dx: number,
  dy: number
): { arrow: string; label: string } {
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const norm = ((angleDeg % 360) + 360) % 360;
  const octant = Math.round(norm / 45) % 8;

  switch (octant) {
    case 0:
      return { arrow: '→', label: 'Right' };
    case 1:
      return { arrow: '↘', label: 'Right-Down' };
    case 2:
      return { arrow: '↓', label: 'Down' };
    case 3:
      return { arrow: '↙', label: 'Down-Left' };
    case 4:
      return { arrow: '←', label: 'Left' };
    case 5:
      return { arrow: '↖', label: 'Left-Up' };
    case 6:
      return { arrow: '↑', label: 'Up' };
    case 7:
    default:
      return { arrow: '↗', label: 'Up-Right' };
  }
}

export interface VoiceTelemetry {
  isListening: boolean;
  isSoundActive: boolean;
  phase: StrokePhase;
  db: number;
  noiseFloorDb: number;
  volumeNorm: number;
  widthPx: number;
  pitchHz: number;
  noteId: NoteDirectionId;
  targetHz: number;
  detectedOctave: number;
  scaleSemitonesFromA: number;
  centsOff: number;
  accuracyPct: number;
  isPitchAccurate: boolean;
  liveNoteSequence: NoteDirectionId[];
  syllableCount: number;
  hue: number;
  syllableColorName: string;
  lastSoundDurationSec: number;
  lastAttemptAccepted: boolean | null;
  lastAttemptAccuracyPct: number;
  lastAttemptNotes: NoteDirectionId[];
  travelDx: number;
  travelDy: number;
  lineCount: number;
}
