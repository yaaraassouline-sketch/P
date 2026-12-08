export type VowelId = 'ooh' | 'oh' | 'eeh' | 'ah' | 'eh';

export interface VowelSpec {
  id: VowelId;
  label: string;
  ipa: string;
  example: string;
  directionLabel: string;
  arrow: string;
  mode: 'linear' | 'spiral';
  dx: number;
  dy: number;
  f1Center: number;
  f2Center: number;
}

export const VOWEL_SPECS: VowelSpec[] = [
  {
    id: 'ooh',
    label: 'שורוק',
    ipa: '/u/',
    example: 'אוּ · U, ooh',
    directionLabel: 'Down',
    arrow: '↓',
    mode: 'linear',
    dx: 0,
    dy: 1,
    f1Center: 330,
    f2Center: 900,
  },
  {
    id: 'oh',
    label: 'חולם',
    ipa: '/o̞/',
    example: 'אוֹ · O, oh',
    directionLabel: 'Left',
    arrow: '←',
    mode: 'linear',
    dx: -1,
    dy: 0,
    f1Center: 480,
    f2Center: 960,
  },
  {
    id: 'eeh',
    label: 'חיריק',
    ipa: '/i/',
    example: 'אִי · I, eeh',
    directionLabel: 'Right',
    arrow: '→',
    mode: 'linear',
    dx: 1,
    dy: 0,
    f1Center: 300,
    f2Center: 2280,
  },
  {
    id: 'ah',
    label: 'קמץ, פתח',
    ipa: '/a/',
    example: 'אָ, אַ · A, ah',
    directionLabel: 'Up',
    arrow: '↑',
    mode: 'linear',
    dx: 0,
    dy: -1,
    f1Center: 740,
    f2Center: 1360,
  },
  {
    id: 'eh',
    label: 'צירה, סגול',
    ipa: '/e̞/',
    example: 'אֵ, אֶ · E, eh',
    directionLabel: 'Spiral in place',
    arrow: '↻',
    mode: 'spiral',
    dx: 0,
    dy: 0,
    f1Center: 510,
    f2Center: 1920,
  },
];

export const VOWEL_MAP: Record<VowelId, VowelSpec> = VOWEL_SPECS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<VowelId, VowelSpec>
);

export type ConsonantCategory = 'plosive' | 'fricative' | 'other';

export interface ConsonantEffectSpec {
  id: ConsonantCategory;
  label: string;
  effectLabel: string;
  widthPx: number;
  examples: string;
}

export const CONSONANT_EFFECT_SPECS: ConsonantEffectSpec[] = [
  {
    id: 'plosive',
    label: 'Plosives',
    effectLabel: 'Thicken to 15 px',
    widthPx: 15,
    examples: 'p, b, t, d, k, g',
  },
  {
    id: 'fricative',
    label: 'Fricatives',
    effectLabel: 'Thin to 1 px',
    widthPx: 1,
    examples: 's, z, f, v, sh, th',
  },
  {
    id: 'other',
    label: 'Other consonants',
    effectLabel: 'No effect (5 px)',
    widthPx: 5,
    examples: 'm, n, l, r, w, y, h, ch',
  },
];

export const BASE_LINE_WIDTH_PX = 5;
export const PLOSIVE_LINE_WIDTH_PX = 15;
export const FRICATIVE_LINE_WIDTH_PX = 1;
export const CONSONANT_PULSE_DISTANCE_PX = 65;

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
  db: number;
  volumeNorm: number;
  lightness: number;
  pitchHz: number;
  hue: number;
  vowel: VowelId;
  vowelDetected: boolean;
  consonantCategory: ConsonantCategory;
  currentWidthPx: number;
  travelDx: number;
  travelDy: number;
  isSpiraling: boolean;
  lineCount: number;
}
