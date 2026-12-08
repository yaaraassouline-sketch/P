import { Download, Mic, MicOff, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeCompletedSpeech } from './audio/speechApiClient';
import { CompletedUtterance, VoiceAnalyzer } from './audio/voiceAnalyzer';
import {
  BASE_LINE_WIDTH_PX,
  ColorSample,
  SpeechPhase,
  WORD_DIRECTION_MAP,
  VoiceTelemetry,
  WordCategory,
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
  phase: 'idle',
  db: -60,
  noiseFloorDb: -58,
  volumeNorm: 0,
  lightness: 14,
  pitchHz: 185,
  hue: 140,
  activeWord: '',
  activeWordCategory: 'none',
  lastSpeechDurationSec: 0,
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

interface StrokeAnimationJob {
  totalLengthPx: number;
  durationSec: number;
  colorSamples: ColorSample[];
  mode: 'linear' | 'spiral';
  dx: number;
  dy: number;
}

interface ActiveStrokeState extends StrokeAnimationJob {
  drawnPx: number;
}

const CONSTANT_RADIUS = BASE_LINE_WIDTH_PX / 2;
const EDGE_PAD = 6;

function clampPoint(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(EDGE_PAD, Math.min(CANVAS_WIDTH - EDGE_PAD, x)),
    y: Math.max(EDGE_PAD, Math.min(CANVAS_HEIGHT - EDGE_PAD, y)),
  };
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
  const pendingModeRef = useRef<'linear' | 'spiral'>('linear');
  const activeWordRef = useRef<string>('');
  const activeWordCategoryRef = useRef<WordCategory>('none');
  const lastSpeechDurationSecRef = useRef<number>(0);

  const spiralRef = useRef<SpiralState>({
    active: false,
    centerX: CANVAS_WIDTH * 0.5,
    centerY: CANVAS_HEIGHT * 0.5,
    angle: 0,
    radius: 0,
    expanding: true,
  });
  const customNextOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastFrameMsRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);

  const sessionTokenRef = useRef<number>(0);
  const analysisChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingAnalysisCountRef = useRef<number>(0);
  const strokeQueueRef = useRef<StrokeAnimationJob[]>([]);
  const activeStrokeRef = useRef<ActiveStrokeState | null>(null);

  useEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    clearPaintingCanvas(ctx);
  }, []);

  const getNextOriginPreview = useCallback((): { x: number; y: number } => {
    if (customNextOriginRef.current) {
      return customNextOriginRef.current;
    }
    if (lastEndPointRef.current) {
      return clampPoint(
        lastEndPointRef.current.x + lastDirUsedRef.current.dx * 5,
        lastEndPointRef.current.y + lastDirUsedRef.current.dy * 5
      );
    }
    return { x: CANVAS_WIDTH * 0.5, y: CANVAS_HEIGHT * 0.5 };
  }, []);

  const drawOverlayReticle = useCallback(
    (
      point: StrokePoint | null,
      travelDx: number,
      travelDy: number,
      isSpiraling: boolean,
      spiralAngle: number,
      isDrawing: boolean,
      isWaitingForWord: boolean,
      customOrigin: { x: number; y: number } | null,
      standbyOrigin: { x: number; y: number } | null
    ) => {
      const overlay = overlayCanvasRef.current;
      if (!overlay) return;
      const oCtx = overlay.getContext('2d');
      if (!oCtx) return;

      oCtx.clearRect(0, 0, overlay.width, overlay.height);

      if (point && isDrawing) {
        oCtx.save();
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.6)';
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
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.8)';
        oCtx.lineWidth = 2.5;
        oCtx.stroke();
        oCtx.restore();
      } else if (isWaitingForWord && standbyOrigin) {
        oCtx.save();
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.45)';
        oCtx.lineWidth = 1.75;
        oCtx.setLineDash([4, 3]);
        oCtx.beginPath();
        oCtx.arc(standbyOrigin.x, standbyOrigin.y, 10, 0, Math.PI * 2);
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

  const enqueueCompletedUtterance = useCallback((utterance: CompletedUtterance) => {
    const token = sessionTokenRef.current;
    pendingAnalysisCountRef.current += 1;

    analysisChainRef.current = analysisChainRef.current
      .then(async () => {
        if (token !== sessionTokenRef.current) return;

        try {
          const result = await analyzeCompletedSpeech(utterance.wavBase64, 'audio/wav');
          if (token !== sessionTokenRef.current) return;

          setMicError(null);

          let matchedWord = '';
          let matchedCategory: WordCategory = 'none';
          for (const item of result.items) {
            if (item.category !== 'none') {
              matchedWord = item.word;
              matchedCategory = item.category;
            }
          }

          if (matchedCategory !== 'none') {
            const spec = WORD_DIRECTION_MAP[matchedCategory];
            activeWordRef.current = matchedWord;
            activeWordCategoryRef.current = matchedCategory;
            pendingModeRef.current = spec.mode;
            if (spec.mode === 'linear') {
              travelDirRef.current = { dx: spec.dx, dy: spec.dy };
            }
          } else {
            activeWordRef.current = result.transcript;
            activeWordCategoryRef.current = 'none';
          }

          lastSpeechDurationSecRef.current = utterance.durationSec;

          const totalLengthPx = Math.max(12, utterance.durationSec * speedRef.current);
          strokeQueueRef.current.push({
            totalLengthPx,
            durationSec: utterance.durationSec,
            colorSamples: utterance.colorSamples,
            mode: pendingModeRef.current,
            dx: travelDirRef.current.dx,
            dy: travelDirRef.current.dy,
          });
        } catch (err) {
          if (token !== sessionTokenRef.current) return;
          const message =
            err instanceof Error ? err.message : 'Failed to recognize spoken word.';
          setMicError(message);
        } finally {
          if (token === sessionTokenRef.current) {
            pendingAnalysisCountRef.current = Math.max(0, pendingAnalysisCountRef.current - 1);
          }
        }
      })
      .catch(() => {
        if (token === sessionTokenRef.current) {
          pendingAnalysisCountRef.current = Math.max(0, pendingAnalysisCountRef.current - 1);
        }
      });
  }, []);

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

      // 1. Analyze live microphone input, but wait until the word finishes before drawing
      const sample = analyzer.analyze(nowMs);
      if (sample.justEndedLine && sample.completedUtterance) {
        enqueueCompletedUtterance(sample.completedUtterance);
      }

      // 2. Pop next completed-speech stroke job if idle
      if (!activeStrokeRef.current && strokeQueueRef.current.length > 0) {
        const job = strokeQueueRef.current.shift()!;
        lineCountRef.current += 1;

        let origin: { x: number; y: number };
        if (customNextOriginRef.current) {
          origin = customNextOriginRef.current;
          customNextOriginRef.current = null;
        } else if (lastEndPointRef.current) {
          origin = clampPoint(
            lastEndPointRef.current.x + lastDirUsedRef.current.dx * 5,
            lastEndPointRef.current.y + lastDirUsedRef.current.dy * 5
          );
        } else {
          origin = { x: CANVAS_WIDTH * 0.5, y: CANVAS_HEIGHT * 0.5 };
        }

        if (job.mode === 'spiral') {
          spiralRef.current = {
            active: true,
            centerX: origin.x,
            centerY: origin.y,
            angle: 0,
            radius: 0,
            expanding: true,
          };
        } else {
          spiralRef.current.active = false;
          travelDirRef.current = { dx: job.dx, dy: job.dy };
          lastDirUsedRef.current = { dx: job.dx, dy: job.dy };
        }

        const firstSample = job.colorSamples[0] ?? { hue: sample.hue, lightness: 48 };
        const startColor = `hsl(${firstSample.hue}, 86%, ${firstSample.lightness}%)`;
        const startPoint: StrokePoint = {
          x: origin.x,
          y: origin.y,
          radius: CONSTANT_RADIUS,
          color: startColor,
        };
        drawBrushCap(ctx, startPoint.x, startPoint.y, startPoint.radius, startPoint.color);
        currentPointRef.current = startPoint;
        lastEndPointRef.current = { x: startPoint.x, y: startPoint.y };

        activeStrokeRef.current = {
          ...job,
          drawnPx: 0,
        };
      }

      // 3. Animate the active stroke whose length matches speech duration
      if (activeStrokeRef.current && currentPointRef.current) {
        const active = activeStrokeRef.current;
        const remainingPx = active.totalLengthPx - active.drawnPx;
        const drawRatePxPerSec = Math.max(
          speedRef.current * 2.4,
          active.totalLengthPx / 0.45
        );
        const frameDist = Math.min(remainingPx, drawRatePxPerSec * deltaSec);
        const numSubSteps = Math.max(1, Math.ceil(frameDist / 3.5));
        const subStep = frameDist / numSubSteps;

        for (let i = 0; i < numSubSteps; i++) {
          const curr = currentPointRef.current;
          if (!curr) break;

          active.drawnPx += subStep;
          const progress = Math.min(1, active.drawnPx / active.totalLengthPx);
          const sampleIdx = Math.min(
            active.colorSamples.length - 1,
            Math.floor(progress * active.colorSamples.length)
          );
          const cs = active.colorSamples[sampleIdx] ?? { hue: sample.hue, lightness: 48 };
          const segColor = `hsl(${cs.hue}, 86%, ${cs.lightness}%)`;

          let nextX = curr.x;
          let nextY = curr.y;

          if (active.mode === 'spiral' && spiralRef.current.active) {
            const sp = spiralRef.current;
            const effR = Math.max(8, sp.radius);
            const dAngle = (subStep * 0.92) / effR;
            const dRadius = (sp.expanding ? 1 : -1) * subStep * 0.14;
            sp.angle += dAngle;
            sp.radius += dRadius;

            if (sp.radius >= 88) {
              sp.radius = 88;
              sp.expanding = false;
            } else if (sp.radius <= 4 && !sp.expanding) {
              sp.radius = 4;
              sp.expanding = true;
            }

            const clamped = clampPoint(
              sp.centerX + Math.cos(sp.angle) * sp.radius,
              sp.centerY + Math.sin(sp.angle) * sp.radius
            );
            nextX = clamped.x;
            nextY = clamped.y;

            const sdx = nextX - curr.x;
            const sdy = nextY - curr.y;
            const stepDist = Math.hypot(sdx, sdy);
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
            nextX = curr.x + dx * subStep;
            nextY = curr.y + dy * subStep;

            const hitLeft = nextX <= EDGE_PAD && dx < 0;
            const hitRight = nextX >= CANVAS_WIDTH - EDGE_PAD && dx > 0;
            const hitTop = nextY <= EDGE_PAD && dy < 0;
            const hitBottom = nextY >= CANVAS_HEIGHT - EDGE_PAD && dy > 0;

            if (hitLeft || hitRight || hitTop || hitBottom) {
              const clamped = clampPoint(nextX, nextY);
              nextX = clamped.x;
              nextY = clamped.y;
              let rotDx = -dy;
              let rotDy = dx;
              if (
                (nextX <= EDGE_PAD && rotDx < 0) ||
                (nextX >= CANVAS_WIDTH - EDGE_PAD && rotDx > 0) ||
                (nextY <= EDGE_PAD && rotDy < 0) ||
                (nextY >= CANVAS_HEIGHT - EDGE_PAD && rotDy > 0)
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
          }

          const nextPoint: StrokePoint = {
            x: nextX,
            y: nextY,
            radius: CONSTANT_RADIUS,
            color: segColor,
          };
          drawVariableSegment(ctx, curr, nextPoint);
          currentPointRef.current = nextPoint;
          lastEndPointRef.current = { x: nextPoint.x, y: nextPoint.y };
        }

        if (active.drawnPx >= active.totalLengthPx - 0.05) {
          currentPointRef.current = null;
          spiralRef.current.active = false;
          activeStrokeRef.current = null;
        }
      }

      const isDrawingLine = activeStrokeRef.current !== null;
      const isAnalyzing = pendingAnalysisCountRef.current > 0;
      const phase: SpeechPhase = isDrawingLine
        ? 'drawing'
        : sample.isSoundActive
          ? 'speaking'
          : isAnalyzing
            ? 'analyzing'
            : 'idle';

      drawOverlayReticle(
        currentPointRef.current,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
        spiralRef.current.active,
        spiralRef.current.angle,
        isDrawingLine,
        sample.isSoundActive || isAnalyzing,
        customNextOriginRef.current,
        getNextOriginPreview()
      );

      if (nowMs - lastUiSyncMsRef.current >= 40) {
        lastUiSyncMsRef.current = nowMs;
        setTelemetry({
          isListening: true,
          isSoundActive: sample.isSoundActive,
          phase,
          db: sample.db,
          noiseFloorDb: sample.noiseFloorDb,
          volumeNorm: sample.volumeNorm,
          lightness: sample.lightness,
          pitchHz: sample.pitchHz,
          hue: sample.hue,
          activeWord: activeWordRef.current,
          activeWordCategory: activeWordCategoryRef.current,
          lastSpeechDurationSec: lastSpeechDurationSecRef.current,
          travelDx: travelDirRef.current.dx,
          travelDy: travelDirRef.current.dy,
          isSpiraling:
            activeStrokeRef.current?.mode === 'spiral' || pendingModeRef.current === 'spiral',
          lineCount: lineCountRef.current,
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    },
    [drawOverlayReticle, enqueueCompletedUtterance, getNextOriginPreview]
  );

  const stopMicrophone = useCallback(() => {
    sessionTokenRef.current += 1;
    pendingAnalysisCountRef.current = 0;
    strokeQueueRef.current = [];
    activeStrokeRef.current = null;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyzerRef.current?.stop();
    currentPointRef.current = null;
    spiralRef.current.active = false;
    lastFrameMsRef.current = 0;
    setIsListening(false);
    setTelemetry((prev) => ({
      ...prev,
      isListening: false,
      isSoundActive: false,
      phase: 'idle',
      isSpiraling: false,
    }));
    drawOverlayReticle(
      null,
      travelDirRef.current.dx,
      travelDirRef.current.dy,
      false,
      0,
      false,
      false,
      customNextOriginRef.current,
      null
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
      sessionTokenRef.current += 1;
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

    sessionTokenRef.current += 1;
    pendingAnalysisCountRef.current = 0;
    strokeQueueRef.current = [];
    activeStrokeRef.current = null;

    clearPaintingCanvas(ctx);
    lineCountRef.current = 0;
    currentPointRef.current = null;
    lastEndPointRef.current = null;
    lastDirUsedRef.current = { dx: 1, dy: 0 };
    customNextOriginRef.current = null;
    spiralRef.current.active = false;
    pendingModeRef.current = 'linear';
    travelDirRef.current = { dx: 1, dy: 0 };
    activeWordRef.current = '';
    activeWordCategoryRef.current = 'none';
    lastSpeechDurationSecRef.current = 0;
    drawOverlayReticle(null, 1, 0, false, 0, false, false, null, null);
    setTelemetry((prev) => ({
      ...prev,
      phase: 'idle',
      activeWord: '',
      activeWordCategory: 'none',
      lastSpeechDurationSec: 0,
      travelDx: 1,
      travelDy: 0,
      isSpiraling: false,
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
    if (activeStrokeRef.current === null) {
      drawOverlayReticle(
        null,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
        false,
        0,
        false,
        false,
        customNextOriginRef.current,
        null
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
              Speak a Hebrew word and pause — the line draws to match your speech duration, starting 5 px ahead each time.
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
                      Finish speaking a Hebrew word to steer direction, match line length to speech
                      duration, and paint with pitch and volume.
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

        {/* Full Phonetic & Semantic Mapping Reference */}
        <MappingGuide />
      </main>
    </div>
  );
}
