import { Download, Mic, MicOff, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { VoiceAnalyzer } from './audio/voiceAnalyzer';
import {
  BASE_LINE_WIDTH_PX,
  CONSONANT_PULSE_DISTANCE_PX,
  FRICATIVE_LINE_WIDTH_PX,
  PLOSIVE_LINE_WIDTH_PX,
  VOWEL_MAP,
  VoiceTelemetry,
} from './audio/voiceMappings';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  StrokePoint,
  clearPaintingCanvas,
  downloadCanvasAsJpg,
  drawBrushCap,
  drawVariableSegment,
} from './canvas/strokeRenderer';
import { AcousticInspector } from './components/AcousticInspector';
import { MappingGuide } from './components/MappingGuide';

const INITIAL_TELEMETRY: VoiceTelemetry = {
  isListening: false,
  isSoundActive: false,
  db: -60,
  volumeNorm: 0,
  lightness: 14,
  pitchHz: 185,
  hue: 140,
  vowel: 'eeh',
  vowelDetected: false,
  consonantCategory: 'other',
  currentWidthPx: BASE_LINE_WIDTH_PX,
  travelDx: 1,
  travelDy: 0,
  isSpiraling: false,
  lineCount: 0,
};

interface SpiralState {
  active: boolean;
  centerX: number;
  centerY: number;
  angle: number;
  radius: number;
  expanding: boolean;
}

interface WidthPulseState {
  type: 'plosive' | 'fricative' | null;
  distanceRemaining: number;
  totalDistance: number;
}

export default function App() {
  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyzerRef = useRef<VoiceAnalyzer | null>(null);
  const rafRef = useRef<number | null>(null);

  const [isListening, setIsListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [gateDb, setGateDb] = useState(-44);
  const [speedPxPerSec, setSpeedPxPerSec] = useState(165);
  const [telemetry, setTelemetry] = useState<VoiceTelemetry>(INITIAL_TELEMETRY);

  const speedRef = useRef(speedPxPerSec);
  speedRef.current = speedPxPerSec;

  const lineCountRef = useRef(0);
  const currentPointRef = useRef<StrokePoint | null>(null);
  const lastEndPointRef = useRef<{ x: number; y: number } | null>(null);
  const lastDirUsedRef = useRef<{ dx: number; dy: number }>({ dx: 1, dy: 0 });
  const travelDirRef = useRef<{ dx: number; dy: number }>({ dx: 1, dy: 0 });
  const spiralRef = useRef<SpiralState>({
    active: false,
    centerX: CANVAS_WIDTH * 0.5,
    centerY: CANVAS_HEIGHT * 0.5,
    angle: 0,
    radius: 0,
    expanding: true,
  });
  const widthPulseRef = useRef<WidthPulseState>({
    type: null,
    distanceRemaining: 0,
    totalDistance: CONSONANT_PULSE_DISTANCE_PX,
  });
  const smoothedWidthRef = useRef<number>(BASE_LINE_WIDTH_PX);
  const customNextOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastFrameMsRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);

  useEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    clearPaintingCanvas(ctx);
  }, []);

  const drawOverlayReticle = useCallback(
    (
      point: StrokePoint | null,
      travelDx: number,
      travelDy: number,
      isSpiraling: boolean,
      spiralAngle: number,
      isActive: boolean,
      customOrigin: { x: number; y: number } | null
    ) => {
      const overlay = overlayCanvasRef.current;
      if (!overlay) return;
      const oCtx = overlay.getContext('2d');
      if (!oCtx) return;

      oCtx.clearRect(0, 0, overlay.width, overlay.height);

      if (point && isActive) {
        oCtx.save();
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.55)';
        oCtx.lineWidth = 2;
        oCtx.beginPath();
        oCtx.arc(point.x, point.y, Math.max(6, point.radius + 4), 0, Math.PI * 2);
        oCtx.stroke();

        const dirX = isSpiraling ? -Math.sin(spiralAngle) : travelDx;
        const dirY = isSpiraling ? Math.cos(spiralAngle) : travelDy;

        const arrowDist = Math.max(18, point.radius + 16);
        const ax = point.x + dirX * arrowDist;
        const ay = point.y + dirY * arrowDist;
        oCtx.beginPath();
        oCtx.moveTo(point.x + dirX * (point.radius + 4), point.y + dirY * (point.radius + 4));
        oCtx.lineTo(ax, ay);
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.75)';
        oCtx.lineWidth = 2.5;
        oCtx.stroke();
        oCtx.restore();
      } else if (customOrigin) {
        oCtx.save();
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.45)';
        oCtx.lineWidth = 1.5;
        oCtx.beginPath();
        oCtx.arc(customOrigin.x, customOrigin.y, 10, 0, Math.PI * 2);
        oCtx.moveTo(customOrigin.x - 16, customOrigin.y);
        oCtx.lineTo(customOrigin.x + 16, customOrigin.y);
        oCtx.moveTo(customOrigin.x, customOrigin.y - 16);
        oCtx.lineTo(customOrigin.x, customOrigin.y + 16);
        oCtx.stroke();
        oCtx.restore();
      }
    },
    []
  );

  const computeTargetWidth = (stepDist: number): number => {
    const pulse = widthPulseRef.current;
    if (!pulse.type || pulse.distanceRemaining <= 0) {
      return BASE_LINE_WIDTH_PX;
    }

    const progress = 1 - pulse.distanceRemaining / pulse.totalDistance;
    // Smooth trapezoid envelope: rapid rise 0..0.18, full plateau 0.18..0.72, smooth taper 0.72..1.0
    let envelope = 1;
    if (progress < 0.18) {
      envelope = progress / 0.18;
    } else if (progress > 0.72) {
      envelope = Math.max(0, (1 - progress) / 0.28);
    }

    const peakWidth =
      pulse.type === 'plosive' ? PLOSIVE_LINE_WIDTH_PX : FRICATIVE_LINE_WIDTH_PX;
    const width = BASE_LINE_WIDTH_PX + (peakWidth - BASE_LINE_WIDTH_PX) * envelope;

    pulse.distanceRemaining = Math.max(0, pulse.distanceRemaining - Math.max(0.5, stepDist));
    if (pulse.distanceRemaining === 0) {
      pulse.type = null;
    }

    return width;
  };

  const tick = useCallback(
    (nowMs: number) => {
      const analyzer = analyzerRef.current;
      const paintCanvas = paintCanvasRef.current;
      if (!analyzer || !analyzer.isRunning() || !paintCanvas) return;

      const ctx = paintCanvas.getContext('2d');
      if (!ctx) return;

      const deltaSec =
        lastFrameMsRef.current > 0
          ? Math.min(0.05, (nowMs - lastFrameMsRef.current) / 1000)
          : 0.016;
      lastFrameMsRef.current = nowMs;

      const sample = analyzer.analyze(nowMs);
      const color = `hsl(${sample.hue}, 86%, ${sample.lightness}%)`;

      // Trigger short-distance thickness pulse on plosive (15px) or fricative (1px)
      if (sample.widthPulseTrigger) {
        widthPulseRef.current = {
          type: sample.widthPulseTrigger,
          distanceRemaining: CONSONANT_PULSE_DISTANCE_PX,
          totalDistance: CONSONANT_PULSE_DISTANCE_PX,
        };
      }

      // Start new line on sound onset
      if (sample.justStartedLine) {
        lineCountRef.current += 1;
        let origin: { x: number; y: number };
        if (customNextOriginRef.current) {
          origin = customNextOriginRef.current;
          customNextOriginRef.current = null;
        } else if (lastEndPointRef.current) {
          const edgePad = 6;
          origin = {
            x: Math.max(
              edgePad,
              Math.min(
                CANVAS_WIDTH - edgePad,
                lastEndPointRef.current.x + lastDirUsedRef.current.dx * 5
              )
            ),
            y: Math.max(
              edgePad,
              Math.min(
                CANVAS_HEIGHT - edgePad,
                lastEndPointRef.current.y + lastDirUsedRef.current.dy * 5
              )
            ),
          };
        } else {
          origin = { x: CANVAS_WIDTH * 0.5, y: CANVAS_HEIGHT * 0.5 };
        }

        // Reset spiral anchor if starting on spiral vowel
        spiralRef.current.active = false;

        if (sample.vowelDetected) {
          const spec = VOWEL_MAP[sample.vowel];
          if (spec.mode === 'spiral') {
            spiralRef.current = {
              active: true,
              centerX: origin.x,
              centerY: origin.y,
              angle: 0,
              radius: 0,
              expanding: true,
            };
          } else {
            travelDirRef.current = { dx: spec.dx, dy: spec.dy };
            lastDirUsedRef.current = { dx: spec.dx, dy: spec.dy };
          }
        }

        const startWidth = computeTargetWidth(0);
        smoothedWidthRef.current += (startWidth - smoothedWidthRef.current) * 0.45;
        const startPoint: StrokePoint = {
          x: origin.x,
          y: origin.y,
          radius: Math.max(0.5, smoothedWidthRef.current / 2),
          color,
        };
        drawBrushCap(ctx, startPoint.x, startPoint.y, startPoint.radius, startPoint.color);
        currentPointRef.current = startPoint;
        lastEndPointRef.current = { x: startPoint.x, y: startPoint.y };
      } else if (sample.isSoundActive && currentPointRef.current) {
        // Update vowel direction while voiced
        if (sample.vowelDetected) {
          const spec = VOWEL_MAP[sample.vowel];
          if (spec.mode === 'spiral') {
            if (!spiralRef.current.active) {
              spiralRef.current = {
                active: true,
                centerX: currentPointRef.current.x,
                centerY: currentPointRef.current.y,
                angle: 0,
                radius: 0,
                expanding: true,
              };
            }
          } else {
            spiralRef.current.active = false;
            travelDirRef.current = { dx: spec.dx, dy: spec.dy };
          }
        }

        const edgePad = 6;
        let nextX = currentPointRef.current.x;
        let nextY = currentPointRef.current.y;
        let stepDist = 0;

        if (spiralRef.current.active) {
          const sp = spiralRef.current;
          const omega = 5.4;
          const radialSpeed = 22;
          sp.angle += omega * deltaSec;
          sp.radius += (sp.expanding ? 1 : -1) * radialSpeed * deltaSec;

          if (sp.radius >= 88) {
            sp.radius = 88;
            sp.expanding = false;
          } else if (sp.radius <= 4 && !sp.expanding) {
            sp.radius = 4;
            sp.expanding = true;
          }

          nextX = Math.max(
            edgePad,
            Math.min(CANVAS_WIDTH - edgePad, sp.centerX + Math.cos(sp.angle) * sp.radius)
          );
          nextY = Math.max(
            edgePad,
            Math.min(CANVAS_HEIGHT - edgePad, sp.centerY + Math.sin(sp.angle) * sp.radius)
          );
          const sdx = nextX - currentPointRef.current.x;
          const sdy = nextY - currentPointRef.current.y;
          stepDist = Math.hypot(sdx, sdy);
          if (stepDist > 0.01) {
            lastDirUsedRef.current = { dx: sdx / stepDist, dy: sdy / stepDist };
          } else {
            lastDirUsedRef.current = {
              dx: -Math.sin(sp.angle),
              dy: Math.cos(sp.angle),
            };
          }
        } else {
          let { dx, dy } = travelDirRef.current;
          const step = speedRef.current * deltaSec;
          nextX = currentPointRef.current.x + dx * step;
          nextY = currentPointRef.current.y + dy * step;

          const hitLeft = nextX <= edgePad && dx < 0;
          const hitRight = nextX >= CANVAS_WIDTH - edgePad && dx > 0;
          const hitTop = nextY <= edgePad && dy < 0;
          const hitBottom = nextY >= CANVAS_HEIGHT - edgePad && dy > 0;

          if (hitLeft || hitRight || hitTop || hitBottom) {
            nextX = Math.max(edgePad, Math.min(CANVAS_WIDTH - edgePad, nextX));
            nextY = Math.max(edgePad, Math.min(CANVAS_HEIGHT - edgePad, nextY));
            // Bounce off canvas edge at a 90-degree angle
            let rotDx = -dy;
            let rotDy = dx;
            if (
              (nextX <= edgePad && rotDx < 0) ||
              (nextX >= CANVAS_WIDTH - edgePad && rotDx > 0) ||
              (nextY <= edgePad && rotDy < 0) ||
              (nextY >= CANVAS_HEIGHT - edgePad && rotDy > 0)
            ) {
              const tempDx = rotDx;
              rotDx = -rotDy;
              rotDy = tempDx;
            }
            dx = rotDx;
            dy = rotDy;
            travelDirRef.current = { dx, dy };
          }
          lastDirUsedRef.current = { dx, dy };
          stepDist = step;
        }

        const targetWidth = computeTargetWidth(stepDist);
        smoothedWidthRef.current += (targetWidth - smoothedWidthRef.current) * 0.45;
        const radius = Math.max(0.5, smoothedWidthRef.current / 2);

        const nextPoint: StrokePoint = {
          x: nextX,
          y: nextY,
          radius,
          color,
        };

        drawVariableSegment(ctx, currentPointRef.current, nextPoint);
        currentPointRef.current = nextPoint;
        lastEndPointRef.current = { x: nextPoint.x, y: nextPoint.y };
      }

      if (sample.justEndedLine) {
        if (currentPointRef.current) {
          lastEndPointRef.current = {
            x: currentPointRef.current.x,
            y: currentPointRef.current.y,
          };
        }
        currentPointRef.current = null;
        spiralRef.current.active = false;
        widthPulseRef.current.type = null;
        widthPulseRef.current.distanceRemaining = 0;
        smoothedWidthRef.current = BASE_LINE_WIDTH_PX;
      }

      drawOverlayReticle(
        currentPointRef.current,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
        spiralRef.current.active,
        spiralRef.current.angle,
        sample.isSoundActive,
        customNextOriginRef.current
      );

      if (nowMs - lastUiSyncMsRef.current >= 40) {
        lastUiSyncMsRef.current = nowMs;
        setTelemetry({
          isListening: true,
          isSoundActive: sample.isSoundActive,
          db: sample.db,
          volumeNorm: sample.volumeNorm,
          lightness: sample.lightness,
          pitchHz: sample.pitchHz,
          hue: sample.hue,
          vowel: sample.vowel,
          vowelDetected: sample.vowelDetected,
          consonantCategory: sample.consonantCategory,
          currentWidthPx: smoothedWidthRef.current,
          travelDx: travelDirRef.current.dx,
          travelDy: travelDirRef.current.dy,
          isSpiraling: spiralRef.current.active,
          lineCount: lineCountRef.current,
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    },
    [drawOverlayReticle]
  );

  const stopMicrophone = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyzerRef.current?.stop();
    currentPointRef.current = null;
    spiralRef.current.active = false;
    widthPulseRef.current = {
      type: null,
      distanceRemaining: 0,
      totalDistance: CONSONANT_PULSE_DISTANCE_PX,
    };
    smoothedWidthRef.current = BASE_LINE_WIDTH_PX;
    lastFrameMsRef.current = 0;
    setIsListening(false);
    setTelemetry((prev) => ({
      ...prev,
      isListening: false,
      isSoundActive: false,
      currentWidthPx: BASE_LINE_WIDTH_PX,
      isSpiraling: false,
    }));
    drawOverlayReticle(
      null,
      travelDirRef.current.dx,
      travelDirRef.current.dy,
      false,
      0,
      false,
      customNextOriginRef.current
    );
  }, [drawOverlayReticle]);

  const startMicrophone = useCallback(async () => {
    setMicError(null);
    try {
      if (!analyzerRef.current) {
        analyzerRef.current = new VoiceAnalyzer();
      }
      analyzerRef.current.setGateDb(gateDb);
      await analyzerRef.current.start();
      setIsListening(true);
      lastFrameMsRef.current = 0;
      lastUiSyncMsRef.current = 0;
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access in your browser to paint with your voice.'
          : 'Could not access a microphone. Please check that a microphone is connected and enabled.';
      setMicError(message);
      setIsListening(false);
    }
  }, [gateDb, tick]);

  const toggleMicrophone = useCallback(() => {
    if (isListening) {
      stopMicrophone();
    } else {
      void startMicrophone();
    }
  }, [isListening, startMicrophone, stopMicrophone]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      analyzerRef.current?.stop();
    };
  }, []);

  const handleGateDbChange = (nextDb: number) => {
    setGateDb(nextDb);
    analyzerRef.current?.setGateDb(nextDb);
  };

  const handleNewCanvas = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    clearPaintingCanvas(ctx);
    lineCountRef.current = 0;
    currentPointRef.current = null;
    lastEndPointRef.current = null;
    lastDirUsedRef.current = { dx: 1, dy: 0 };
    customNextOriginRef.current = null;
    spiralRef.current.active = false;
    travelDirRef.current = { dx: 1, dy: 0 };
    widthPulseRef.current = {
      type: null,
      distanceRemaining: 0,
      totalDistance: CONSONANT_PULSE_DISTANCE_PX,
    };
    smoothedWidthRef.current = BASE_LINE_WIDTH_PX;
    drawOverlayReticle(null, 1, 0, false, 0, false, null);
    setTelemetry((prev) => ({
      ...prev,
      travelDx: 1,
      travelDy: 0,
      isSpiraling: false,
      currentWidthPx: BASE_LINE_WIDTH_PX,
      lineCount: 0,
    }));
  };

  const handleSaveJpg = () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    downloadCanvasAsJpg(canvas, 'voxcanvas-painting');
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH / rect.width;
    const scaleY = CANVAS_HEIGHT / rect.height;
    const x = Math.max(20, Math.min(CANVAS_WIDTH - 20, (e.clientX - rect.left) * scaleX));
    const y = Math.max(20, Math.min(CANVAS_HEIGHT - 20, (e.clientY - rect.top) * scaleY));

    customNextOriginRef.current = { x, y };
    if (!telemetry.isSoundActive) {
      drawOverlayReticle(
        null,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
        false,
        0,
        false,
        customNextOriginRef.current
      );
    }
  };

  const showEmptyPrompt = !isListening && telemetry.lineCount === 0;

  return (
    <div className="min-h-screen bg-[#F6F5F1] text-zinc-900 flex flex-col">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="border-b border-zinc-200 bg-[#F6F5F1]/90 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#studio"
            className="font-display text-lg font-bold tracking-tight text-zinc-900 whitespace-nowrap shrink-0"
          >
            VoxCanvas
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
            <a
              href="#studio"
              className="hover:text-zinc-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Studio
            </a>
            <a
              href="#acoustic-guide"
              className="hover:text-zinc-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Acoustic Guide
            </a>
            <a
              href="#how-to-paint"
              className="hover:text-zinc-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How to Paint
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={toggleMicrophone}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 ${
                isListening
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Stop Microphone</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Start Microphone</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main id="studio" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
        {/* Studio Header & Primary Canvas Actions */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 text-balance">
              Voice-Operated Painting Studio
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              Speak, hum, or sing continuously to draw. Silence cuts the line; resuming begins a new stroke.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleNewCanvas}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 hover:border-zinc-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              <RotateCcw className="h-4 w-4 text-zinc-600" aria-hidden="true" />
              <span>New canvas</span>
            </button>

            <button
              type="button"
              onClick={handleSaveJpg}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Save canvas as jpg</span>
            </button>
          </div>
        </div>

        {micError && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {micError}
          </div>
        )}

        {/* Two-Zone Sandbox Layout: Large Interactive Canvas + Live Acoustic Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
          {/* Canvas Stage */}
          <div className="relative rounded-xl border border-zinc-200 bg-white overflow-hidden shadow-xs">
            <div className="relative w-full aspect-[1600/1040]">
              <canvas
                ref={paintCanvasRef}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                onClick={handleCanvasClick}
                className="block w-full h-full cursor-crosshair"
                aria-label="Voice painting canvas. Click anywhere to set the starting point for your next stroke."
              />
              <canvas
                ref={overlayCanvasRef}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                className="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              />

              {showEmptyPrompt && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                  <div className="pointer-events-auto max-w-md rounded-xl border border-zinc-200 bg-white/95 backdrop-blur-xs px-6 py-5 text-center shadow-sm">
                    <h2 className="text-lg font-semibold text-zinc-900">
                      Your voice is the brush
                    </h2>
                    <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
                      Pitch shifts hue from red to purple, volume controls lightness, vowels steer
                      direction, and plosive or fricative consonants pulse line thickness.
                    </p>
                    <button
                      type="button"
                      onClick={startMicrophone}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
                    >
                      <Mic className="h-4 w-4" aria-hidden="true" />
                      <span>Start Microphone</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-zinc-100 bg-zinc-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
              <span>Click anywhere on the paper to place your next line origin</span>
              <span className="font-mono tabular-nums">
                {CANVAS_WIDTH} × {CANVAS_HEIGHT} px · JPEG export
              </span>
            </div>
          </div>

          {/* Right Deck: Live Acoustic Telemetry */}
          <AcousticInspector
            telemetry={telemetry}
            gateDb={gateDb}
            onGateDbChange={handleGateDbChange}
            speedPxPerSec={speedPxPerSec}
            onSpeedChange={setSpeedPxPerSec}
          />
        </div>

        {/* Full Phonetic & Acoustic Mapping Reference */}
        <MappingGuide />
      </main>
    </div>
  );
}
