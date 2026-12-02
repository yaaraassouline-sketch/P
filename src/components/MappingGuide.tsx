import {
  BASE_LINE_WIDTH_PX,
  CONSONANT_EFFECT_SPECS,
  VOWEL_SPECS,
} from '../audio/voiceMappings';

export function MappingGuide() {
  return (
    <section
      id="acoustic-guide"
      className="mt-14 pt-12 border-t border-zinc-200 grid grid-cols-1 lg:grid-cols-12 gap-10"
    >
      <div className="lg:col-span-4">
        <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
          Voice-to-Canvas Grammar
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-zinc-600 max-w-sm">
          Every continuous sound draws an unbroken, evolving brushstroke at a base width of{' '}
          <span className="font-mono text-zinc-900 tabular-nums">{BASE_LINE_WIDTH_PX} px</span>.
          Pausing cuts the line; speaking or singing again starts a fresh stroke while keeping all
          previous marks intact.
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
              Shape your vowels to steer up, down, left, right, or spiral in place, and bounce at
              90° off the canvas edges.
            </li>
            <li>
              <span className="font-mono text-xs text-zinc-400 mr-2 tabular-nums">03.</span>
              Drop in plosive bursts to thicken the stroke to 15 px or fricative hiss to thin it
              to 1 px for a short distance.
            </li>
          </ol>
        </div>
      </div>

      <div className="lg:col-span-8 space-y-10">
        {/* Color: Pitch & Volume */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">Pitch controls hue</h3>
            <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
              Fundamental vocal frequency between{' '}
              <span className="font-mono text-zinc-900 tabular-nums">140 Hz</span> and{' '}
              <span className="font-mono text-zinc-900 tabular-nums">230 Hz</span> sweeps across the
              spectrum from deep red through yellow, green, cyan, and blue to purple.
            </p>
            <div
              className="mt-3 h-2.5 w-full rounded-sm"
              style={{
                background:
                  'linear-gradient(90deg, hsl(0,86%,50%) 0%, hsl(45,86%,50%) 16%, hsl(100,86%,46%) 36%, hsl(175,86%,45%) 62%, hsl(230,86%,54%) 82%, hsl(280,86%,52%) 100%)',
              }}
            />
          </div>

          <div>
            <h3 className="text-sm font-semibold text-zinc-900">Volume controls lightness</h3>
            <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
              Soft whispers and gentle hums lay down dark, saturated tones. Projecting louder
              lifts the stroke into bright, luminous highlights.
            </p>
            <div
              className="mt-3 h-2.5 w-full rounded-sm border border-zinc-200"
              style={{
                background:
                  'linear-gradient(90deg, hsl(210,80%,14%) 0%, hsl(210,80%,48%) 50%, hsl(210,80%,82%) 100%)',
              }}
            />
          </div>
        </div>

        {/* Vowels: Line Direction */}
        <div className="pt-8 border-t border-zinc-200">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">Vowels control direction</h3>
            <span className="text-xs text-zinc-500">
              Linear strokes bounce at a 90° angle off canvas edges
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {VOWEL_SPECS.map((v) => (
              <div
                key={v.id}
                className="rounded-xl border border-zinc-200 bg-white p-4 flex flex-col justify-between"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span dir="rtl" className="text-base font-semibold text-zinc-900">
                    {v.label}
                  </span>
                  <span className="font-mono text-base text-zinc-900 shrink-0" aria-hidden="true">
                    {v.arrow}
                  </span>
                </div>
                <div className="mt-3 text-xs font-medium text-zinc-800">{v.directionLabel}</div>
                <div className="mt-1 text-xs text-zinc-500">{v.example}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Consonants: Line Width Effects */}
        <div className="pt-8 border-t border-zinc-200">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">
              Consonants control short-distance thickness
            </h3>
            <span className="font-mono text-xs text-zinc-500 tabular-nums">
              Default line width: {BASE_LINE_WIDTH_PX} px
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {CONSONANT_EFFECT_SPECS.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-zinc-200 bg-white p-4 flex flex-col justify-between"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-900">{c.label}</span>
                  <span className="font-mono text-xs text-zinc-500 tabular-nums">
                    {c.widthPx} px
                  </span>
                </div>
                <div className="my-3 flex items-center h-5">
                  <div
                    className="w-full rounded-full bg-zinc-900"
                    style={{ height: `${c.widthPx}px` }}
                  />
                </div>
                <div className="text-xs text-zinc-500">
                  {c.effectLabel} · <span className="font-mono">{c.examples}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
