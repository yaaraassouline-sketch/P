import { Download, Mic, MicOff, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CompletedSound, VoiceAnalyzer } from './audio/voiceAnalyzer';
import {
  ACCURACY_THRESHOLD_PCT,
  DEFAULT_LINE_WIDTH_PX,
  NOTE_MAP,
  NoteDirectionId,
  STROKE_LIGHTNESS_PCT,
  StrokePhase,
  StrokeSample,
  VoiceTelemetry,
  syllablesToHue,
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
  widthPx: DEFAULT_LINE_WIDTH_PX,
  pitchHz: NOTE_MAP['A'].baseA4RefHz,
  noteId: 'A',
  targetHz: NOTE_MAP['A'].baseA4RefHz,
  detectedOctave: 4,
  scaleSemitonesFromA: 0,
  centsOff: 0,
  accuracyPct: 0,
  isPitchAccurate: false,
  liveNoteSequence: [],
  syllableCount: 0,
  hue: 6,
  syllableColorName: 'Red',
  lastSoundDurationSec: 0,
  lastAttemptAccepted: null,
  lastAttemptAccuracyPct: 0,
  lastAttemptNotes: ['A'],
  travelDx: 0,
  travelDy: -1,
  lineCount: 0,
};

interface StrokeSegmentJob {
  noteId: NoteDirectionId;
  dx: number;
  dy: number;
  lengthPx: number;
  samples: StrokeSample[];
}

interface StrokeJob {
  totalLengthPx: number;
  durationSec: number;
  syllableCount: number;
  hue: number;
  segments: StrokeSegmentJob[];
}

interface ActiveStrokeState extends StrokeJob {
  drawnPx: number;
  segmentIdx: number;
  segmentDrawnPx: number;
}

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
  const lastDirUsedRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: -1 });
  const travelDirRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: -1 });
  const lastSoundDurationSecRef = useRef<number>(0);
  const lastSyllableCountRef = useRef<number>(0);
  const lastAttemptAcceptedRef = useRef<boolean | null>(null);
  const lastAttemptAccuracyPctRef = useRef<number>(0);
  const lastAttemptNotesRef = useRef<NoteDirectionId[]>(['A']);

  const customNextOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastFrameMsRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);

  const strokeQueueRef = useRef<StrokeJob[]>([]);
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
      isDrawing: boolean,
      isListeningSound: boolean,
      isPitchAccurate: boolean,
      previewDx: number,
      previewDy: number,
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
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.55)';
        oCtx.lineWidth = 2;
        oCtx.beginPath();
        oCtx.arc(point.x, point.y, Math.max(6, point.radius + 4), 0, Math.PI * 2);
        oCtx.stroke();

        const arrowDist = Math.max(18, point.radius + 16);
        const ax = point.x + travelDx * arrowDist;
        const ay = point.y + travelDy * arrowDist;
        oCtx.beginPath();
        oCtx.moveTo(
          point.x + travelDx * (point.radius + 4),
          point.y + travelDy * (point.radius + 4)
        );
        oCtx.lineTo(ax, ay);
        oCtx.strokeStyle = 'rgba(24, 24, 27, 0.75)';
        oCtx.lineWidth = 2.5;
        oCtx.stroke();
        oCtx.restore();
      } else if (isListeningSound && standbyOrigin) {
        oCtx.save();
        oCtx.strokeStyle = isPitchAccurate
          ? 'rgba(5, 150, 105, 0.85)'
          : 'rgba(217, 119, 6, 0.65)';
        oCtx.lineWidth = isPitchAccurate ? 2.25 : 1.75;
        if (!isPitchAccurate) {
          oCtx.setLineDash([4, 3]);
        }
        oCtx.beginPath();
        oCtx.arc(standbyOrigin.x, standbyOrigin.y, 10, 0, Math.PI * 2);
        oCtx.stroke();

        oCtx.setLineDash([]);
        oCtx.beginPath();
        oCtx.moveTo(standbyOrigin.x + previewDx * 10, standbyOrigin.y + previewDy * 10);
        oCtx.lineTo(standbyOrigin.x + previewDx * 24, standbyOrigin.y + previewDy * 24);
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

  const enqueueCompletedSound = useCallback((completed: CompletedSound) => {
    lastAttemptAcceptedRef.current = completed.accepted;
    lastAttemptAccuracyPctRef.current = completed.peakAccuracyPct;
    lastAttemptNotesRef.current = completed.noteSequence;

    if (!completed.accepted || completed.segments.length === 0) {
      return;
    }

    lastSoundDurationSecRef.current = completed.durationSec;
    lastSyllableCountRef.current = completed.syllableCount;

    const segments: StrokeSegmentJob[] = completed.segments.map((seg) => ({
      noteId: seg.noteId,
      dx: seg.dx,
      dy: seg.dy,
      lengthPx: Math.max(10, seg.durationSec * speedRef.current),
      samples: seg.samples,
    }));

    const totalLengthPx = segments.reduce((sum, seg) => sum + seg.lengthPx, 0);

    strokeQueueRef.current.push({
      totalLengthPx,
      durationSec: completed.durationSec,
      syllableCount: completed.syllableCount,
      hue: completed.hue,
      segments,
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

      // 1. Analyze vocal input, buffering sequential notes until phrase completes
      const sample = analyzer.analyze(nowMs);
      if (sample.justEndedLine && sample.completedSound) {
        enqueueCompletedSound(sample.completedSound);
      }

      // 2. Start next completed phrase's multi-direction stroke once idle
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

        const firstSeg = job.segments[0];
        travelDirRef.current = { dx: firstSeg.dx, dy: firstSeg.dy };
        lastDirUsedRef.current = { dx: firstSeg.dx, dy: firstSeg.dy };

        const firstSample = firstSeg.samples[0] ?? {
          hue: job.hue,
          widthPx: DEFAULT_LINE_WIDTH_PX,
        };
        const startColor = `hsl(${firstSample.hue}, 86%, ${STROKE_LIGHTNESS_PCT}%)`;
        const startPoint: StrokePoint = {
          x: origin.x,
          y: origin.y,
          radius: Math.max(0.5, firstSample.widthPx / 2),
          color: startColor,
        };
        drawBrushCap(ctx, startPoint.x, startPoint.y, startPoint.radius, startPoint.color);
        currentPointRef.current = startPoint;
        lastEndPointRef.current = { x: startPoint.x, y: startPoint.y };

        activeStrokeRef.current = {
          ...job,
          drawnPx: 0,
          segmentIdx: 0,
          segmentDrawnPx: 0,
        };
      }

      // 3. Draw connected note sequence, turning smoothly into each note's direction
      if (activeStrokeRef.current && currentPointRef.current) {
        const active = activeStrokeRef.current;
        const remainingTotalPx = active.totalLengthPx - active.drawnPx;
        const drawRatePxPerSec = Math.max(
          speedRef.current * 2.4,
          active.totalLengthPx / 0.55
        );
        let remainingThisFrame = Math.min(remainingTotalPx, drawRatePxPerSec * deltaSec);
        let guard = 0;

        while (remainingThisFrame > 0.01 && guard < 128) {
          guard += 1;
          const curr = currentPointRef.current;
          if (!curr) break;

          while (
            active.segmentIdx < active.segments.length - 1 &&
            active.segmentDrawnPx >= active.segments[active.segmentIdx].lengthPx - 0.01
          ) {
            active.segmentIdx += 1;
            active.segmentDrawnPx = 0;
            const nextSeg = active.segments[active.segmentIdx];
            travelDirRef.current = { dx: nextSeg.dx, dy: nextSeg.dy };
          }

          const seg = active.segments[active.segmentIdx];
          const segRemaining = Math.max(0.1, seg.lengthPx - active.segmentDrawnPx);
          const step =
            active.segmentIdx < active.segments.length - 1
              ? Math.min(3.5, remainingThisFrame, segRemaining)
              : Math.min(3.5, remainingThisFrame);

          remainingThisFrame -= step;
          active.drawnPx += step;
          active.segmentDrawnPx += step;

          const segProgress = Math.min(1, active.segmentDrawnPx / Math.max(1, seg.lengthPx));
          const sampleIdx = Math.min(
            seg.samples.length - 1,
            Math.floor(segProgress * seg.samples.length)
          );
          const s = seg.samples[sampleIdx] ?? {
            hue: active.hue,
            widthPx: DEFAULT_LINE_WIDTH_PX,
          };
          const segColor = `hsl(${s.hue}, 86%, ${STROKE_LIGHTNESS_PCT}%)`;
          const segRadius = Math.max(0.5, s.widthPx / 2);

          let { dx, dy } = travelDirRef.current;
          let nextX = curr.x + dx * step;
          let nextY = curr.y + dy * step;

          const hitLeft = nextX <= EDGE_PAD && dx < -0.01;
          const hitRight = nextX >= CANVAS_WIDTH - EDGE_PAD && dx > 0.01;
          const hitTop = nextY <= EDGE_PAD && dy < -0.01;
          const hitBottom = nextY >= CANVAS_HEIGHT - EDGE_PAD && dy > 0.01;

          if (hitLeft || hitRight || hitTop || hitBottom) {
            const clamped = clampPoint(nextX, nextY);
            nextX = clamped.x;
            nextY = clamped.y;

            const hitsWall = (candDx: number, candDy: number) =>
              (nextX <= EDGE_PAD && candDx < -0.01) ||
              (nextX >= CANVAS_WIDTH - EDGE_PAD && candDx > 0.01) ||
              (nextY <= EDGE_PAD && candDy < -0.01) ||
              (nextY >= CANVAS_HEIGHT - EDGE_PAD && candDy > 0.01);

            const cwDx = -dy;
            const cwDy = dx;
            const ccwDx = dy;
            const ccwDy = -dx;

            if (!hitsWall(cwDx, cwDy)) {
              dx = cwDx;
              dy = cwDy;
            } else if (!hitsWall(ccwDx, ccwDy)) {
              dx = ccwDx;
              dy = ccwDy;
            } else {
              dx = -dx;
              dy = -dy;
            }
            travelDirRef.current = { dx, dy };
          }
          lastDirUsedRef.current = { dx, dy };

          const nextPoint: StrokePoint = {
            x: nextX,
            y: nextY,
            radius: segRadius,
            color: segColor,
          };

          drawVariableSegment(ctx, curr, nextPoint);
          currentPointRef.current = nextPoint;
          lastEndPointRef.current = { x: nextPoint.x, y: nextPoint.y };
        }

        if (active.drawnPx >= active.totalLengthPx - 0.05) {
          currentPointRef.current = null;
          activeStrokeRef.current = null;
        }
      }

      const isDrawingLine = activeStrokeRef.current !== null;
      const phase: StrokePhase = isDrawingLine
        ? 'drawing'
        : sample.isSoundActive
          ? 'listening_sound'
          : 'idle';

      const previewSpec = NOTE_MAP[sample.noteId];
      drawOverlayReticle(
        currentPointRef.current,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
        isDrawingLine,
        sample.isSoundActive,
        sample.isPitchAccurate,
        previewSpec.dx,
        previewSpec.dy,
        customNextOriginRef.current,
        getNextOriginPreview()
      );

      if (nowMs - lastUiSyncMsRef.current >= 40) {
        lastUiSyncMsRef.current = nowMs;
        const activeWidthPx =
          isDrawingLine && currentPointRef.current
            ? currentPointRef.current.radius * 2
            : sample.isSoundActive
              ? sample.widthPx
              : DEFAULT_LINE_WIDTH_PX;
        const displaySyllables = sample.isSoundActive
          ? sample.syllableCount
          : isDrawingLine && activeStrokeRef.current
            ? activeStrokeRef.current.syllableCount
            : lastSyllableCountRef.current;
        const displayHueInfo = syllablesToHue(Math.max(1, displaySyllables));
        const activeDrawingNoteId =
          isDrawingLine && activeStrokeRef.current
            ? activeStrokeRef.current.segments[activeStrokeRef.current.segmentIdx]?.noteId ??
              sample.noteId
            : sample.noteId;

        setTelemetry({
          isListening: true,
          isSoundActive: sample.isSoundActive,
          phase,
          db: sample.db,
          noiseFloorDb: sample.noiseFloorDb,
          volumeNorm: sample.volumeNorm,
          widthPx: activeWidthPx,
          pitchHz: sample.pitchHz,
          noteId: activeDrawingNoteId,
          targetHz: sample.targetHz,
          detectedOctave: sample.detectedOctave,
          scaleSemitonesFromA: sample.scaleSemitonesFromA,
          centsOff: sample.centsOff,
          accuracyPct: sample.accuracyPct,
          isPitchAccurate: sample.isPitchAccurate,
          liveNoteSequence: sample.liveNoteSequence,
          syllableCount: displaySyllables,
          hue: displayHueInfo.hue,
          syllableColorName: displayHueInfo.colorName,
          lastSoundDurationSec: lastSoundDurationSecRef.current,
          lastAttemptAccepted: lastAttemptAcceptedRef.current,
          lastAttemptAccuracyPct: lastAttemptAccuracyPctRef.current,
          lastAttemptNotes: lastAttemptNotesRef.current,
          travelDx: travelDirRef.current.dx,
          travelDy: travelDirRef.current.dy,
          lineCount: lineCountRef.current,
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    },
    [drawOverlayReticle, enqueueCompletedSound, getNextOriginPreview]
  );

  const stopMicrophone = useCallback(() => {
    strokeQueueRef.current = [];
    activeStrokeRef.current = null;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyzerRef.current?.stop();
    currentPointRef.current = null;
    lastFrameMsRef.current = 0;
    setIsListening(false);
    setTelemetry((prev) => ({
      ...prev,
      isListening: false,
      isSoundActive: false,
      phase: 'idle',
      accuracyPct: 0,
      isPitchAccurate: false,
      liveNoteSequence: [],
      widthPx: DEFAULT_LINE_WIDTH_PX,
    }));
    drawOverlayReticle(
      null,
      travelDirRef.current.dx,
      travelDirRef.current.dy,
      false,
      false,
      false,
      travelDirRef.current.dx,
      travelDirRef.current.dy,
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

    strokeQueueRef.current = [];
    activeStrokeRef.current = null;
    clearPaintingCanvas(ctx);
    lineCountRef.current = 0;
    currentPointRef.current = null;
    lastEndPointRef.current = null;
    lastDirUsedRef.current = { dx: 0, dy: -1 };
    customNextOriginRef.current = null;
    travelDirRef.current = { dx: 0, dy: -1 };
    lastSoundDurationSecRef.current = 0;
    lastSyllableCountRef.current = 0;
    lastAttemptAcceptedRef.current = null;
    lastAttemptAccuracyPctRef.current = 0;
    lastAttemptNotesRef.current = ['A'];
    drawOverlayReticle(null, 0, -1, false, false, false, 0, -1, null, null);
    setTelemetry((prev) => ({
      ...prev,
      phase: 'idle',
      liveNoteSequence: [],
      syllableCount: 0,
      hue: 6,
      syllableColorName: 'Red',
      lastSoundDurationSec: 0,
      lastAttemptAccepted: null,
      lastAttemptAccuracyPct: 0,
      lastAttemptNotes: ['A'],
      travelDx: 0,
      travelDy: -1,
      widthPx: DEFAULT_LINE_WIDTH_PX,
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
        false,
        false,
        travelDirRef.current.dx,
        travelDirRef.current.dy,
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
              Pitch & Hue Guide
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
              Sing single notes or note sequences (A–E, any octave) at {ACCURACY_THRESHOLD_PCT}%+ accuracy, vary syllables for hue, and pause to draw.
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
                      Sing notes A–E (any octave) inside the {ACCURACY_THRESHOLD_PCT}%+ zone—string
                      multiple notes together to bend the line, use syllables for color, and pause to paint.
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

          {/* Right Deck: Live Acoustic Telemetry & Pitch Scale */}
          <AcousticInspector
            telemetry={telemetry}
            gateDb={gateDb}
            onGateDbChange={handleGateDbChange}
            speedPxPerSec={speedPxPerSec}
            onSpeedChange={setSpeedPxPerSec}
          />
        </div>

        {/* Full Musical Note & Syllable Hue Reference */}
        <MappingGuide />
      </main>
    </div>
  );
}
