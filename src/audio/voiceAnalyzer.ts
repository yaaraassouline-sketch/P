import {
  BASE_LINE_WIDTH_PX,
  ConsonantCategory,
  PITCH_MAX_HZ,
  PITCH_MIN_HZ,
  VowelId,
  pitchToHue,
  volumeToLightness,
} from './voiceMappings';

export interface AnalyzerSample {
  isSoundActive: boolean;
  justStartedLine: boolean;
  justEndedLine: boolean;
  db: number;
  volumeNorm: number;
  lightness: number;
  pitchHz: number;
  hue: number;
  vowel: VowelId;
  vowelDetected: boolean;
  consonantCategory: ConsonantCategory;
  widthPulseTrigger: 'plosive' | 'fricative' | null;
}

const VOWEL_IDS: VowelId[] = ['ooh', 'oh', 'eeh', 'ah', 'eh'];

function hzToBark(hz: number): number {
  return 13 * Math.atan(0.00076 * hz) + 3.5 * Math.atan(Math.pow(hz / 7500, 2));
}

export class VoiceAnalyzer {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;

  private timeData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private freqDbData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private yinBuffer: Float32Array = new Float32Array(0);
  private lpcSignal: Float64Array = new Float64Array(512);
  private lpcSpectrum: Float64Array = new Float64Array(210);

  private gateDb = -44;
  private silenceHoldMs = 220;

  private isSoundActive = false;
  private lastSoundTimeMs = 0;
  private consecutiveActiveFrames = 0;

  private smoothedDb = -60;
  private smoothedPitchHz = 185;
  private pitchHistory: number[] = [];
  private activeVowel: VowelId = 'eeh';
  private vowelProbs: Record<VowelId, number> = {
    ooh: 0.2,
    oh: 0.2,
    eeh: 0.2,
    ah: 0.2,
    eh: 0.2,
  };
  private activeConsonantCategory: ConsonantCategory = 'other';

  // Consonant transient & fricative tracking
  private prevDb = -60;
  private plosiveCooldownUntilMs = 0;
  private fricativeCooldownUntilMs = 0;
  private consecutiveFricativeFrames = 0;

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

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.4;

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
    this.consecutiveActiveFrames = 0;
    this.lastSoundTimeMs = 0;
    this.smoothedDb = -60;
    this.smoothedPitchHz = 185;
    this.pitchHistory = [];
    this.activeVowel = 'eeh';
    this.vowelProbs = { ooh: 0.2, oh: 0.2, eeh: 0.2, ah: 0.2, eh: 0.2 };
    this.activeConsonantCategory = 'other';
    this.prevDb = -60;
    this.plosiveCooldownUntilMs = 0;
    this.fricativeCooldownUntilMs = 0;
    this.consecutiveFricativeFrames = 0;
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
      return {
        isSoundActive: false,
        justStartedLine: false,
        justEndedLine: false,
        db: -60,
        volumeNorm: 0,
        lightness: 14,
        pitchHz: this.smoothedPitchHz,
        hue: pitchToHue(this.smoothedPitchHz),
        vowel: this.activeVowel,
        vowelDetected: false,
        consonantCategory: 'other',
        widthPulseTrigger: null,
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeData);
    this.analyser.getFloatFrequencyData(this.freqDbData);

    const sampleRate = this.audioCtx.sampleRate;
    const n = this.timeData.length;

    // 1. Volume (RMS -> dBFS) and Zero-Crossing Rate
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

    const dbAlpha = rawDb > this.smoothedDb ? 0.5 : 0.25;
    this.smoothedDb = this.smoothedDb + (rawDb - this.smoothedDb) * dbAlpha;

    // Gate hysteresis for continuous line vs cut
    let justStartedLine = false;
    let justEndedLine = false;
    const aboveGate = rawDb >= this.gateDb;

    if (aboveGate) {
      this.lastSoundTimeMs = nowMs;
      this.consecutiveActiveFrames++;
      if (!this.isSoundActive && (this.consecutiveActiveFrames >= 2 || rawDb > this.gateDb + 4)) {
        this.isSoundActive = true;
        justStartedLine = true;
      }
    } else {
      this.consecutiveActiveFrames = 0;
      this.consecutiveFricativeFrames = 0;
      if (this.isSoundActive && nowMs - this.lastSoundTimeMs >= this.silenceHoldMs) {
        this.isSoundActive = false;
        justEndedLine = true;
      }
    }

    const maxDb = Math.min(-4, this.gateDb + 34);
    const volumeNorm = Math.max(0, Math.min(1, (this.smoothedDb - this.gateDb) / (maxDb - this.gateDb)));
    const lightness = volumeToLightness(volumeNorm);

    // 2. Pitch detection via YIN autocorrelation
    const pitchResult = this.detectPitchYIN(sampleRate);
    if (aboveGate && pitchResult.confidence > 0.65 && pitchResult.hz > 0) {
      this.pitchHistory.push(pitchResult.hz);
      if (this.pitchHistory.length > 3) {
        this.pitchHistory.shift();
      }
      const sorted = [...this.pitchHistory].sort((a, b) => a - b);
      const medianHz = sorted[Math.floor(sorted.length / 2)];
      const ratio = medianHz / this.smoothedPitchHz;
      const targetHz =
        ratio > 1.85 && ratio < 2.15
          ? medianHz / 2
          : ratio > 0.45 && ratio < 0.55
            ? medianHz * 2
            : medianHz;
      this.smoothedPitchHz += (targetHz - this.smoothedPitchHz) * 0.28;
      this.smoothedPitchHz = Math.max(
        PITCH_MIN_HZ - 60,
        Math.min(PITCH_MAX_HZ + 90, this.smoothedPitchHz)
      );
    }

    const hue = pitchToHue(this.smoothedPitchHz);

    // 3. Spectral features + LPC Formants for Vowels (direction) & Consonants (width pulses)
    const binHz = sampleRate / this.analyser.fftSize;
    const spectral = this.computeSpectralFeatures(binHz);

    let vowelDetected = false;
    let widthPulseTrigger: 'plosive' | 'fricative' | null = null;

    if (aboveGate) {
      // Clear voiced vowel check: harmonic energy dominates over high-frequency turbulence
      const isClearVowel =
        zcr < 0.16 &&
        spectral.flatness < 0.30 &&
        (pitchResult.confidence > 0.42 || spectral.voicedBandRatio > 0.46);

      if (isClearVowel) {
        const lpcFormants = this.extractFormantsLPC(sampleRate);
        this.activeVowel = this.classifyVowelWithLPC(spectral, lpcFormants);
        vowelDetected = true;
      }

      // Consonant width effect classification (Plosive -> 15px, Fricative -> 1px, Other -> 5px)
      const deltaDb = rawDb - this.prevDb;
      const consonantResult = this.classifyConsonantEffect(
        nowMs,
        deltaDb,
        zcr,
        pitchResult.confidence,
        spectral
      );
      this.activeConsonantCategory = consonantResult.category;
      widthPulseTrigger = consonantResult.pulseTrigger;
    } else {
      this.activeConsonantCategory = 'other';
    }

    this.prevDb = rawDb;

    return {
      isSoundActive: this.isSoundActive,
      justStartedLine,
      justEndedLine,
      db: this.smoothedDb,
      volumeNorm,
      lightness,
      pitchHz: this.smoothedPitchHz,
      hue,
      vowel: this.activeVowel,
      vowelDetected,
      consonantCategory: this.activeConsonantCategory,
      widthPulseTrigger,
    };
  }

  private detectPitchYIN(sampleRate: number): { hz: number; confidence: number } {
    const bufferSize = this.timeData.length;
    const halfSize = Math.floor(bufferSize / 2);
    const minLag = Math.max(2, Math.floor(sampleRate / 340));
    const maxLag = Math.min(halfSize - 2, Math.ceil(sampleRate / 65));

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

    const threshold = 0.28;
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

  /**
   * Extracts F1 and F2 vocal tract formants using 14th-order LPC on a pre-emphasized,
   * Hamming-windowed downsampled speech segment (~11-12 kHz).
   */
  private extractFormantsLPC(sampleRate: number): { f1: number; f2: number } {
    const decim = Math.max(1, Math.round(sampleRate / 11025));
    const fsLow = sampleRate / decim;
    const M = this.lpcSignal.length;
    const totalNeeded = M * decim;
    const offset = Math.max(0, this.timeData.length - totalNeeded);

    // 1. Boxcar anti-alias decimate & DC removal
    let mean = 0;
    for (let i = 0; i < M; i++) {
      let acc = 0;
      const base = offset + i * decim;
      for (let d = 0; d < decim; d++) {
        acc += this.timeData[base + d] ?? 0;
      }
      const val = acc / decim;
      this.lpcSignal[i] = val;
      mean += val;
    }
    mean /= M;

    // 2. Pre-emphasis (+6 dB/octave above ~1 kHz) & Hamming window
    let prev = this.lpcSignal[0] - mean;
    for (let i = 0; i < M; i++) {
      const cur = this.lpcSignal[i] - mean;
      const pre = i === 0 ? cur : cur - 0.94 * prev;
      prev = cur;
      const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (M - 1));
      this.lpcSignal[i] = pre * win;
    }

    // 3. Autocorrelation R[0..P]
    const P = 14;
    const R = new Float64Array(P + 1);
    for (let k = 0; k <= P; k++) {
      let sum = 0;
      for (let i = k; i < M; i++) {
        sum += this.lpcSignal[i] * this.lpcSignal[i - k];
      }
      R[k] = sum;
    }

    if (R[0] <= 1e-10) {
      return { f1: 500, f2: 1400 };
    }

    // Add tiny white-noise floor stabilization to R[0]
    R[0] *= 1.0001;

    // 4. Levinson-Durbin recursion
    let err = R[0];
    const a = new Float64Array(P + 1);
    const aPrev = new Float64Array(P + 1);
    a[0] = 1;

    for (let i = 1; i <= P; i++) {
      let acc = R[i];
      for (let j = 1; j < i; j++) {
        acc += aPrev[j] * R[i - j];
      }
      const k = -acc / err;
      a[i] = k;
      for (let j = 1; j < i; j++) {
        a[j] = aPrev[j] + k * aPrev[i - j];
      }
      err *= 1 - k * k;
      if (err <= 1e-12) break;
      for (let j = 1; j <= i; j++) {
        aPrev[j] = a[j];
      }
    }

    // 5. Evaluate LPC magnitude spectrum from 200 Hz to 3335 Hz in 15 Hz steps
    const fMin = 200;
    const fStep = 15;
    const numBins = this.lpcSpectrum.length;
    let maxSpec = 0;

    for (let idx = 0; idx < numBins; idx++) {
      const freq = fMin + idx * fStep;
      const w = (2 * Math.PI * freq) / fsLow;
      let re = 1;
      let im = 0;
      for (let k = 1; k <= P; k++) {
        const angle = k * w;
        re += a[k] * Math.cos(angle);
        im -= a[k] * Math.sin(angle);
      }
      const mag = 1 / Math.sqrt(Math.max(1e-10, re * re + im * im));
      this.lpcSpectrum[idx] = mag;
      if (mag > maxSpec) maxSpec = mag;
    }

    // 6. Pick prominent formant peaks
    const minPeakHeight = maxSpec * 0.1;
    const peaks: { freq: number; amp: number }[] = [];
    for (let idx = 1; idx < numBins - 1; idx++) {
      const val = this.lpcSpectrum[idx];
      if (
        val >= minPeakHeight &&
        val > this.lpcSpectrum[idx - 1] &&
        val >= this.lpcSpectrum[idx + 1]
      ) {
        // Parabolic peak refinement
        const y0 = this.lpcSpectrum[idx - 1];
        const y1 = val;
        const y2 = this.lpcSpectrum[idx + 1];
        const denom = 2 * y1 - y2 - y0;
        const delta = Math.abs(denom) > 1e-9 ? (y2 - y0) / (2 * denom) : 0;
        const freq = fMin + (idx + Math.max(-0.5, Math.min(0.5, delta))) * fStep;
        peaks.push({ freq, amp: val });
      }
    }

    // F1: strongest/first peak in [220, 1020] Hz
    const f1Candidates = peaks.filter((p) => p.freq >= 220 && p.freq <= 1020);
    let f1 = 500;
    if (f1Candidates.length > 0) {
      // Prefer the strongest peak in [220, 1020] Hz, or first peak if comparable
      let bestF1 = f1Candidates[0];
      for (const p of f1Candidates) {
        if (p.amp > bestF1.amp * 1.15) {
          bestF1 = p;
        }
      }
      f1 = bestF1.freq;
    }

    // F2: strongest peak in [max(f1 + 190, 580), 2950] Hz
    const f2Min = Math.max(f1 + 190, 580);
    const f2Candidates = peaks.filter((p) => p.freq >= f2Min && p.freq <= 2950);
    let f2 = 1350;
    if (f2Candidates.length > 0) {
      // Pick strongest F2 candidate (avoiding weak F3 > 2500 Hz if a solid F2 < 2400 Hz exists)
      let bestF2 = f2Candidates[0];
      for (const p of f2Candidates) {
        const preferLower = p.freq > 2500 && bestF2.freq < 2350 && bestF2.amp > p.amp * 0.55;
        if (!preferLower && p.amp > bestF2.amp) {
          bestF2 = p;
        }
      }
      f2 = bestF2.freq;
    }

    return { f1, f2 };
  }

  private computeSpectralFeatures(binHz: number) {
    const mag = new Float32Array(this.freqDbData.length);
    const preMag = new Float32Array(this.freqDbData.length);

    for (let i = 0; i < this.freqDbData.length; i++) {
      const db = Math.max(-100, this.freqDbData[i]);
      const m = Math.pow(10, db / 20);
      mag[i] = m;
      // +6 dB/octave spectral tilt compensation above 300 Hz so F2 stands out clearly
      const freq = i * binHz;
      const tiltGain = Math.max(1, freq / 300);
      preMag[i] = m * tiltGain;
    }

    const bandEnergy = (arr: Float32Array, lowHz: number, highHz: number): number => {
      const start = Math.max(1, Math.floor(lowHz / binHz));
      const end = Math.min(arr.length - 1, Math.ceil(highHz / binHz));
      let sum = 0;
      for (let i = start; i <= end; i++) {
        sum += arr[i] * arr[i];
      }
      return sum;
    };

    // Pre-emphasized vowel formant bands
    const bLow = bandEnergy(preMag, 200, 430); // Eeh F1 & Ooh F1
    const bMidLow = bandEnergy(preMag, 430, 660); // Oh F1 & Eh F1
    const bMid = bandEnergy(preMag, 660, 1420); // Ah F1/F2 & Oh/Ooh F2
    const bHighMid = bandEnergy(preMag, 1420, 2080); // Eh F2 & Ah F2
    const bHigh = bandEnergy(preMag, 2080, 3000); // Eeh F2

    // Raw consonant & voicing bands
    const cBand1 = bandEnergy(mag, 150, 800);
    const cBand2 = bandEnergy(mag, 800, 2000);
    const cBand3 = bandEnergy(mag, 2000, 4200);
    const cBand4 = bandEnergy(mag, 4200, 9000);
    const cTotal = cBand1 + cBand2 + cBand3 + cBand4 + 1e-12;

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

    const bTotal = bLow + bMidLow + bMid + bHighMid + bHigh + 1e-12;

    return {
      bLow: bLow / bTotal,
      bMidLow: bMidLow / bTotal,
      bMid: bMid / bTotal,
      bHighMid: bHighMid / bTotal,
      bHigh: bHigh / bTotal,
      voicedBandRatio: (cBand1 + cBand2) / cTotal,
      rBand3: cBand3 / cTotal,
      rBand4: cBand4 / cTotal,
      flatness,
    };
  }

  private classifyVowelWithLPC(
    s: ReturnType<VoiceAnalyzer['computeSpectralFeatures']>,
    lpc: { f1: number; f2: number }
  ): VowelId {
    const b1 = hzToBark(lpc.f1);
    const b2 = hzToBark(lpc.f2);
    const bDiff = Math.max(0, b2 - b1);

    // Prototypes in Syrdal-Gopal Bark space: (Bark(F1), Bark(F2) - Bark(F1))
    const barkDist = (targetB1: number, targetDiff: number) => {
      const d1 = (b1 - targetB1) / 1.15;
      const d2 = (bDiff - targetDiff) / 1.85;
      return -(d1 * d1 + d2 * d2);
    };

    // Combine Bark-formant likelihood with pre-emphasized spectral band balance (Modern Hebrew 5-vowel space)
    const logScores: Record<VowelId, number> = {
      // שורוק (/u/): low F1 (~330Hz, 3.2 Bark), low-mid F2 (~900Hz, diff ~4.4 Bark), energy <1100 Hz
      ooh:
        barkDist(3.2, 4.4) +
        s.bLow * 3.1 +
        (1 - s.bHigh - s.bHighMid) * 2.1 -
        s.bHigh * 4.0 -
        s.bMid * 0.4,

      // חולם (/o̞/): mid-low F1 (~480Hz, 4.65 Bark), low F2 (~960Hz, diff ~3.55 Bark), strong midLow+mid
      oh:
        barkDist(4.65, 3.55) +
        s.bMidLow * 2.9 +
        s.bMid * 1.4 -
        s.bHigh * 3.6 -
        s.bHighMid * 1.8,

      // חיריק (/i/): low F1 (~300Hz, 3.0 Bark), very high F2 (~2280Hz, diff ~10.65 Bark)
      eeh:
        barkDist(3.0, 10.65) +
        s.bHigh * 4.2 +
        s.bLow * 1.4 -
        s.bMid * 2.6 -
        s.bMidLow * 1.6,

      // קמץ, פתח (/a/): high F1 (~740Hz, 6.8 Bark), central-back F2 (~1360Hz, diff ~3.6 Bark)
      ah:
        barkDist(6.8, 3.6) +
        s.bMid * 3.6 +
        s.bMidLow * 0.7 -
        s.bLow * 2.4 -
        s.bHigh * 2.2,

      // צירה, סגול (/e̞/): mid F1 (~510Hz, 4.95 Bark), high-mid F2 (~1920Hz, diff ~7.75 Bark)
      eh:
        barkDist(4.95, 7.75) +
        s.bHighMid * 3.4 +
        s.bMidLow * 1.8 +
        s.bHigh * 0.7 -
        s.bLow * 1.3,
    };

    // Softmax normalization over frame scores
    let maxLog = -Infinity;
    for (const v of VOWEL_IDS) {
      if (logScores[v] > maxLog) maxLog = logScores[v];
    }

    let expSum = 0;
    const frameProbs: Record<VowelId, number> = { ooh: 0, oh: 0, eeh: 0, ah: 0, eh: 0 };
    for (const v of VOWEL_IDS) {
      const e = Math.exp(Math.max(-12, logScores[v] - maxLog));
      frameProbs[v] = e;
      expSum += e;
    }

    // Exponentially smooth probabilities over time (~80-100ms response, suppresses single-frame glitches)
    for (const v of VOWEL_IDS) {
      const p = frameProbs[v] / expSum;
      this.vowelProbs[v] = this.vowelProbs[v] * 0.68 + p * 0.32;
    }

    // Hysteresis winner selection: switch only if challenger leads current vowel by >= 0.05
    let bestVowel = this.activeVowel;
    let bestProb = this.vowelProbs[this.activeVowel];
    for (const v of VOWEL_IDS) {
      if (v !== this.activeVowel && this.vowelProbs[v] > bestProb + 0.05) {
        bestProb = this.vowelProbs[v];
        bestVowel = v;
      }
    }

    return bestVowel;
  }

  private classifyConsonantEffect(
    nowMs: number,
    deltaDb: number,
    zcr: number,
    voicingConf: number,
    s: ReturnType<VoiceAnalyzer['computeSpectralFeatures']>
  ): { category: ConsonantCategory; pulseTrigger: 'plosive' | 'fricative' | null } {
    // 1. Plosive consonant (/p, b, t, d, k, g/): sudden acoustic burst onset
    const isPlosiveBurst = deltaDb > 7.5 && nowMs > this.plosiveCooldownUntilMs;
    if (isPlosiveBurst) {
      this.plosiveCooldownUntilMs = nowMs + 280;
      this.consecutiveFricativeFrames = 0;
      return { category: 'plosive', pulseTrigger: 'plosive' };
    }

    // 2. Fricative consonant (/s, z, f, v, sh, th/): sustained high-frequency unvoiced turbulence
    const isFricativeFrame =
      voicingConf < 0.5 &&
      (zcr > 0.16 || (s.flatness > 0.26 && s.rBand3 + s.rBand4 > 0.3));

    if (isFricativeFrame) {
      this.consecutiveFricativeFrames++;
      if (this.consecutiveFricativeFrames >= 2 && nowMs > this.fricativeCooldownUntilMs) {
        this.fricativeCooldownUntilMs = nowMs + 340;
        return { category: 'fricative', pulseTrigger: 'fricative' };
      }
      return { category: 'fricative', pulseTrigger: null };
    }

    this.consecutiveFricativeFrames = 0;

    // 3. Other consonants (nasals, approximants, glottal) have no thickness effect
    return { category: 'other', pulseTrigger: null };
  }

  static getBaseWidthPx(): number {
    return BASE_LINE_WIDTH_PX;
  }
}
