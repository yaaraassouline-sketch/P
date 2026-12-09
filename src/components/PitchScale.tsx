import {
  ACCURACY_THRESHOLD_PCT,
  NOTE_MAP,
  NOTE_SPECS,
  NoteDirectionId,
  PASS_ZONE_CENTS,
  StrokePhase,
} from '../audio/voiceMappings';

interface PitchScaleProps {
  isListening: boolean;
  isSoundActive: boolean;
  phase: StrokePhase;
  pitchHz: number;
  noteId: NoteDirectionId;
  targetHz: number;
  detectedOctave: number;
  scaleSemitonesFromA: number;
  centsOff: number;
  accuracyPct: number;
  isPitchAccurate: boolean;
  liveNoteSequence: NoteDirectionId[];
  lastAttemptAccepted: boolean | null;
  lastAttemptAccuracyPct: number;
  lastAttemptNotes: NoteDirectionId[];
}

const SCALE_MIN_SEMI = -1.5;
const SCALE_MAX_SEMI = 8.5;

function semisToPercent(semisFromA: number): number {
  const clamped = Math.max(SCALE_MIN_SEMI, Math.min(SCALE_MAX_SEMI, semisFromA));
  return ((clamped - SCALE_MIN_SEMI) / (SCALE_MAX_SEMI - SCALE_MIN_SEMI)) * 100;
}

function formatNotePath(notes: NoteDirectionId[]): string {
  if (notes.length === 0) return '—';
  return notes.map((id) => `${id}${NOTE_MAP[id].arrow}`).join(' ');
}

export function PitchScale({
  isListening,
  isSoundActive,
  phase,
  pitchHz,
  noteId,
  targetHz,
  detectedOctave,
  scaleSemitonesFromA,
  centsOff,
  accuracyPct,
  isPitchAccurate,
  liveNoteSequence,
  lastAttemptAccepted,
  lastAttemptAccuracyPct,
  lastAttemptNotes,
}: PitchScaleProps) {
  const activeSpec = NOTE_MAP[noteId];
  const scaleMarkerPct = semisToPercent(scaleSemitonesFromA);
  const isOutsideAE = scaleSemitonesFromA < -0.5 || scaleSemitonesFromA > 7.5;

  const clampedCents = Math.max(-50, Math.min(50, centsOff));
  const tunerNeedlePct = ((clampedCents + 50) / 100) * 100;

  const hasLivePitch = isListening && isSoundActive;
  const accuracyToneClass = !hasLivePitch
    ? 'text-zinc-500'
    : isPitchAccurate
      ? 'text-emerald-700'
      : accuracyPct >= 65
        ? 'text-amber-700'
        : 'text-zinc-700';

  const statusLabel = !isListening
    ? 'Start microphone to tune onto A–E (any octave)'
    : hasLivePitch
      ? liveNoteSequence.length > 1
        ? `Path: ${formatNotePath(liveNoteSequence)}`
        : isPitchAccurate
          ? `✓ ${accuracyPct}% accurate · ${noteId}${detectedOctave} locked`
          : isOutsideAE
            ? `✖ Outside A–E range (${accuracyPct}%) — aim for A–E`
            : centsOff < 0
              ? `▲ ${accuracyPct}% accurate · Flat (${centsOff}¢) — tune higher`
              : `▲ ${accuracyPct}% accurate · Sharp (+${centsOff}¢) — tune lower`
      : phase === 'drawing'
        ? `Painting path: ${formatNotePath(lastAttemptNotes)}`
        : lastAttemptAccepted === false
          ? `✖ Skipped ${lastAttemptNotes[0] ?? 'note'} (${lastAttemptAccuracyPct}% peak — needs ${ACCURACY_THRESHOLD_PCT}%+)`
          : lastAttemptAccepted === true
            ? `✓ Painted ${formatNotePath(lastAttemptNotes)} (${lastAttemptAccuracyPct}% peak)`
            : `Sing A–E or a sequence at ${ACCURACY_THRESHOLD_PCT}%+ accuracy`;

  return (
    <div className="space-y-3">
      {/* Header Row */}
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-zinc-500">Pitch scale (A–E, any octave)</span>
        <span className={`font-mono text-xs font-semibold tabular-nums ${accuracyToneClass}`}>
          {hasLivePitch
            ? `${noteId}${detectedOctave} ${activeSpec.arrow} · ${accuracyPct}%`
            : `${Math.round(pitchHz)} Hz`}
        </span>
      </div>

      {/* 1. Chromatic A..E Scale Ruler (octave-agnostic) */}
      <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 px-2 pt-2.5 pb-2">
        <div className="relative h-7">
          <div
            className="absolute left-0 top-1 bottom-1 bg-zinc-200/50 rounded-l-xs"
            style={{ width: '10%' }}
            aria-hidden="true"
          />
          <div
            className="absolute right-0 top-1 bottom-1 bg-zinc-200/50 rounded-r-xs"
            style={{ width: '10%' }}
            aria-hidden="true"
          />

          <div className="absolute left-0 right-0 top-3.5 h-px bg-zinc-300" />

          {NOTE_SPECS.map((spec) => {
            const leftPct = semisToPercent(spec.semitonesFromA);
            const isTarget = hasLivePitch && spec.id === noteId && !isOutsideAE;
            return (
              <div
                key={spec.id}
                className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
                style={{ left: `${leftPct}%` }}
                title={`${spec.id} (any octave) → ${spec.directionLabel}`}
              >
                <span
                  className={`font-mono text-[10px] leading-none tabular-nums transition-colors ${
                    isTarget
                      ? isPitchAccurate
                        ? 'font-bold text-emerald-700'
                        : 'font-bold text-zinc-950'
                      : 'text-zinc-500'
                  }`}
                >
                  {spec.id}
                </span>
                <span
                  className={`mt-1 block h-2.5 w-0.5 rounded-full transition-colors ${
                    isTarget
                      ? isPitchAccurate
                        ? 'bg-emerald-600'
                        : 'bg-zinc-900'
                      : 'bg-zinc-400'
                  }`}
                />
              </div>
            );
          })}

          {hasLivePitch && (
            <div
              className={`absolute top-2.5 -translate-x-1/2 h-4 w-1.5 rounded-xs ring-2 ring-white transition-all duration-75 ${
                isPitchAccurate ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
              style={{ left: `${scaleMarkerPct}%` }}
              aria-hidden="true"
            />
          )}
        </div>

        <div className="relative h-4 mt-0.5">
          {NOTE_SPECS.map((spec) => {
            const leftPct = semisToPercent(spec.semitonesFromA);
            const isTarget = hasLivePitch && spec.id === noteId && !isOutsideAE;
            return (
              <span
                key={`arr-${spec.id}`}
                className={`absolute top-0 -translate-x-1/2 font-mono text-[10px] leading-none ${
                  isTarget ? 'font-semibold text-zinc-900' : 'text-zinc-400'
                }`}
                style={{ left: `${leftPct}%` }}
              >
                {spec.arrow}
              </span>
            );
          })}
        </div>
      </div>

      {/* 2. Precision Target Accuracy Gauge (-50c to +50c, highlighting pass zone) */}
      <div>
        <div className="flex items-baseline justify-between mb-1.5 text-[11px] font-mono tabular-nums">
          <span className="text-zinc-500">
            Nearest:{' '}
            <span className="font-semibold text-zinc-900">
              {noteId}
              {detectedOctave}
            </span>{' '}
            ({targetHz.toFixed(1)} Hz)
          </span>
          <span className="text-zinc-500">
            {hasLivePitch ? `${pitchHz.toFixed(1)} Hz` : `Gate ≥ ${ACCURACY_THRESHOLD_PCT}%`}
          </span>
        </div>

        <div className="relative h-4 w-full rounded-md border border-zinc-200 bg-zinc-100 overflow-hidden">
          <div
            className="absolute inset-y-0 bg-emerald-100 border-x border-emerald-400/80"
            style={{
              left: `${50 - PASS_ZONE_CENTS}%`,
              width: `${PASS_ZONE_CENTS * 2}%`,
            }}
            aria-hidden="true"
          />
          <div
            className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-emerald-600/70"
            aria-hidden="true"
          />

          {hasLivePitch && (
            <div
              className={`absolute top-0.5 bottom-0.5 -translate-x-1/2 w-1.5 rounded-xs ring-1 ring-white transition-all duration-75 ${
                isPitchAccurate ? 'bg-emerald-700' : 'bg-zinc-950'
              }`}
              style={{ left: `${tunerNeedlePct}%` }}
            />
          )}
        </div>

        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-zinc-400 tabular-nums">
          <span>-50¢ Flat</span>
          <span className="text-emerald-700 font-medium">
            {ACCURACY_THRESHOLD_PCT}%+ Paint Zone
          </span>
          <span>+50¢ Sharp</span>
        </div>

        <p
          className={`mt-1.5 text-xs font-medium truncate ${
            hasLivePitch
              ? isPitchAccurate || liveNoteSequence.length > 0
                ? 'text-emerald-700'
                : 'text-amber-700'
              : lastAttemptAccepted === false
                ? 'text-amber-700'
                : 'text-zinc-500'
          }`}
          title={statusLabel}
        >
          {statusLabel}
        </p>
      </div>
    </div>
  );
}
