import {
  MAX_LINE_WIDTH_PX,
  MIN_LINE_WIDTH_PX,
  STROKE_LIGHTNESS_PCT,
  SYLLABLE_HUE_PALETTE,
  VoiceTelemetry,
} from '../audio/voiceMappings';
import { AcousticCompass } from './AcousticCompass';
import { PitchScale } from './PitchScale';

interface AcousticInspectorProps {
  telemetry: VoiceTelemetry;
  gateDb: number;
  onGateDbChange: (db: number) => void;
  speedPxPerSec: number;
  onSpeedChange: (speed: number) => void;
}

export function AcousticInspector({
  telemetry,
  gateDb,
  onGateDbChange,
  speedPxPerSec,
  onSpeedChange,
}: AcousticInspectorProps) {
  const currentColor = `hsl(${telemetry.hue}, 86%, ${STROKE_LIGHTNESS_PCT}%)`;

  const statusText = !telemetry.isListening
    ? 'Microphone off'
    : telemetry.phase === 'listening_sound'
      ? telemetry.liveNoteSequence.length > 1
        ? `Sequence (${telemetry.liveNoteSequence.length} notes)`
        : telemetry.isPitchAccurate
          ? `Locked ${telemetry.noteId}${telemetry.detectedOctave} (${telemetry.accuracyPct}%)`
          : `Tuning ${telemetry.noteId}${telemetry.detectedOctave} (${telemetry.accuracyPct}%)`
      : telemetry.phase === 'drawing'
        ? `Drawing line ${telemetry.lineCount}`
        : 'Ready for next note';

  const lastLengthPx = Math.round(telemetry.lastSoundDurationSec * speedPxPerSec);
  const activeSyllableIdx = Math.min(7, Math.max(1, telemetry.syllableCount || 1));

  return (
    <aside className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-col gap-5">
      {/* Live State & Current Brush Swatch */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-zinc-100">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {telemetry.isListening && telemetry.phase !== 'idle' && (
              <span
                className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                  telemetry.phase === 'drawing'
                    ? 'bg-emerald-600'
                    : telemetry.isPitchAccurate
                      ? 'bg-emerald-600'
                      : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
            )}
            <h2 className="text-base font-semibold text-zinc-900 truncate">{statusText}</h2>
          </div>
          <p className="mt-1 text-xs text-zinc-500 font-mono tabular-nums">
            {telemetry.lineCount} {telemetry.lineCount === 1 ? 'line' : 'lines'} ·{' '}
            {telemetry.widthPx.toFixed(0)} px
            {telemetry.lastSoundDurationSec > 0
              ? ` · ${telemetry.lastSoundDurationSec.toFixed(2)}s (${lastLengthPx} px)`
              : ''}
          </p>
        </div>

        <div
          className="h-11 w-11 rounded-lg border border-zinc-200 flex items-center justify-center shrink-0 bg-zinc-50"
          title={`Brush preview: ${telemetry.widthPx.toFixed(1)} px · ${telemetry.syllableColorName}`}
        >
          <span
            className="block rounded-full transition-all duration-75"
            style={{
              backgroundColor: currentColor,
              width: `${Math.max(3, Math.min(30, Math.round(telemetry.widthPx)))}px`,
              height: `${Math.max(3, Math.min(30, Math.round(telemetry.widthPx)))}px`,
            }}
          />
        </div>
      </div>

      {/* Live Musical Pitch Scale & 95% Accuracy Gate */}
      <PitchScale
        isListening={telemetry.isListening}
        isSoundActive={telemetry.isSoundActive}
        phase={telemetry.phase}
        pitchHz={telemetry.pitchHz}
        noteId={telemetry.noteId}
        targetHz={telemetry.targetHz}
        detectedOctave={telemetry.detectedOctave}
        scaleSemitonesFromA={telemetry.scaleSemitonesFromA}
        centsOff={telemetry.centsOff}
        accuracyPct={telemetry.accuracyPct}
        isPitchAccurate={telemetry.isPitchAccurate}
        liveNoteSequence={telemetry.liveNoteSequence}
        lastAttemptAccepted={telemetry.lastAttemptAccepted}
        lastAttemptAccuracyPct={telemetry.lastAttemptAccuracyPct}
        lastAttemptNotes={telemetry.lastAttemptNotes}
      />

      {/* 8-Way Note Compass */}
      <div className="pt-4 border-t border-zinc-100">
        <AcousticCompass
          noteId={telemetry.noteId}
          accuracyPct={telemetry.accuracyPct}
          isPitchAccurate={telemetry.isPitchAccurate}
          phase={telemetry.phase}
          lastSoundDurationSec={telemetry.lastSoundDurationSec}
          lastAttemptAccepted={telemetry.lastAttemptAccepted}
          travelDx={telemetry.travelDx}
          travelDy={telemetry.travelDy}
        />
      </div>

      {/* Syllables -> Hue */}
      <div className="pt-4 border-t border-zinc-100">
        <div className="flex items-baseline justify-between mb-2">
          <span className="text-xs font-medium text-zinc-500">Syllables → Hue</span>
          <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
            {telemetry.syllableCount > 0 ? `${telemetry.syllableCount} syl · ` : ''}
            {telemetry.syllableColorName} · {telemetry.hue}°
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {SYLLABLE_HUE_PALETTE.map((stop) => {
            const isSelected =
              (telemetry.isSoundActive || telemetry.phase === 'drawing' || telemetry.lineCount > 0) &&
              activeSyllableIdx === stop.syllables;
            return (
              <div
                key={stop.syllables}
                className={`rounded-md border px-1 py-1.5 text-center transition-all ${
                  isSelected
                    ? 'border-zinc-950 bg-zinc-50 ring-1 ring-zinc-950'
                    : 'border-zinc-200/80 bg-white'
                }`}
                title={`${stop.badge} syllable(s): ${stop.colorName} (${stop.hue}°)`}
              >
                <span
                  className="mx-auto block h-2.5 w-full rounded-xs"
                  style={{ backgroundColor: `hsl(${stop.hue}, 86%, ${STROKE_LIGHTNESS_PCT}%)` }}
                />
                <span className="mt-1 block font-mono text-[10px] font-medium text-zinc-700 tabular-nums">
                  {stop.badge}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Volume -> Line Width */}
      <div className="pt-4 border-t border-zinc-100">
        <div className="flex items-baseline justify-between mb-2">
          <span className="text-xs font-medium text-zinc-500">Volume → Line width</span>
          <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
            {Math.round(telemetry.db)} dB · {telemetry.widthPx.toFixed(1)} px
          </span>
        </div>
        <div className="relative h-5 w-full flex items-center">
          <svg viewBox="0 0 240 20" className="w-full h-5 overflow-visible" aria-hidden="true">
            <polygon
              points="0,9.2 240,1 240,19 0,10.8"
              fill={currentColor}
              fillOpacity="0.85"
            />
          </svg>
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-5 w-1.5 rounded-sm bg-zinc-950 ring-2 ring-white transition-all duration-75"
            style={{ left: `${Math.round(telemetry.volumeNorm * 100)}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between font-mono text-[11px] text-zinc-400 tabular-nums">
          <span>Quiet ({MIN_LINE_WIDTH_PX} px)</span>
          <span>Loud ({MAX_LINE_WIDTH_PX} px)</span>
        </div>
      </div>

      {/* Calibration Sliders */}
      <div className="pt-4 border-t border-zinc-100 space-y-3.5">
        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <label htmlFor="gate-slider" className="text-xs font-medium text-zinc-600">
              Vocal gate threshold
            </label>
            <span className="font-mono text-xs text-zinc-900 tabular-nums">
              {gateDb} dB
              {telemetry.isListening ? ` · floor ${Math.round(telemetry.noiseFloorDb)} dB` : ''}
            </span>
          </div>
          <input
            id="gate-slider"
            type="range"
            min={-60}
            max={-22}
            step={1}
            value={gateDb}
            onChange={(e) => onGateDbChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <label htmlFor="speed-slider" className="text-xs font-medium text-zinc-600">
              Length scale (px / sec)
            </label>
            <span className="font-mono text-xs text-zinc-900 tabular-nums">
              {speedPxPerSec} px/s
            </span>
          </div>
          <input
            id="speed-slider"
            type="range"
            min={60}
            max={340}
            step={5}
            value={speedPxPerSec}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>
      </div>
    </aside>
  );
}
