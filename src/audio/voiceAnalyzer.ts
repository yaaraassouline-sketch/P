import {
  CompletedNoteSegment,
  DEFAULT_LINE_WIDTH_PX,
  NOTE_MAP,
  NoteDirectionId,
  matchMusicalNote,
  syllablesToHue,
  volumeToWidthPx,
} from './voiceMappings';

interface RecordedNoteFrame {
  widthPx: number;
  noteId: NoteDirectionId;
  accuracyPct: number;
  isAccurate: boolean;
  timestampMs: number;
}

export interface CompletedSound {
  accepted: boolean;
  segments: CompletedNoteSegment[];
  noteSequence: NoteDirectionId[];
  peakAccuracyPct: number;
  syllableCount: number;
  hue: number;
  durationSec: number;
}

export interface AnalyzerSample {
  isSoundActive: boolean;
  justStartedLine: boolean;
  justEndedLine: boolean;
  completedSound: CompletedSound | null;
  db: number;
  noiseFloorDb: number;
  volumeNorm: number;
  widthPx: number;
  pitchHz: number;
  noteId: NoteDirectionId;
  targetHz: number;
  detectedOctave: number;
  scaleSemitonesFromA: number;
  centsOff: number;
  accuracyPct: number;
  isPitchAccurate: boolean;
  liveNoteSequence: NoteDirectionId[];
  syllableCount: number;
  hue: number;
  syllableColorName: string;
}

const MIN_YIN_HZ = 82; // E2
const MAX_YIN_HZ = 900; // A5
const MIN_SEGMENT_FRAMES = 3;
const MIN_SEGMENT_SPAN_MS = 55;

export class VoiceAnalyzer {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;

  private timeData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private freqDbData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private yinBuffer: Float32Array = new Float32Array(0);

  private gateDb = -44;
  // Wait 460 ms of silence after vocal activity before concluding the phrase finished
  private silenceHoldMs = 460;
  private minInterSyllableMs = 110;

  private isSoundActive = false;
  private soundStartMs = 0;
  private lastSoundTimeMs = 0;
  private consecutiveVocalFrames = 0;
  private silentFramesSinceSyllable = 0;

  // Syllable detection -> Hue
  private syllableCount = 0;
  private lastSyllableTimeMs = 0;
  private syllablePeakDb = -60;
  private syllableDipDb = -60;
  private sawEnvelopeDip = false;
  private sawGapDip = false;

  private smoothedDb = -60;
  private noiseFloorDb = -58;
  private calibrationFrames = 0;
  private smoothedPitchHz = 261.63; // C4 default
  private pitchHistory: number[] = [];

  private recordedFrames: RecordedNoteFrame[] = [];
  private liveCandidateNoteId: NoteDirectionId | null = null;
  private liveCandidateCount = 0;
  private liveNoteSequence: NoteDirectionId[] = [];

  async start(): Promise<void> {
    if (this.audioCtx && this.stream) {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      return;
    }

    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioContextClass();
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.35;

    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);

    this.timeData = new Float32Array(this.analyser.fftSize);
    this.freqDbData = new Float32Array(this.analyser.frequencyBinCount);
    this.yinBuffer = new Float32Array(Math.floor(this.analyser.fftSize / 2));

    this.resetTracking();
  }

  stop(): void {
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.resetTracking();
  }

  private resetTracking(): void {
    this.isSoundActive = false;
    this.soundStartMs = 0;
    this.lastSoundTimeMs = 0;
    this.consecutiveVocalFrames = 0;
    this.silentFramesSinceSyllable = 0;
    this.syllableCount = 0;
    this.lastSyllableTimeMs = 0;
    this.syllablePeakDb = -60;
    this.syllableDipDb = -60;
    this.sawEnvelopeDip = false;
    this.sawGapDip = false;
    this.smoothedDb = -60;
    this.noiseFloorDb = -58;
    this.calibrationFrames = 0;
    this.smoothedPitchHz = 261.63;
    this.pitchHistory = [];
    this.recordedFrames = [];
    this.liveCandidateNoteId = null;
    this.liveCandidateCount = 0;
    this.liveNoteSequence = [];
  }

  setGateDb(gateDb: number): void {
    this.gateDb = Math.max(-62, Math.min(-18, gateDb));
  }

  getGateDb(): number {
    return this.gateDb;
  }

  isRunning(): boolean {
    return this.audioCtx !== null && this.analyser !== null;
  }

  analyze(nowMs: number): AnalyzerSample {
    if (!this.analyser || !this.audioCtx) {
      const match = matchMusicalNote(this.smoothedPitchHz);
      const hueInfo = syllablesToHue(1);
      return {
        isSoundActive: false,
        justStartedLine: false,
        justEndedLine: false,
        completedSound: null,
        db: -60,
        noiseFloorDb: this.noiseFloorDb,
        volumeNorm: 0,
        widthPx: DEFAULT_LINE_WIDTH_PX,
        pitchHz: this.smoothedPitchHz,
        noteId: match.note.id,
        targetHz: match.targetHzInOctave,
        detectedOctave: match.detectedOctave,
        scaleSemitonesFromA: match.scaleSemitonesFromA,
        centsOff: match.centsOff,
        accuracyPct: 0,
        isPitchAccurate: false,
        liveNoteSequence: [],
        syllableCount: 0,
        hue: hueInfo.hue,
        syllableColorName: hueInfo.colorName,
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeData);
    this.analyser.getFloatFrequencyData(this.freqDbData);

    const sampleRate = this.audioCtx.sampleRate;
    const n = this.timeData.length;

    // 1. RMS -> dBFS and Zero-Crossing Rate
    let sumSq = 0;
    let zeroCrossings = 0;
    let prevSample = this.timeData[0];
    for (let i = 0; i < n; i++) {
      const s = this.timeData[i];
      sumSq += s * s;
      if (i > 0 && ((prevSample >= 0 && s < 0) || (prevSample < 0 && s >= 0))) {
        zeroCrossings++;
      }
      prevSample = s;
    }
    const rms = Math.sqrt(sumSq / n);
    const rawDb = 20 * Math.log10(Math.max(rms, 1e-6));
    const zcr = zeroCrossings / n;

    // 2. Spectral band isolation (ignore <95 Hz mains/room rumble)
    const binHz = sampleRate / this.analyser.fftSize;
    const spectral = this.computeSpectralFeatures(binHz);
    const effectiveVocalDb = rawDb + 10 * Math.log10(Math.max(1e-4, spectral.vocalShare));

    const dbAlpha = effectiveVocalDb > this.smoothedDb ? 0.52 : 0.28;
    this.smoothedDb = this.smoothedDb + (effectiveVocalDb - this.smoothedDb) * dbAlpha;

    // 3. Pitch detection via YIN across E2..A5 (82..900 Hz)
    const pitchResult = this.detectPitchYIN(sampleRate);
    const isPitchedVoice =
      pitchResult.confidence >= 0.54 &&
      pitchResult.hz >= MIN_YIN_HZ &&
      pitchResult.hz <= MAX_YIN_HZ &&
      spectral.voicedBandRatio >= 0.26 &&
      spectral.flatness < 0.45;

    // 4. Adaptive ambient noise floor tracking
    this.calibrationFrames++;
    if (this.calibrationFrames <= 10 && !isPitchedVoice) {
      this.noiseFloorDb =
        this.calibrationFrames === 1
          ? effectiveVocalDb
          : this.noiseFloorDb + (effectiveVocalDb - this.noiseFloorDb) * 0.35;
    } else if (!isPitchedVoice) {
      if (effectiveVocalDb < this.noiseFloorDb) {
        this.noiseFloorDb += (effectiveVocalDb - this.noiseFloorDb) * 0.12;
      } else if (effectiveVocalDb < this.noiseFloorDb + 9 && !this.isSoundActive) {
        this.noiseFloorDb += (effectiveVocalDb - this.noiseFloorDb) * 0.03;
      }
    }
    this.noiseFloorDb = Math.max(-75, Math.min(-24, this.noiseFloorDb));

    // 5. Vocal activity + Syllable counter
    const voicedThreshold = Math.max(this.gateDb, this.noiseFloorDb + 4.5);
    const consonantThreshold = Math.max(this.gateDb + 4, this.noiseFloorDb + 8.5);
    const isPitchedFrame = isPitchedVoice && effectiveVocalDb >= voicedThreshold;
    const isSyllableArticulation =
      this.isSoundActive &&
      effectiveVocalDb >= consonantThreshold &&
      spectral.vocalShare >= 0.6 &&
      (spectral.rBand3 + spectral.rBand4 > 0.28 || zcr > 0.15);

    const isVocalActivity = isPitchedFrame || isSyllableArticulation;

    let justStartedLine = false;
    let justEndedLine = false;
    let completedSound: CompletedSound | null = null;

    if (isVocalActivity) {
      this.lastSoundTimeMs = nowMs;
      this.consecutiveVocalFrames++;
      const strongVocalStart = isPitchedFrame && effectiveVocalDb >= voicedThreshold + 5;

      if (
        !this.isSoundActive &&
        isPitchedFrame &&
        this.calibrationFrames > 6 &&
        (this.consecutiveVocalFrames >= 2 || strongVocalStart)
      ) {
        this.isSoundActive = true;
        this.soundStartMs = nowMs;
        justStartedLine = true;
        this.syllableCount = 1;
        this.lastSyllableTimeMs = nowMs;
        this.syllablePeakDb = effectiveVocalDb;
        this.syllableDipDb = effectiveVocalDb;
        this.sawEnvelopeDip = false;
        this.sawGapDip = false;
        this.silentFramesSinceSyllable = 0;
        this.recordedFrames = [];
        this.liveCandidateNoteId = null;
        this.liveCandidateCount = 0;
        this.liveNoteSequence = [];
        this.smoothedPitchHz = pitchResult.hz;
        this.pitchHistory = [pitchResult.hz];
      } else if (this.isSoundActive) {
        if (effectiveVocalDb > this.syllablePeakDb) {
          this.syllablePeakDb = effectiveVocalDb;
        }

        if (this.syllablePeakDb - effectiveVocalDb >= 4.0) {
          this.sawEnvelopeDip = true;
          if (effectiveVocalDb < this.syllableDipDb) {
            this.syllableDipDb = effectiveVocalDb;
          }
        } else if (!this.sawEnvelopeDip) {
          this.syllableDipDb = effectiveVocalDb;
        }

        const reboundedFromEnvelope =
          this.sawEnvelopeDip && effectiveVocalDb >= this.syllableDipDb + 3.2;
        const reboundedFromGap = this.sawGapDip;

        if (
          (reboundedFromGap || reboundedFromEnvelope) &&
          nowMs - this.lastSyllableTimeMs >= this.minInterSyllableMs
        ) {
          this.syllableCount += 1;
          this.lastSyllableTimeMs = nowMs;
          this.syllablePeakDb = effectiveVocalDb;
          this.syllableDipDb = effectiveVocalDb;
          this.sawEnvelopeDip = false;
          this.sawGapDip = false;
          this.silentFramesSinceSyllable = 0;
        }

        this.silentFramesSinceSyllable = 0;
      }
    } else {
      this.consecutiveVocalFrames = 0;

      if (this.isSoundActive) {
        this.silentFramesSinceSyllable++;
        if (this.silentFramesSinceSyllable >= 2) {
          this.sawGapDip = true;
        }
        if (nowMs - this.lastSoundTimeMs >= this.silenceHoldMs) {
          this.isSoundActive = false;
          justEndedLine = true;
          this.sawGapDip = false;
          this.sawEnvelopeDip = false;
          this.silentFramesSinceSyllable = 0;
        }
      }
    }

    const activeFloor = Math.max(this.gateDb, this.noiseFloorDb + 3.5);
    const maxDb = Math.min(-4, activeFloor + 32);
    const volumeNorm = this.isSoundActive
      ? Math.max(0, Math.min(1, (this.smoothedDb - activeFloor) / Math.max(12, maxDb - activeFloor)))
      : 0;
    const widthPx = volumeToWidthPx(volumeNorm);

    // 6. Pitch smoothing: gentle stability on steady notes, fast snap on intentional note changes
    if (isPitchedFrame && pitchResult.hz > 0 && !justStartedLine) {
      this.pitchHistory.push(pitchResult.hz);
      if (this.pitchHistory.length > 3) {
        this.pitchHistory.shift();
      }
      const sorted = [...this.pitchHistory].sort((a, b) => a - b);
      const medianHz = sorted[Math.floor(sorted.length / 2)];
      const jumpCents = Math.abs(1200 * Math.log2(medianHz / Math.max(40, this.smoothedPitchHz)));
      const blend = jumpCents > 35 ? 0.85 : 0.38;
      this.smoothedPitchHz += (medianHz - this.smoothedPitchHz) * blend;
      this.smoothedPitchHz = Math.max(MIN_YIN_HZ, Math.min(MAX_YIN_HZ, this.smoothedPitchHz));
    }

    const noteMatch = matchMusicalNote(this.smoothedPitchHz);
    const hueInfo = syllablesToHue(Math.max(1, this.syllableCount));

    if (this.isSoundActive && isPitchedFrame) {
      this.recordedFrames.push({
        widthPx,
        noteId: noteMatch.note.id,
        accuracyPct: noteMatch.accuracyPct,
        isAccurate: noteMatch.isAccurate,
        timestampMs: nowMs,
      });

      if (noteMatch.isAccurate) {
        if (this.liveCandidateNoteId === noteMatch.note.id) {
          this.liveCandidateCount += 1;
        } else {
          this.liveCandidateNoteId = noteMatch.note.id;
          this.liveCandidateCount = 1;
        }
        if (
          this.liveCandidateCount >= MIN_SEGMENT_FRAMES &&
          this.liveNoteSequence[this.liveNoteSequence.length - 1] !== noteMatch.note.id
        ) {
          this.liveNoteSequence.push(noteMatch.note.id);
        }
      }
    }

    if (justEndedLine) {
      completedSound = this.finalizeSound(Math.max(1, this.syllableCount), hueInfo.hue);
      this.recordedFrames = [];
      this.liveCandidateNoteId = null;
      this.liveCandidateCount = 0;
      this.liveNoteSequence = [];
    }

    return {
      isSoundActive: this.isSoundActive,
      justStartedLine,
      justEndedLine,
      completedSound,
      db: this.smoothedDb,
      noiseFloorDb: this.noiseFloorDb,
      volumeNorm,
      widthPx,
      pitchHz: this.smoothedPitchHz,
      noteId: noteMatch.note.id,
      targetHz: noteMatch.targetHzInOctave,
      detectedOctave: noteMatch.detectedOctave,
      scaleSemitonesFromA: noteMatch.scaleSemitonesFromA,
      centsOff: noteMatch.centsOff,
      accuracyPct: isPitchedFrame || this.isSoundActive ? noteMatch.accuracyPct : 0,
      isPitchAccurate: (isPitchedFrame || this.isSoundActive) && noteMatch.isAccurate,
      liveNoteSequence: [...this.liveNoteSequence],
      syllableCount: this.syllableCount,
      hue: hueInfo.hue,
      syllableColorName: hueInfo.colorName,
    };
  }

  private finalizeSound(syllableCount: number, syllableHue: number): CompletedSound {
    const frames = this.recordedFrames;
    const activeDurationMs = Math.max(140, this.lastSoundTimeMs - this.soundStartMs);

    if (frames.length === 0) {
      return {
        accepted: false,
        segments: [],
        noteSequence: ['A'],
        peakAccuracyPct: 0,
        syllableCount,
        hue: syllableHue,
        durationSec: Number((activeDurationMs / 1000).toFixed(2)),
      };
    }

    // Track overall peak/dominant note for helpful rejection feedback if nothing hits 95%
    let overallPeakAcc = 0;
    const totalCounts = new Map<NoteDirectionId, number>();
    for (const f of frames) {
      if (f.accuracyPct > overallPeakAcc) {
        overallPeakAcc = f.accuracyPct;
      }
      totalCounts.set(f.noteId, (totalCounts.get(f.noteId) ?? 0) + 1);
    }

    let dominantNoteId: NoteDirectionId = frames[0].noteId;
    let dominantCount = -1;
    for (const [id, count] of totalCounts.entries()) {
      if (count > dominantCount) {
        dominantCount = count;
        dominantNoteId = id;
      }
    }

    // 1. Group contiguous 95%+ accurate frames into sequential note runs
    const accurateFrames = frames.filter((f) => f.isAccurate);
    const rawRuns: { noteId: NoteDirectionId; frames: RecordedNoteFrame[] }[] = [];

    for (const frame of accurateFrames) {
      const lastRun = rawRuns[rawRuns.length - 1];
      if (lastRun && lastRun.noteId === frame.noteId) {
        lastRun.frames.push(frame);
      } else {
        rawRuns.push({ noteId: frame.noteId, frames: [frame] });
      }
    }

    // 2. Reject 1-2 frame pitch sweep artifacts, then merge adjacent identical notes
    const stableRuns: { noteId: NoteDirectionId; frames: RecordedNoteFrame[] }[] = [];
    for (const run of rawRuns) {
      const spanMs =
        run.frames.length >= 2
          ? run.frames[run.frames.length - 1].timestampMs - run.frames[0].timestampMs
          : 0;
      if (run.frames.length < MIN_SEGMENT_FRAMES || spanMs < MIN_SEGMENT_SPAN_MS) {
        continue;
      }
      const prev = stableRuns[stableRuns.length - 1];
      if (prev && prev.noteId === run.noteId) {
        prev.frames.push(...run.frames);
      } else {
        stableRuns.push({ noteId: run.noteId, frames: [...run.frames] });
      }
    }

    if (stableRuns.length === 0) {
      return {
        accepted: false,
        segments: [],
        noteSequence: [dominantNoteId],
        peakAccuracyPct: overallPeakAcc,
        syllableCount,
        hue: syllableHue,
        durationSec: Number((activeDurationMs / 1000).toFixed(2)),
      };
    }

    // 3. Build sequential directional stroke segments preserving each note's held duration & width contour
    const segments: CompletedNoteSegment[] = stableRuns.map((run, idx) => {
      const spec = NOTE_MAP[run.noteId];
      const firstTs = run.frames[0].timestampMs;
      const lastTs = run.frames[run.frames.length - 1].timestampMs;
      const nextFirstTs =
        idx < stableRuns.length - 1 ? stableRuns[idx + 1].frames[0].timestampMs : null;

      // Include small legato transition gap (<140ms) up to next note so phrases sum naturally
      const gapToNext =
        nextFirstTs !== null && nextFirstTs - lastTs <= 140 ? nextFirstTs - lastTs : 18;
      const segMs = Math.max(120, lastTs - firstTs + gapToNext);

      return {
        noteId: run.noteId,
        dx: spec.dx,
        dy: spec.dy,
        durationSec: Number((segMs / 1000).toFixed(2)),
        samples: run.frames.map((f) => ({
          hue: syllableHue,
          widthPx: f.widthPx,
        })),
      };
    });

    // If single segment matches >= 70% of active frames, align duration to active sound length
    if (segments.length === 1 && stableRuns[0].frames.length / frames.length >= 0.7) {
      segments[0].durationSec = Number((activeDurationMs / 1000).toFixed(2));
    }

    const totalDurationSec = Number(
      segments.reduce((sum, seg) => sum + seg.durationSec, 0).toFixed(2)
    );
    const acceptedPeakAcc = stableRuns.reduce(
      (maxAcc, run) =>
        run.frames.reduce((acc, f) => Math.max(acc, f.accuracyPct), maxAcc),
      0
    );

    return {
      accepted: true,
      segments,
      noteSequence: segments.map((s) => s.noteId),
      peakAccuracyPct: acceptedPeakAcc,
      syllableCount,
      hue: syllableHue,
      durationSec: totalDurationSec,
    };
  }

  private detectPitchYIN(sampleRate: number): { hz: number; confidence: number } {
    const bufferSize = this.timeData.length;
    const halfSize = Math.floor(bufferSize / 2);
    const minLag = Math.max(2, Math.floor(sampleRate / MAX_YIN_HZ));
    const maxLag = Math.min(halfSize - 2, Math.ceil(sampleRate / MIN_YIN_HZ));

    const diff = this.yinBuffer;
    diff[0] = 0;
    for (let tau = minLag; tau <= maxLag; tau++) {
      let sum = 0;
      for (let i = 0; i < halfSize; i += 2) {
        const delta = this.timeData[i] - this.timeData[i + tau];
        sum += delta * delta;
      }
      diff[tau] = sum;
    }

    let runningSum = 0;
    let bestTau = -1;
    let minVal = 1.0;

    for (let tau = minLag; tau <= maxLag; tau++) {
      runningSum += diff[tau];
      const avg = runningSum / (tau - minLag + 1);
      const cmnd = avg > 0 ? diff[tau] / avg : 1;
      diff[tau] = cmnd;
    }

    const threshold = 0.24;
    for (let tau = minLag + 1; tau < maxLag; tau++) {
      if (diff[tau] < threshold && diff[tau] <= diff[tau - 1] && diff[tau] < diff[tau + 1]) {
        bestTau = tau;
        minVal = diff[tau];
        break;
      }
      if (diff[tau] < minVal) {
        minVal = diff[tau];
        bestTau = tau;
      }
    }

    if (bestTau <= minLag || bestTau >= maxLag) {
      return { hz: 0, confidence: 0 };
    }

    const s0 = diff[bestTau - 1];
    const s1 = diff[bestTau];
    const s2 = diff[bestTau + 1];
    const denom = 2 * s1 - s2 - s0;
    const shift = Math.abs(denom) > 1e-6 ? (s2 - s0) / (2 * denom) : 0;
    const refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));

    const hz = sampleRate / refinedTau;
    const confidence = Math.max(0, Math.min(1, 1 - minVal));

    return { hz, confidence };
  }

  private computeSpectralFeatures(binHz: number) {
    const mag = new Float32Array(this.freqDbData.length);
    for (let i = 0; i < this.freqDbData.length; i++) {
      const db = Math.max(-100, this.freqDbData[i]);
      mag[i] = Math.pow(10, db / 20);
    }

    const bandEnergy = (lowHz: number, highHz: number): number => {
      const start = Math.max(1, Math.floor(lowHz / binHz));
      const end = Math.min(mag.length - 1, Math.ceil(highHz / binHz));
      let sum = 0;
      for (let i = start; i <= end; i++) {
        sum += mag[i] * mag[i];
      }
      return sum;
    };

    const eRumble = bandEnergy(20, 95);
    const cBand1 = bandEnergy(100, 1100);
    const cBand2 = bandEnergy(1100, 2600);
    const cBand3 = bandEnergy(2600, 4400);
    const cBand4 = bandEnergy(4400, 7800);
    const eVocal = cBand1 + cBand2 + cBand3 + cBand4;
    const eTotal = eRumble + eVocal + 1e-12;

    const sfmStart = Math.max(1, Math.floor(1500 / binHz));
    const sfmEnd = Math.min(mag.length - 1, Math.ceil(7500 / binHz));
    let logSum = 0;
    let linSum = 0;
    let count = 0;
    for (let i = sfmStart; i <= sfmEnd; i++) {
      const v = Math.max(mag[i], 1e-7);
      logSum += Math.log(v);
      linSum += v;
      count++;
    }
    const geomMean = Math.exp(logSum / Math.max(1, count));
    const arithMean = linSum / Math.max(1, count);
    const flatness = arithMean > 0 ? geomMean / arithMean : 0;

    return {
      vocalShare: eVocal / eTotal,
      voicedBandRatio: (cBand1 + cBand2) / eTotal,
      rBand3: cBand3 / eTotal,
      rBand4: cBand4 / eTotal,
      flatness,
    };
  }
}
