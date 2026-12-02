import {
  BASE_LINE_WIDTH_PX,
  CONSONANT_EFFECT_SPECS,
  PITCH_MAX_HZ,
  PITCH_MIN_HZ,
  VoiceTelemetry,
} from '../audio/voiceMappings';
import { AcousticCompass } from './AcousticCompass';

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
  const pitchPercent = Math.max(
    0,
    Math.min(100, ((telemetry.pitchHz - PITCH_MIN_HZ) / (PITCH_MAX_HZ - PITCH_MIN_HZ)) * 100)
  );
  const currentColor = `hsl(${telemetry.hue}, 86%, ${telemetry.lightness}%)`;

  const statusText = !telemetry.isListening
    ? 'Microphone off'
    : telemetry.isSoundActive
      ? `Painting line ${telemetry.lineCount}`
      : 'Listening for sound';

  return (
    <aside className="rounded-xl border border-zinc-200 bg-white p-5 flex flex-col gap-5">
      {/* Live State & Current Brush Swatch */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-zinc-100">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {telemetry.isListening && telemetry.isSoundActive && (
              <span
                className="inline-block h-2 w-2 rounded-full bg-emerald-600 shrink-0"
                aria-hidden="true"
              />
            )}
            <h2 className="text-base font-semibold text-zinc-900 truncate">{statusText}</h2>
          </div>
          <p className="mt-1 text-xs text-zinc-500 font-mono tabular-nums">
            {telemetry.lineCount} {telemetry.lineCount === 1 ? 'line' : 'lines'} ·{' '}
            {telemetry.currentWidthPx.toFixed(1)} px
          </p>
        </div>

        <div
          className="h-11 w-11 rounded-lg border border-zinc-200 flex items-center justify-center shrink-0 bg-zinc-50"
          title={`Current color: hsl(${telemetry.hue}, 86%, ${telemetry.lightness}%)`}
        >
          <span
            className="block rounded-full transition-all duration-100"
            style={{
              backgroundColor: currentColor,
              width: `${Math.max(3, Math.min(26, telemetry.currentWidthPx * 1.4))}px`,
              height: `${Math.max(3, Math.min(26, telemetry.currentWidthPx * 1.4))}px`,
            }}
          />
        </div>
      </div>

      {/* Pitch -> Hue */}
      <div>
        <div className="flex items-baseline justify-between mb-2">
          <span className="text-xs font-medium text-zinc-500">Pitch → Hue</span>
          <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
            {Math.round(telemetry.pitchHz)} Hz · {telemetry.hue}°
          </span>
        </div>
        <div
          className="relative h-3 w-full rounded-md border border-zinc-200/80"
          style={{
            background:
              'linear-gradient(90deg, hsl(0,86%,50%) 0%, hsl(45,86%,50%) 16%, hsl(100,86%,46%) 36%, hsl(175,86%,45%) 62%, hsl(230,86%,54%) 82%, hsl(280,86%,52%) 100%)',
          }}
        >
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-4 w-1.5 rounded-sm bg-zinc-950 ring-2 ring-white transition-all duration-75"
            style={{ left: `${pitchPercent}%` }}
          />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[11px] text-zinc-400 tabular-nums">
          <span>140 Hz (Red)</span>
          <span>230 Hz (Purple)</span>
        </div>
      </div>

      {/* Volume -> Lightness */}
      <div className="pt-4 border-t border-zinc-100">
        <div className="flex items-baseline justify-between mb-2">
          <span className="text-xs font-medium text-zinc-500">Volume → Lightness</span>
          <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
            {Math.round(telemetry.db)} dB · {telemetry.lightness}%
          </span>
        </div>
        <div
          className="relative h-3 w-full rounded-md border border-zinc-200/80"
          style={{
            background: `linear-gradient(90deg, hsl(${telemetry.hue}, 86%, 14%) 0%, hsl(${telemetry.hue}, 86%, 48%) 50%, hsl(${telemetry.hue}, 86%, 82%) 100%)`,
          }}
        >
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-4 w-1.5 rounded-sm bg-zinc-950 ring-2 ring-white transition-all duration-75"
            style={{ left: `${Math.round(telemetry.volumeNorm * 100)}%` }}
          />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[11px] text-zinc-400">
          <span>Quiet (Dark)</span>
          <span>Loud (Light)</span>
        </div>
      </div>

      {/* Vowels -> Line direction */}
      <div className="pt-4 border-t border-zinc-100">
        <AcousticCompass
          activeVowel={telemetry.vowel}
          travelDx={telemetry.travelDx}
          travelDy={telemetry.travelDy}
          isSpiraling={telemetry.isSpiraling}
          isSoundActive={telemetry.isSoundActive}
        />
      </div>

      {/* Consonants -> Thickness pulse */}
      <div className="pt-4 border-t border-zinc-100">
        <div className="flex items-baseline justify-between mb-2.5">
          <span className="text-xs font-medium text-zinc-500">Consonant → Thickness</span>
          <span className="font-mono text-xs font-medium text-zinc-900 tabular-nums">
            Base {BASE_LINE_WIDTH_PX} px
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {CONSONANT_EFFECT_SPECS.map((spec) => {
            const active =
              telemetry.isSoundActive && telemetry.consonantCategory === spec.id;
            return (
              <div
                key={spec.id}
                className={`rounded-lg border px-2 py-2 transition-colors duration-150 ${
                  active
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-200/80 bg-white text-zinc-600'
                }`}
              >
                <div className="text-[11px] font-semibold leading-tight truncate">
                  {spec.label}
                </div>
                <div
                  className={`mt-1 font-mono text-[11px] tabular-nums ${
                    active ? 'text-zinc-200' : 'text-zinc-500'
                  }`}
                >
                  {spec.widthPx} px
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Calibration Sliders */}
      <div className="pt-4 border-t border-zinc-100 space-y-3.5">
        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <label htmlFor="gate-slider" className="text-xs font-medium text-zinc-600">
              Silence gate threshold
            </label>
            <span className="font-mono text-xs text-zinc-900 tabular-nums">{gateDb} dB</span>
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
              Brush travel speed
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
