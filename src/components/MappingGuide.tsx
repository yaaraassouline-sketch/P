import {
  ACCURACY_THRESHOLD_PCT,
  MAX_LINE_WIDTH_PX,
  MIN_LINE_WIDTH_PX,
  NOTE_SPECS,
  STROKE_LIGHTNESS_PCT,
  SYLLABLE_HUE_PALETTE,
} from '../audio/voiceMappings';

export function MappingGuide() {
  return (
    <section
      id="acoustic-guide"
      className="mt-14 pt-12 border-t border-zinc-200 grid grid-cols-1 lg:grid-cols-12 gap-10"
    >
      <div className="lg:col-span-4">
        <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
          Musical Pitch & Syllable Grammar
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-zinc-600 max-w-sm">
          Notes A through E steer direction regardless of octave—stringing different notes into one
          phrase paints a single connected line that turns with every note at{' '}
          <span className="font-mono font-medium text-zinc-900 tabular-nums">
            {ACCURACY_THRESHOLD_PCT}%+
          </span>{' '}
          accuracy.
        </p>

        <div id="how-to-paint" className="mt-8 pt-6 border-t border-zinc-200 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900">How to compose</h3>
          <ol className="space-y-3 text-sm text-zinc-600 leading-relaxed">
            <li>
              <span className="font-mono text-xs text-zinc-400 mr-2 tabular-nums">01.</span>
              Press <span className="font-medium text-zinc-900">Start Microphone</span> and grant
              audio access.
            </li>
            <li>
              <span className="font-mono text-xs text-zinc-400 mr-2 tabular-nums">02.</span>
              Sing or play a single note or a sequence of notes from{' '}
              <span className="font-mono text-zinc-900">A</span> to{' '}
              <span className="font-mono text-zinc-900">E</span> inside the green{' '}
              <span className="font-medium text-emerald-700">
                {ACCURACY_THRESHOLD_PCT}%+ Paint Zone
              </span>
              , then pause so the connected path paints.
            </li>
            <li>
              <span className="font-mono text-xs text-zinc-400 mr-2 tabular-nums">03.</span>
              Pulse 1–7+ syllables (like &ldquo;la&rdquo; vs &ldquo;la-la-la&rdquo;) to pick color
              and adjust loudness for{' '}
              <span className="font-mono text-zinc-900 tabular-nums">
                {MIN_LINE_WIDTH_PX}–{MAX_LINE_WIDTH_PX} px
              </span>{' '}
              width.
            </li>
          </ol>
        </div>
      </div>

      <div className="lg:col-span-8 space-y-10">
        {/* Syllables -> Hue & Volume -> Line width */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">Syllables control hue</h3>
            <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
              Each vocal syllable in your phrase steps cleanly around the color spectrum—from{' '}
              <span className="font-medium text-zinc-900">Red</span> (1 syllable) through Gold,
              Emerald, Cyan, Blue, and Violet to Magenta (7+).
            </p>
            <div className="mt-3 grid grid-cols-7 gap-1.5">
              {SYLLABLE_HUE_PALETTE.map((stop) => (
                <div key={stop.syllables} className="text-center">
                  <div
                    className="h-3 rounded-xs"
                    style={{
                      backgroundColor: `hsl(${stop.hue}, 86%, ${STROKE_LIGHTNESS_PCT}%)`,
                    }}
                  />
                  <div className="mt-1 font-mono text-[10px] text-zinc-500 tabular-nums">
                    {stop.badge}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-zinc-900">Volume controls line width</h3>
            <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
              Quiet sounds draw fine{' '}
              <span className="font-mono text-zinc-900 tabular-nums">{MIN_LINE_WIDTH_PX} px</span>{' '}
              lines, while louder projection widens strokes smoothly up to{' '}
              <span className="font-mono text-zinc-900 tabular-nums">{MAX_LINE_WIDTH_PX} px</span>.
            </p>
            <svg viewBox="0 0 240 20" className="mt-3 w-full h-4" aria-hidden="true">
              <polygon points="0,9.2 240,2 240,18 0,10.8" fill="#18181B" />
            </svg>
          </div>
        </div>

        {/* Chromatic Notes A..E -> 8-Way Directions */}
        <div className="pt-8 border-t border-zinc-200">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">
              Notes A–E &amp; sequences control direction (any octave · {ACCURACY_THRESHOLD_PCT}%+ required)
            </h3>
            <span className="text-xs text-zinc-500">
              Strokes bend per note and bounce at 90° off canvas edges
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {NOTE_SPECS.map((n) => (
              <div
                key={n.id}
                className="rounded-xl border border-zinc-200 bg-white p-3.5 flex flex-col justify-between"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-zinc-900">{n.id}</span>
                  <span className="font-mono text-base text-zinc-900 shrink-0" aria-hidden="true">
                    {n.arrow}
                  </span>
                </div>
                <div className="mt-2 text-xs font-medium text-zinc-800">{n.directionLabel}</div>
                <div className="mt-1 text-[11px] text-zinc-500">Any octave</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
