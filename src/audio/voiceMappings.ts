export type WordCategory =
  | 'animal'
  | 'furniture'
  | 'compliment'
  | 'insult'
  | 'pronoun'
  | 'none';

export type ActiveDirectionCategory = Exclude<WordCategory, 'none'>;

export type SpeechPhase = 'idle' | 'speaking' | 'analyzing' | 'drawing';

export interface ColorSample {
  hue: number;
  lightness: number;
}

export interface WordDirectionSpec {
  id: ActiveDirectionCategory;
  label: string;
  shortLabel: string;
  examples: string;
  directionLabel: string;
  arrow: string;
  mode: 'linear' | 'spiral';
  dx: number;
  dy: number;
}

export const WORD_DIRECTION_SPECS: WordDirectionSpec[] = [
  {
    id: 'animal',
    label: 'Animal names',
    shortLabel: 'Animals',
    examples: 'כלב, חתול, אריה, ציפור',
    directionLabel: 'Up',
    arrow: '↑',
    mode: 'linear',
    dx: 0,
    dy: -1,
  },
  {
    id: 'furniture',
    label: 'Furniture & appliances',
    shortLabel: 'Furniture',
    examples: 'כיסא, שולחן, ספה, מקרר',
    directionLabel: 'Down',
    arrow: '↓',
    mode: 'linear',
    dx: 0,
    dy: 1,
  },
  {
    id: 'compliment',
    label: 'Compliments',
    shortLabel: 'Compliments',
    examples: 'חכם, יפה, מדהים, כל הכבוד',
    directionLabel: 'Left',
    arrow: '←',
    mode: 'linear',
    dx: -1,
    dy: 0,
  },
  {
    id: 'insult',
    label: 'Insults',
    shortLabel: 'Insults',
    examples: 'טיפש, אידיוט, מכוער, דביל',
    directionLabel: 'Right',
    arrow: '→',
    mode: 'linear',
    dx: 1,
    dy: 0,
  },
  {
    id: 'pronoun',
    label: 'Pronouns',
    shortLabel: 'Pronouns',
    examples: 'אני, אתה, הוא, היא, אנחנו',
    directionLabel: 'Spiral in place',
    arrow: '↻',
    mode: 'spiral',
    dx: 0,
    dy: 0,
  },
];

export const WORD_DIRECTION_MAP: Record<ActiveDirectionCategory, WordDirectionSpec> =
  WORD_DIRECTION_SPECS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<ActiveDirectionCategory, WordDirectionSpec>
  );

export const BASE_LINE_WIDTH_PX = 5;

export const PITCH_MIN_HZ = 140;
export const PITCH_MAX_HZ = 230;
export const MAX_PURPLE_HUE = 280;

/**
 * Maps vocal pitch (140 Hz to 230 Hz) linearly across the spectrum from Red (0 deg) to Purple (280 deg).
 */
export function pitchToHue(hz: number): number {
  const clamped = Math.max(PITCH_MIN_HZ, Math.min(PITCH_MAX_HZ, hz));
  const ratio = (clamped - PITCH_MIN_HZ) / (PITCH_MAX_HZ - PITCH_MIN_HZ);
  return Math.round(ratio * MAX_PURPLE_HUE);
}

/**
 * Maps normalized loudness (0..1) to HSL lightness: quiet = dark (14%), loud = light (82%).
 */
export function volumeToLightness(volumeNorm: number): number {
  const clamped = Math.max(0, Math.min(1, volumeNorm));
  const curved = Math.pow(clamped, 0.85);
  return Math.round(14 + curved * 68);
}

/**
 * Returns the cardinal direction label & arrow for a travel vector (including after 90-degree bounces).
 */
export function findCardinalDirection(
  dx: number,
  dy: number,
  isSpiraling: boolean
): { arrow: string; label: string } {
  if (isSpiraling) {
    return { arrow: '↻', label: 'Spiral in place' };
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { arrow: '→', label: 'Right' } : { arrow: '←', label: 'Left' };
  }
  return dy >= 0 ? { arrow: '↓', label: 'Down' } : { arrow: '↑', label: 'Up' };
}

export interface VoiceTelemetry {
  isListening: boolean;
  isSoundActive: boolean;
  phase: SpeechPhase;
  db: number;
  noiseFloorDb: number;
  volumeNorm: number;
  lightness: number;
  pitchHz: number;
  hue: number;
  activeWord: string;
  activeWordCategory: WordCategory;
  lastSpeechDurationSec: number;
  travelDx: number;
  travelDy: number;
  isSpiraling: boolean;
  lineCount: number;
}
