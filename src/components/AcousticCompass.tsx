import { VOWEL_MAP, VowelId, findCardinalDirection } from '../audio/voiceMappings';

interface AcousticCompassProps {
  activeVowel: VowelId;
  travelDx: number;
  travelDy: number;
  isSpiraling: boolean;
  isSoundActive: boolean;
}

const COMPASS_LAYOUT: (VowelId | null)[] = [
  null,
  'ah',
  null,
  'oh',
  'eh',
  'eeh',
  null,
  'ooh',
  null,
];

export function AcousticCompass({
  activeVowel,
  travelDx,
  travelDy,
  isSpiraling,
  isSoundActive,
}: AcousticCompassProps) {
  const dirInfo = findCardinalDirection(travelDx, travelDy, isSpiraling);

  return (
    <div>
      <div className="flex items-baseline justify-between mb-3">
        <span className="text-xs font-medium text-zinc-500">Vowel → Line direction</span>
        <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
          {dirInfo.arrow} {dirInfo.label}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {COMPASS_LAYOUT.map((cell, idx) => {
          if (cell === null) {
            return <div key={`empty-${idx}`} className="rounded-lg bg-zinc-50/60" aria-hidden="true" />;
          }

          const spec = VOWEL_MAP[cell];
          const isMatchedDirection =
            spec.mode === 'spiral'
              ? isSpiraling
              : !isSpiraling &&
                Math.abs(travelDx - spec.dx) < 0.2 &&
                Math.abs(travelDy - spec.dy) < 0.2;
          const isActive = isMatchedDirection || (isSoundActive && activeVowel === spec.id && isSpiraling === (spec.mode === 'spiral'));

          return (
            <div
              key={spec.id}
              className={`flex flex-col justify-between rounded-lg border px-2 py-2 transition-colors duration-150 ${
                isActive
                  ? isSoundActive
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-400 bg-zinc-100 text-zinc-900'
                  : 'border-zinc-200/80 bg-white text-zinc-600'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  dir="rtl"
                  className="text-[11px] font-semibold leading-tight whitespace-nowrap"
                >
                  {spec.label}
                </span>
                <span className="font-mono text-xs shrink-0" aria-hidden="true">
                  {spec.arrow}
                </span>
              </div>
              <span
                className={`mt-1 text-[10px] leading-tight truncate ${
                  isActive && isSoundActive ? 'text-zinc-300' : 'text-zinc-400'
                }`}
              >
                {spec.directionLabel}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
