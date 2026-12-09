import {
  ACCURACY_THRESHOLD_PCT,
  NOTE_MAP,
  NoteDirectionId,
  StrokePhase,
  findCardinalDirection,
} from '../audio/voiceMappings';

interface AcousticCompassProps {
  noteId: NoteDirectionId;
  accuracyPct: number;
  isPitchAccurate: boolean;
  phase: StrokePhase;
  lastSoundDurationSec: number;
  lastAttemptAccepted: boolean | null;
  travelDx: number;
  travelDy: number;
}

const COMPASS_LAYOUT: (NoteDirectionId | 'CENTER')[] = [
  'E',
  'A',
  'A#',
  'D#',
  'CENTER',
  'B',
  'D',
  'C#',
  'C',
];

export function AcousticCompass({
  noteId,
  accuracyPct,
  isPitchAccurate,
  phase,
  lastSoundDurationSec,
  lastAttemptAccepted,
  travelDx,
  travelDy,
}: AcousticCompassProps) {
  const dirInfo = findCardinalDirection(travelDx, travelDy);
  const isListeningSound = phase === 'listening_sound';
  const isDrawing = phase === 'drawing';

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <span className="text-xs font-medium text-zinc-500">Note A–E → Direction</span>
        <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
          {dirInfo.arrow} {dirInfo.label}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {COMPASS_LAYOUT.map((cell) => {
          if (cell === 'CENTER') {
            return (
              <div
                key="center-hub"
                className={`flex flex-col items-center justify-center rounded-lg border px-1.5 py-2 text-center ${
                  isDrawing
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : isListeningSound && isPitchAccurate
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : 'border-zinc-200/80 bg-zinc-50 text-zinc-500'
                }`}
              >
                <span className="font-mono text-[11px] font-semibold tabular-nums leading-tight">
                  {isDrawing
                    ? `${lastSoundDurationSec.toFixed(1)}s`
                    : isListeningSound
                      ? `${accuracyPct}%`
                      : lastAttemptAccepted === true && lastSoundDurationSec > 0
                        ? `${lastSoundDurationSec.toFixed(1)}s`
                        : `${ACCURACY_THRESHOLD_PCT}%+`}
                </span>
                <span
                  className={`mt-0.5 text-[9px] leading-tight ${
                    isDrawing
                      ? 'text-zinc-300'
                      : isListeningSound && isPitchAccurate
                        ? 'text-emerald-700'
                        : 'text-zinc-400'
                  }`}
                >
                  {isDrawing
                    ? 'Drawing'
                    : isListeningSound
                      ? isPitchAccurate
                        ? 'Locked'
                        : 'Tune'
                      : 'Any Oct'}
                </span>
              </div>
            );
          }

          const spec = NOTE_MAP[cell];
          const isActive = (isListeningSound || isDrawing) && noteId === spec.id;
          const isLockedHit = isActive && (isDrawing || isPitchAccurate);

          return (
            <div
              key={spec.id}
              className={`flex flex-col justify-between rounded-lg border px-2 py-1.5 transition-colors duration-100 ${
                isLockedHit
                  ? isDrawing
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-emerald-600 bg-emerald-50 text-emerald-950'
                  : isActive
                    ? 'border-amber-400 bg-amber-50/70 text-zinc-900'
                    : 'border-zinc-200/80 bg-white text-zinc-600'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] font-semibold leading-tight">
                  {spec.id}
                </span>
                <span className="font-mono text-xs shrink-0" aria-hidden="true">
                  {spec.arrow}
                </span>
              </div>
              <span
                className={`mt-0.5 text-[10px] leading-tight truncate ${
                  isLockedHit && isDrawing
                    ? 'text-zinc-300'
                    : isLockedHit
                      ? 'text-emerald-700'
                      : 'text-zinc-400'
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
