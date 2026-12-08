import {
  ActiveDirectionCategory,
  SpeechPhase,
  WORD_DIRECTION_MAP,
  WordCategory,
  findCardinalDirection,
} from '../audio/voiceMappings';

interface AcousticCompassProps {
  activeWord: string;
  activeWordCategory: WordCategory;
  phase: SpeechPhase;
  lastSpeechDurationSec: number;
  travelDx: number;
  travelDy: number;
  isSpiraling: boolean;
}

const COMPASS_LAYOUT: (ActiveDirectionCategory | null)[] = [
  null,
  'animal',
  null,
  'compliment',
  'pronoun',
  'insult',
  null,
  'furniture',
  null,
];

export function AcousticCompass({
  activeWord,
  activeWordCategory,
  phase,
  lastSpeechDurationSec,
  travelDx,
  travelDy,
  isSpiraling,
}: AcousticCompassProps) {
  const dirInfo = findCardinalDirection(travelDx, travelDy, isSpiraling);
  const isDrawing = phase === 'drawing';

  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs font-medium text-zinc-500">Hebrew words → Line direction</span>
        <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
          {dirInfo.arrow} {dirInfo.label}
        </span>
      </div>

      <div className="mb-3 text-xs text-zinc-500 truncate">
        {phase === 'speaking' ? (
          <span className="text-zinc-800 font-medium">Listening to word… finish speaking to draw</span>
        ) : phase === 'analyzing' ? (
          <span className="text-zinc-800 font-medium">Recognizing Hebrew word…</span>
        ) : activeWord ? (
          <>
            Heard:{' '}
            <span dir="auto" className="font-medium text-zinc-900">
              {activeWord}
            </span>
            {' · '}
            <span>
              {activeWordCategory !== 'none'
                ? WORD_DIRECTION_MAP[activeWordCategory].shortLabel
                : 'No category (keeping direction)'}
            </span>
            {lastSpeechDurationSec > 0 && (
              <span className="font-mono tabular-nums text-zinc-400">
                {' '}
                · {lastSpeechDurationSec.toFixed(2)}s
              </span>
            )}
          </>
        ) : (
          <span>Speak a Hebrew animal, furniture, compliment, insult, or pronoun</span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {COMPASS_LAYOUT.map((cell, idx) => {
          if (cell === null) {
            return <div key={`empty-${idx}`} className="rounded-lg bg-zinc-50/60" aria-hidden="true" />;
          }

          const spec = WORD_DIRECTION_MAP[cell];
          const isCategoryActive = activeWordCategory === spec.id;

          return (
            <div
              key={spec.id}
              className={`flex flex-col justify-between rounded-lg border px-2 py-2 transition-colors duration-150 ${
                isCategoryActive
                  ? isDrawing
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-400 bg-zinc-100 text-zinc-900'
                  : 'border-zinc-200/80 bg-white text-zinc-600'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold leading-tight truncate">
                  {spec.shortLabel}
                </span>
                <span className="font-mono text-xs shrink-0" aria-hidden="true">
                  {spec.arrow}
                </span>
              </div>
              <span
                className={`mt-1 text-[10px] leading-tight truncate ${
                  isCategoryActive && isDrawing ? 'text-zinc-300' : 'text-zinc-400'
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
