/**
 * Real-time Web Audio API Broadcast Speech Loudness Leveler.
 *
 * Eliminates random mid-sentence volume dips (e.g., quiet subordinate clauses,
 * parenthetical asides, trailing endings) and inter-paragraph loudness jumps
 * in Neural TTS playback while keeping silent pauses completely unboosted.
 */

export const VOICE_GATE_RMS = 0.012; // ~ -38.4 dBFS: silence/breath floor
export const TARGET_SPEECH_RMS = 0.165; // ~ -15.6 dBFS: steady broadcast speech level
export const MIN_AGC_GAIN = 0.72;
export const MAX_AGC_GAIN = 2.65;
export const AGC_ATTACK_DOWN_SEC = 0.045; // Fast downward taming on loud syllables
export const AGC_ATTACK_UP_SEC = 0.14; // Smooth upward lift on quiet clauses/paragraphs
export const AGC_SILENCE_RELAX_SEC = 0.9; // Gentle return toward unity during long silences

/**
 * Computes Root-Mean-Square (RMS) amplitude for a normalized [-1, 1] PCM time-domain buffer.
 */
export function computeSpeechRms(samples: Float32Array): number {
  const len = samples.length;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / len);
}

/**
 * Pure, deterministic step function for voice-gated smooth RMS Auto-Gain Control.
 * - During voiced speech (`rms >= VOICE_GATE_RMS`), smoothly steers gain toward
 *   `TARGET_SPEECH_RMS / rms`, clamped to `[MIN_AGC_GAIN, MAX_AGC_GAIN]`.
 * - During silent gaps/breaths (`rms < VOICE_GATE_RMS`), never boosts noise;
 *   gently relaxes gain back toward unity (`1.0`).
 */
export function computeTargetLoudnessGain(
  rms: number,
  currentGain: number,
  dtSec: number
): number {
  const safeCurrent =
    Number.isFinite(currentGain) && currentGain > 0 ? currentGain : 1.0;
  const safeDt = Number.isFinite(dtSec)
    ? Math.max(0.001, Math.min(0.25, dtSec))
    : 0.016;

  if (!Number.isFinite(rms) || rms < VOICE_GATE_RMS) {
    // Silence / pause: do not pump noise floor; slowly relax toward 1.0
    const alpha = 1 - Math.exp(-safeDt / AGC_SILENCE_RELAX_SEC);
    return safeCurrent + (1.0 - safeCurrent) * alpha;
  }

  const desiredGain = Math.max(
    MIN_AGC_GAIN,
    Math.min(MAX_AGC_GAIN, TARGET_SPEECH_RMS / rms)
  );
  const tau = desiredGain < safeCurrent ? AGC_ATTACK_DOWN_SEC : AGC_ATTACK_UP_SEC;
  const alpha = 1 - Math.exp(-safeDt / tau);
  return Math.max(
    MIN_AGC_GAIN,
    Math.min(MAX_AGC_GAIN, safeCurrent + (desiredGain - safeCurrent) * alpha)
  );
}

export function shouldBypassWebAudioForIosWebKit(
  ua?: string,
  maxTouchPoints?: number
): boolean {
  const resolvedUa =
    ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  const resolvedTouchPoints =
    maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0);
  return (
    /iPhone|iPad|iPod/i.test(resolvedUa) ||
    (/\bMacintosh\b/i.test(resolvedUa) && resolvedTouchPoints > 1)
  );
}

/**
 * Persistent Web Audio signal chain attached once to the engine's HTMLAudioElement:
 *   MediaElementSource -> 80Hz High-Pass -> Pre-Gain Analyser -> Voice-Gated AGC Gain
 *   -> Broadcast Speech Compressor -> Brickwall Safety Limiter -> Destination
 */
export class BroadcastAudioLeveler {
  private ctx: AudioContext | null = null;
  private attachedEl: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;
  private agcGainNode: GainNode | null = null;
  private sampleBuffer: Float32Array<ArrayBuffer> | null = null;
  private currentGain: number = 1.0;
  private lastStepPerfMs: number = 0;
  private disabled: boolean = false;

  public attach(audioEl: HTMLAudioElement): boolean {
    if (this.disabled || typeof window === 'undefined') return false;
    if (shouldBypassWebAudioForIosWebKit()) {
      this.disabled = true;
      return false;
    }
    if (this.attachedEl === audioEl && this.ctx) {
      this.resumeIfNeeded();
      return true;
    }
    // An HTMLAudioElement can only be bound to one MediaElementAudioSourceNode
    if (this.attachedEl && this.attachedEl !== audioEl) {
      return false;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        this.disabled = true;
        return false;
      }

      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audioEl);

      // Strip sub-bass rumble (<80Hz) so non-speech energy never tricks the compressor
      const highPass = ctx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 80;
      highPass.Q.value = 0.707;

      // Monitor pre-AGC voice energy for clean voice-gated RMS leveling
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.25;

      // Smooth voice-gated Auto-Gain Control stage
      const agcGain = ctx.createGain();
      agcGain.gain.value = 1.0;

      // Gentle broadcast speech dynamics compressor
      const speechComp = ctx.createDynamicsCompressor();
      speechComp.threshold.value = -22;
      speechComp.knee.value = 16;
      speechComp.ratio.value = 3.5;
      speechComp.attack.value = 0.006;
      speechComp.release.value = 0.16;

      // Transparent brickwall peak safety limiter to guarantee zero clipping
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 2;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.05;

      source.connect(highPass);
      highPass.connect(analyser);
      analyser.connect(agcGain);
      agcGain.connect(speechComp);
      speechComp.connect(limiter);
      limiter.connect(ctx.destination);

      this.ctx = ctx;
      this.attachedEl = audioEl;
      this.analyser = analyser;
      this.agcGainNode = agcGain;
      this.sampleBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.currentGain = 1.0;
      this.lastStepPerfMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();

      this.resumeIfNeeded();
      return true;
    } catch {
      this.disabled = true;
      return false;
    }
  }

  public resumeIfNeeded(): void {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  public getEstimatedOutputLatencyMs(): number | null {
    if (!this.ctx) return null;
    const rawSec =
      (typeof this.ctx.outputLatency === 'number' ? this.ctx.outputLatency : 0) +
      (typeof this.ctx.baseLatency === 'number' ? this.ctx.baseLatency : 0);
    if (rawSec > 0 && rawSec < 0.2) {
      return Math.max(0, Math.min(45, Math.round(rawSec * 1000) - 10));
    }
    return null;
  }

  public resetToUnity(): void {
    this.currentGain = 1.0;
    this.lastStepPerfMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.ctx && this.agcGainNode) {
      try {
        this.agcGainNode.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.03);
      } catch {
        this.agcGainNode.gain.value = 1.0;
      }
    }
  }

  /**
   * Called inside the 60fps sync loop while audio is actively playing.
   * Zero allocations: reuses the pre-allocated Float32Array sample buffer.
   */
  public step(nowPerfMs?: number): number {
    if (!this.ctx || !this.analyser || !this.agcGainNode || !this.sampleBuffer) {
      return this.currentGain;
    }
    if (this.ctx.state !== 'running') {
      return this.currentGain;
    }

    const now =
      typeof nowPerfMs === 'number'
        ? nowPerfMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    const dtSec =
      this.lastStepPerfMs > 0
        ? Math.max(0.004, Math.min(0.15, (now - this.lastStepPerfMs) / 1000))
        : 0.016;
    this.lastStepPerfMs = now;

    this.analyser.getFloatTimeDomainData(this.sampleBuffer);
    const rms = computeSpeechRms(this.sampleBuffer);
    this.currentGain = computeTargetLoudnessGain(rms, this.currentGain, dtSec);

    try {
      this.agcGainNode.gain.setTargetAtTime(
        this.currentGain,
        this.ctx.currentTime,
        0.025
      );
    } catch {
      this.agcGainNode.gain.value = this.currentGain;
    }
    return this.currentGain;
  }
}
