import {
  ColorSample,
  PITCH_MAX_HZ,
  PITCH_MIN_HZ,
  pitchToHue,
  volumeToLightness,
} from './voiceMappings';

export interface CompletedUtterance {
  wavBase64: string;
  durationSec: number;
  colorSamples: ColorSample[];
}

export interface AnalyzerSample {
  isSoundActive: boolean;
  justStartedLine: boolean;
  justEndedLine: boolean;
  completedUtterance: CompletedUtterance | null;
  db: number;
  noiseFloorDb: number;
  volumeNorm: number;
  lightness: number;
  pitchHz: number;
  hue: number;
}

const TARGET_WAV_SAMPLE_RATE = 16000;
const MAX_RECORDING_SECONDS = 12;

function downsampleTo16k(input: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate === TARGET_WAV_SAMPLE_RATE) {
    return input;
  }
  const ratio = sourceRate / TARGET_WAV_SAMPLE_RATE;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    result[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }
  return result;
}

function encodeWavBase64(samples16k: Float32Array): string {
  const numSamples = samples16k.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_WAV_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_WAV_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples16k[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export class VoiceAnalyzer {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private muteGain: GainNode | null = null;
  private stream: MediaStream | null = null;

  private timeData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private freqDbData: Float32Array<ArrayBuffer> = new Float32Array(0);
  private yinBuffer: Float32Array = new Float32Array(0);

  private gateDb = -44;
  // Wait 340 ms of silence after vocal activity so intra-word pauses don't cut a word early
  private silenceHoldMs = 340;

  private isSoundActive = false;
  private utteranceStartMs = 0;
  private lastSoundTimeMs = 0;
  private consecutiveVocalFrames = 0;

  private smoothedDb = -60;
  private noiseFloorDb = -58;
  private calibrationFrames = 0;
  private smoothedPitchHz = 185;
  private pitchHistory: number[] = [];
  private prevDb = -60;

  // PCM audio capture for completed utterance transcription
  private preRollChunks: Float32Array[] = [];
  private recordedPcmChunks: Float32Array[] = [];
  private recordedSamplesCount = 0;
  private colorSamples: ColorSample[] = [];

  async start(): Promise<MediaStream> {
    if (this.audioCtx && this.stream) {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      return this.stream;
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
    this.analyser.smoothingTimeConstant = 0.4;

    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);

    // Capture raw PCM chunks continuously with a ~250ms circular pre-roll
    this.processor = this.audioCtx.createScriptProcessor(2048, 1, 1);
    this.muteGain = this.audioCtx.createGain();
    this.muteGain.gain.value = 0;

    const maxPreRollChunks = Math.max(
      2,
      Math.ceil((0.25 * this.audioCtx.sampleRate) / 2048)
    );
    const maxRecordingSamples = MAX_RECORDING_SECONDS * this.audioCtx.sampleRate;

    this.processor.onaudioprocess = (event) => {
      const channelData = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(channelData.length);
      copy.set(channelData);

      if (this.isSoundActive) {
        if (this.recordedSamplesCount < maxRecordingSamples) {
          this.recordedPcmChunks.push(copy);
          this.recordedSamplesCount += copy.length;
        }
      } else {
        this.preRollChunks.push(copy);
        if (this.preRollChunks.length > maxPreRollChunks) {
          this.preRollChunks.shift();
        }
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.muteGain);
    this.muteGain.connect(this.audioCtx.destination);

    this.timeData = new Float32Array(this.analyser.fftSize);
    this.freqDbData = new Float32Array(this.analyser.frequencyBinCount);
    this.yinBuffer = new Float32Array(Math.floor(this.analyser.fftSize / 2));

    this.resetTracking();
    return this.stream;
  }

  stop(): void {
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.muteGain) {
      this.muteGain.disconnect();
      this.muteGain = null;
    }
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
    this.utteranceStartMs = 0;
    this.consecutiveVocalFrames = 0;
    this.lastSoundTimeMs = 0;
    this.smoothedDb = -60;
    this.noiseFloorDb = -58;
    this.calibrationFrames = 0;
    this.smoothedPitchHz = 185;
    this.pitchHistory = [];
    this.prevDb = -60;
    this.preRollChunks = [];
    this.recordedPcmChunks = [];
    this.recordedSamplesCount = 0;
    this.colorSamples = [];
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
        completedUtterance: null,
        db: -60,
        noiseFloorDb: this.noiseFloorDb,
        volumeNorm: 0,
        lightness: 14,
        pitchHz: this.smoothedPitchHz,
        hue: pitchToHue(this.smoothedPitchHz),
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeData);
    this.analyser.getFloatFrequencyData(this.freqDbData);

    const sampleRate = this.audioCtx.sampleRate;
    const n = this.timeData.length;

    // 1. Raw RMS -> dBFS and Zero-Crossing Rate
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

    // 2. Spectral band analysis to isolate vocal energy (110..7200 Hz) from low rumble/AC hum (<95 Hz)
    const binHz = sampleRate / this.analyser.fftSize;
    const spectral = this.computeSpectral(binHz);
    const effectiveVocalDb = rawDb + 10 * Math.log10(Math.max(1e-4, spectral.vocalShare));

    const dbAlpha = effectiveVocalDb > this.smoothedDb ? 0.48 : 0.25;
    this.smoothedDb = this.smoothedDb + (effectiveVocalDb - this.smoothedDb) * dbAlpha;

    // 3. Pitch detection via YIN autocorrelation (restricted to 78..380 Hz so 50/60 Hz mains hum is ignored)
    const pitchResult = this.detectPitchYIN(sampleRate);
    const isPitchedVoice =
      pitchResult.confidence >= 0.56 &&
      pitchResult.hz >= 78 &&
      pitchResult.hz <= 380 &&
      spectral.vocalCoreShare >= 0.32 &&
      spectral.flatness < 0.4;

    // 4. Adaptive ambient noise floor tracking (only updates when not clearly voiced)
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

    // 5. Vocal Activity Detection (ignore background noise)
    const deltaDb = effectiveVocalDb - this.prevDb;
    const voicedThreshold = Math.max(this.gateDb, this.noiseFloorDb + 4.5);
    const speechBurstThreshold = Math.max(this.gateDb + 4, this.noiseFloorDb + 9.5);

    const isSpeechEnergy =
      effectiveVocalDb >= speechBurstThreshold &&
      spectral.vocalShare >= 0.65 &&
      (this.isSoundActive
        ? spectral.speechHighShare > 0.26 || deltaDb > 6.5
        : (spectral.speechHighShare > 0.36 && zcr > 0.14) || deltaDb > 9.0);

    const isVocalFrame =
      (isPitchedVoice && effectiveVocalDb >= voicedThreshold) || isSpeechEnergy;

    let justStartedLine = false;
    let justEndedLine = false;
    let completedUtterance: CompletedUtterance | null = null;

    if (isVocalFrame) {
      this.lastSoundTimeMs = nowMs;
      this.consecutiveVocalFrames++;
      const strongVocalStart = isPitchedVoice && effectiveVocalDb >= voicedThreshold + 5;
      if (
        !this.isSoundActive &&
        this.calibrationFrames > 6 &&
        (this.consecutiveVocalFrames >= 3 || (strongVocalStart && this.consecutiveVocalFrames >= 2))
      ) {
        this.isSoundActive = true;
        this.utteranceStartMs = nowMs;
        justStartedLine = true;

        this.recordedPcmChunks = [...this.preRollChunks];
        this.recordedSamplesCount = this.recordedPcmChunks.reduce((acc, c) => acc + c.length, 0);
        this.preRollChunks = [];
        this.colorSamples = [];
      }
    } else {
      this.consecutiveVocalFrames = 0;
      if (this.isSoundActive && nowMs - this.lastSoundTimeMs >= this.silenceHoldMs) {
        this.isSoundActive = false;
        justEndedLine = true;
      }
    }

    const activeFloor = Math.max(this.gateDb, this.noiseFloorDb + 3.5);
    const maxDb = Math.min(-4, activeFloor + 32);
    const volumeNorm = this.isSoundActive
      ? Math.max(0, Math.min(1, (this.smoothedDb - activeFloor) / Math.max(12, maxDb - activeFloor)))
      : 0;
    const lightness = volumeToLightness(volumeNorm);

    if (isVocalFrame && isPitchedVoice && pitchResult.hz > 0) {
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
    this.prevDb = effectiveVocalDb;

    if (this.isSoundActive && (isVocalFrame || this.colorSamples.length === 0)) {
      this.colorSamples.push({ hue, lightness });
    }

    if (justEndedLine) {
      completedUtterance = this.finalizeUtterance(sampleRate);
    }

    return {
      isSoundActive: this.isSoundActive,
      justStartedLine,
      justEndedLine,
      completedUtterance,
      db: this.smoothedDb,
      noiseFloorDb: this.noiseFloorDb,
      volumeNorm,
      lightness,
      pitchHz: this.smoothedPitchHz,
      hue,
    };
  }

  private finalizeUtterance(sampleRate: number): CompletedUtterance | null {
    const chunks = this.recordedPcmChunks;
    const totalSamples = this.recordedSamplesCount;
    const colorSamples =
      this.colorSamples.length > 0
        ? [...this.colorSamples]
        : [{ hue: pitchToHue(this.smoothedPitchHz), lightness: 48 }];

    const activeVocalMs = Math.max(180, this.lastSoundTimeMs - this.utteranceStartMs);
    const durationSec = Number((activeVocalMs / 1000).toFixed(2));

    this.recordedPcmChunks = [];
    this.recordedSamplesCount = 0;
    this.colorSamples = [];

    if (chunks.length === 0 || totalSamples === 0) {
      return null;
    }

    // Keep ~250ms pre-roll + active vocal duration + 90ms tail (discard remaining silence hold)
    const maxKeepSamples = Math.min(
      totalSamples,
      Math.floor((0.25 + activeVocalMs / 1000 + 0.09) * sampleRate)
    );
    const merged = new Float32Array(maxKeepSamples);
    let writeOffset = 0;
    for (const chunk of chunks) {
      if (writeOffset >= maxKeepSamples) break;
      const toCopy = Math.min(chunk.length, maxKeepSamples - writeOffset);
      merged.set(chunk.subarray(0, toCopy), writeOffset);
      writeOffset += toCopy;
    }

    const samples16k = downsampleTo16k(merged, sampleRate);
    const wavBase64 = encodeWavBase64(samples16k);

    return {
      wavBase64,
      durationSec,
      colorSamples,
    };
  }

  private detectPitchYIN(sampleRate: number): { hz: number; confidence: number } {
    const bufferSize = this.timeData.length;
    const halfSize = Math.floor(bufferSize / 2);
    const minLag = Math.max(2, Math.floor(sampleRate / 380));
    const maxLag = Math.min(halfSize - 2, Math.ceil(sampleRate / 78));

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

  private computeSpectral(binHz: number) {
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
    const eVocalCore = bandEnergy(110, 2600);
    const eSpeechHigh = bandEnergy(2600, 7200);
    const eTotal = eRumble + eVocalCore + eSpeechHigh + 1e-12;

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
      vocalShare: (eVocalCore + eSpeechHigh) / eTotal,
      vocalCoreShare: eVocalCore / eTotal,
      speechHighShare: eSpeechHigh / eTotal,
      flatness,
    };
  }
}
