import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { EdgeTTS, Constants } from '@andresaya/edge-tts';
import {
  detectWordLanguage,
  RichWordExplanation,
  SupportedWordLang,
} from './src/services/wordLexicon.ts';
import { resolveWordExplanation } from './src/services/wordLookup.ts';
import {
  alignWordBoundariesToTokens,
  estimateSpokenTokenWeight,
  tokenizeParagraphWords,
} from './src/services/wordAlignment.ts';
import {
  buildLangAwareSSML,
  extractVoiceLocale,
  formatSpeechTextForTts,
  normalizeSsmlRate,
  stripId3TagsFromMp3,
} from './src/services/ttsSsml.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const MAX_TTS_CACHE_ENTRIES = 1500;
const MAX_WORD_CACHE_ENTRIES = 500;

function setBoundedCache<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number
): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

// Default JSON payload cap (2 MB)
app.use(express.json({ limit: '2mb' }));

// Origin-aware CORS policy
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowedOriginEnv = process.env.ALLOWED_ORIGIN;
  if (!origin) {
    // Same-origin or non-CORS request
    next();
    return;
  }
  const isLocalOrigin =
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    origin === 'capacitor://localhost' ||
    origin === 'lector://app' ||
    origin.endsWith('.onrender.com') ||
    origin.endsWith('.run.app') ||
    origin.endsWith('.google.com');
  if (allowedOriginEnv && origin === allowedOriginEnv) {
    res.header('Access-Control-Allow-Origin', origin);
  } else if (isLocalOrigin) {
    res.header('Access-Control-Allow-Origin', origin);
  }
  res.header('Vary', 'Origin');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Lightweight per-IP sliding window rate limiter for AI and TTS synthesis endpoints
const ipRequestWindows = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 240;

const apiRateLimiter: express.RequestHandler = (req, res, next) => {
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const entry = ipRequestWindows.get(ip);
  if (!entry || now > entry.resetAt) {
    if (ipRequestWindows.size > 1000) {
      ipRequestWindows.clear();
    }
    ipRequestWindows.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > RATE_LIMIT_MAX_REQUESTS) {
    res.status(429).json({
      error: 'Too many requests. Please wait a moment and try again.',
    });
    return;
  }
  next();
};

app.use('/api/word-explain', apiRateLimiter);
app.use('/synthesize', apiRateLimiter);

app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    mode: 'local-free',
    paidApis: false,
    ttsEngine: 'edge-tts',
    uptimeSec: Math.round(process.uptime()),
  });
});

// Guard against transient EdgeTTS WebSocket closes without masking fatal runtime bugs
process.on('uncaughtException', (err) => {
  const msg = String(err?.message || err || '');
  const stack = String(err?.stack || '');
  if (
    msg.includes('WebSocket') ||
    msg.includes('edge-tts') ||
    stack.includes('edge-tts') ||
    msg.includes('ECONNRESET')
  ) {
    console.warn('Transient TTS WebSocket exception ignored:', msg);
    return;
  }
  console.error('Uncaught server exception:', err);
});

process.on('unhandledRejection', (reason: unknown) => {
  const msg =
    reason instanceof Error ? reason.message : String(reason || '');
  console.warn('Unhandled Promise rejection in server:', msg);
});

interface WordTiming {
  text: string;
  start: number;
  end: number;
}

interface SynthesizeResult {
  audio_base64: string;
  words: WordTiming[];
  appliedServerRate?: boolean;
  hasExactBoundaries?: boolean;
  engine?: 'edge' | 'fallback';
  skipped?: boolean;
  prefetchDeferred?: boolean;
}

function withSynthesisTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} (${timeoutMs}ms)`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

type TtsPriority = 'high' | 'low';

/**
 * Subclasses EdgeTTS to emit locale-accurate `<speak xml:lang="...">` matching the voice
 * (e.g. `es-ES`, `it-IT`, `sv-SE`, `en-US`) with compact SSML and no indentation whitespace.
 * Prevents Spanish and Italian voices from shifting accent or cadence mid-phrase.
 */
class LangAwareEdgeTTS extends EdgeTTS {
  protected override buildSSML(
    text: string,
    voice: string,
    options: { pitch?: string | number; rate?: string | number; volume?: string | number } = {}
  ): string {
    return buildLangAwareSSML(
      text,
      voice,
      options.pitch ?? '+0Hz',
      options.rate ?? '+0%',
      options.volume ?? '+0%'
    );
  }

  public calibrateClock(): Promise<boolean> {
    return this.recoverHandshake();
  }
}

// Bounded LRU server cache for synthesized paragraphs
const serverTtsCache = new Map<string, SynthesizeResult>();

// Separate priority queues: foreground playback starts immediately without waiting behind
// background prewarm jobs, while low-priority prewarming runs sequentially and yields to high priority.
interface QueuedTtsJob {
  priority: TtsPriority;
  signal?: AbortSignal;
  run: () => Promise<void>;
}

const highPriorityTtsQueue: QueuedTtsJob[] = [];
const lowPriorityTtsQueue: QueuedTtsJob[] = [];
let isHighTtsQueueRunning = false;
let isLowTtsQueueRunning = false;
let lastHighEdgeTtsCompletedAt = 0;
let lastLowEdgeTtsCompletedAt = 0;
const EDGE_TTS_HIGH_MIN_INTERVAL_MS = 35;
const EDGE_TTS_LOW_MIN_INTERVAL_MS = 100;

async function drainHighEdgeTtsQueue(): Promise<void> {
  if (isHighTtsQueueRunning) return;
  isHighTtsQueueRunning = true;
  try {
    while (highPriorityTtsQueue.length > 0) {
      const nextJob = highPriorityTtsQueue.shift();
      if (!nextJob) break;

      if (nextJob.signal?.aborted) {
        await nextJob.run();
        continue;
      }

      const sinceLast = Date.now() - lastHighEdgeTtsCompletedAt;
      if (lastHighEdgeTtsCompletedAt > 0 && sinceLast < EDGE_TTS_HIGH_MIN_INTERVAL_MS) {
        await new Promise((r) =>
          setTimeout(r, EDGE_TTS_HIGH_MIN_INTERVAL_MS - sinceLast)
        );
      }

      try {
        await nextJob.run();
      } finally {
        lastHighEdgeTtsCompletedAt = Date.now();
      }
    }
  } finally {
    isHighTtsQueueRunning = false;
    if (lowPriorityTtsQueue.length > 0) {
      void drainLowEdgeTtsQueue();
    }
  }
}

async function drainLowEdgeTtsQueue(): Promise<void> {
  if (isLowTtsQueueRunning) return;
  isLowTtsQueueRunning = true;
  try {
    while (lowPriorityTtsQueue.length > 0) {
      while (highPriorityTtsQueue.length > 0 || isHighTtsQueueRunning) {
        await new Promise((r) => setTimeout(r, 60));
      }

      const nextJob = lowPriorityTtsQueue.shift();
      if (!nextJob) break;

      if (nextJob.signal?.aborted) {
        await nextJob.run();
        continue;
      }

      const sinceLast = Date.now() - lastLowEdgeTtsCompletedAt;
      if (lastLowEdgeTtsCompletedAt > 0 && sinceLast < EDGE_TTS_LOW_MIN_INTERVAL_MS) {
        await new Promise((r) =>
          setTimeout(r, EDGE_TTS_LOW_MIN_INTERVAL_MS - sinceLast)
        );
      }

      try {
        await nextJob.run();
      } finally {
        lastLowEdgeTtsCompletedAt = Date.now();
      }
    }
  } finally {
    isLowTtsQueueRunning = false;
  }
}

function runSerializedEdgeTts<T>(
  fn: () => Promise<T>,
  priority: TtsPriority = 'high',
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const job: QueuedTtsJob = {
      priority,
      signal,
      run: async () => {
        if (signal?.aborted) {
          const err = new Error('TTS request aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        try {
          const value = await fn();
          resolve(value);
        } catch (err) {
          reject(err);
        }
      },
    };
    if (priority === 'high') {
      highPriorityTtsQueue.push(job);
      void drainHighEdgeTtsQueue();
    } else {
      lowPriorityTtsQueue.push(job);
      void drainLowEdgeTtsQueue();
    }
  });
}

/**
 * Splits text ONLY at natural sentence boundaries (up to ~195 chars) so emergency
 * fallback TTS avoids chopping phrases mid-breath across EN, SV, IT, and ES.
 */
function splitIntoNaturalSentences(text: string): string[] {
  const words = tokenizeParagraphWords(text);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const addedLen = current.length === 0 ? w.length : w.length + 1;

    if (current.length > 0 && currentLen + addedLen > 195) {
      // Look backwards up to 7 words for a natural comma/dash/semicolon split point
      let splitAt = -1;
      for (
        let back = current.length - 1;
        back >= Math.max(2, current.length - 7);
        back--
      ) {
        if (/[,;:—–][”"')\]}»]*$/.test(current[back])) {
          splitAt = back + 1;
          break;
        }
      }
      if (splitAt > 0 && splitAt < current.length) {
        chunks.push(current.slice(0, splitAt).join(' '));
        const remainder = current.slice(splitAt);
        current = [...remainder, w];
        currentLen = current.join(' ').length;
      } else {
        chunks.push(current.join(' '));
        current = [w];
        currentLen = w.length;
      }
      continue;
    }

    current.push(w);
    currentLen += addedLen;

    const isSentenceEnd =
      /[.!?][”"')\]}»]*$/.test(w) &&
      !/^(?:e\.g\.|i\.e\.|dr\.|dra\.|dott\.|mr\.|mrs\.|ms\.|sr\.|sra\.|sig\.|prof\.|ing\.|avv\.|fig\.|et\.|al\.|vs\.|cf\.|cfr\.|ecc\.|etc\.|es\.|ej\.|no\.|num\.|núm\.|vol\.|p\.|pp\.|pag\.|pagg\.|pág\.|págs\.|s\.|kap\.|cap\.|art\.)$/i.test(
        w
      );

    if (isSentenceEnd) {
      chunks.push(current.join(' '));
      current = [];
      currentLen = 0;
    }
  }

  if (current.length > 0) {
    chunks.push(current.join(' '));
  }

  return chunks;
}

/**
 * Parses MPEG Layer III frame headers to compute exact buffer duration in milliseconds
 * as well as exact acoustic speech onset and offset (excluding encoder silence frames).
 */
function analyzeMp3BufferTiming(buf: Buffer): {
  totalDurationMs: number;
  speechStartMs: number;
  speechEndMs: number;
} {
  const brTableMpeg1 = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
  ];
  const brTableMpeg2 = [
    0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
  ];

  let offset = 0;
  // Skip optional ID3v2 header
  if (
    buf.length >= 10 &&
    buf[0] === 0x49 &&
    buf[1] === 0x44 &&
    buf[2] === 0x33
  ) {
    const id3Size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    offset = 10 + id3Size;
  }

  let totalMs = 0;
  let firstActiveStartMs = -1;
  let lastActiveEndMs = -1;
  let validFrames = 0;

  while (offset + 4 < buf.length) {
    if (buf[offset] === 0xff && (buf[offset + 1] & 0xe0) === 0xe0) {
      const verBits = (buf[offset + 1] >> 3) & 0x03;
      const layerBits = (buf[offset + 1] >> 1) & 0x03;
      const brIdx = (buf[offset + 2] >> 4) & 0x0f;
      const srIdx = (buf[offset + 2] >> 2) & 0x03;
      const padding = (buf[offset + 2] >> 1) & 0x01;

      if (verBits !== 1 && layerBits === 1 && brIdx > 0 && brIdx < 15 && srIdx < 3) {
        const bitrate =
          (verBits === 3 ? brTableMpeg1[brIdx] : brTableMpeg2[brIdx]) * 1000;
        const sampleRate =
          verBits === 3
            ? [44100, 48000, 32000][srIdx]
            : verBits === 2
              ? [22050, 24000, 16000][srIdx]
              : [11025, 12000, 8000][srIdx];
        const samplesPerFrame = verBits === 3 ? 1152 : 576;
        const frameSize =
          Math.floor(((samplesPerFrame / 8) * bitrate) / sampleRate) + padding;

        if (frameSize > 20) {
          const frameDurMs = (samplesPerFrame * 1000) / sampleRate;
          const payloadStart = offset + (verBits === 3 ? 21 : 13);
          const payloadEnd = Math.min(buf.length, offset + frameSize);

          let activeBytes = 0;
          for (let k = payloadStart; k < payloadEnd; k++) {
            const v = buf[k];
            if (v !== 0x00 && v !== 0xff && v !== 0xaa && v !== 0x55) {
              activeBytes++;
            }
          }

          if (activeBytes > 12) {
            if (firstActiveStartMs < 0) firstActiveStartMs = totalMs;
            lastActiveEndMs = totalMs + frameDurMs;
          }

          totalMs += frameDurMs;
          validFrames++;
          offset += frameSize;
          continue;
        }
      }
    }
    offset++;
  }

  if (validFrames === 0 || totalMs <= 0) {
    const fallbackMs = buf.length / 8.0;
    return {
      totalDurationMs: fallbackMs,
      speechStartMs: Math.min(35, fallbackMs * 0.04),
      speechEndMs: Math.max(60, fallbackMs - Math.min(85, fallbackMs * 0.08)),
    };
  }

  return {
    totalDurationMs: totalMs,
    speechStartMs: firstActiveStartMs >= 0 ? firstActiveStartMs : 24,
    speechEndMs:
      lastActiveEndMs > firstActiveStartMs
        ? lastActiveEndMs
        : Math.max(48, totalMs - 48),
  };
}

function buildWeightedTimingsForBuffer(
  sourceTokens: string[],
  mp3Buffer: Buffer
): WordTiming[] {
  const { speechStartMs, speechEndMs } = analyzeMp3BufferTiming(mp3Buffer);
  const activeSpeechMs = Math.max(60, speechEndMs - speechStartMs);
  const weighted = sourceTokens.map((w) => ({
    text: w,
    weight: estimateSpokenTokenWeight(w),
  }));
  const totalWeight =
    weighted.reduce((acc, item) => acc + item.weight, 0) || 1;

  const rawTimings: WordTiming[] = [];
  let cursorMs = speechStartMs;
  for (const item of weighted) {
    const durMs = (item.weight / totalWeight) * activeSpeechMs;
    rawTimings.push({
      text: item.text,
      start: Math.round(cursorMs * 100) / 100,
      end: Math.round((cursorMs + durMs) * 100) / 100,
    });
    cursorMs += durMs;
  }
  return alignWordBoundariesToTokens(sourceTokens, rawTimings);
}

function createLinkedTimeoutSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timeout')), timeoutMs);
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

/**
 * Emergency fallback neural MP3 synthesizer using full natural sentences, ID3-stripped
 * seamless MP3 frame concatenation, and exact MPEG frame timing analysis when EdgeTTS
 * WebSocket is completely unreachable after retries.
 */
async function synthesizeSentenceAlignedNeuralMp3(
  sourceTokens: string[],
  spokenText: string,
  voice: string,
  signal?: AbortSignal
): Promise<SynthesizeResult> {
  const voiceLower = String(voice).toLowerCase();
  const tl = voiceLower.startsWith('en-')
    ? 'en'
    : voiceLower.startsWith('it-')
      ? 'it'
      : voiceLower.startsWith('es-')
        ? 'es'
        : 'sv';
  // Always request 1.0x natural prosody so browser pitch-preserved playbackRate controls speed cleanly
  const sentences = splitIntoNaturalSentences(spokenText);

  const sentenceBuffers: Buffer[] = [];
  const rawTimings: WordTiming[] = [];
  let cumulativeMs = 0;
  const fallbackDeadlineMs = Date.now() + 9_000;

  for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
    const sentence = sentences[sIdx];
    if (signal?.aborted) {
      const abortErr = new Error('TTS fallback aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const remainingMs = fallbackDeadlineMs - Date.now();
    if (remainingMs < 500) {
      throw new Error('Neural MP3 fallback time budget exceeded');
    }

    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${tl}&ttsspeed=1.0&q=${encodeURIComponent(
      sentence
    )}`;

    let rawBuf: Buffer | null = null;
    const maxSentenceAttempts = sIdx === 0 ? 1 : 2;
    for (let attempt = 0; attempt < maxSentenceAttempts; attempt++) {
      const perCallMs = Math.min(4_000, Math.max(800, fallbackDeadlineMs - Date.now()));
      const { signal: callSignal, cleanup } = createLinkedTimeoutSignal(perCallMs, signal);
      try {
        const response = await fetch(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          signal: callSignal,
        });
        if (!response.ok) {
          throw new Error(`Neural MP3 HTTP ${response.status}`);
        }
        rawBuf = Buffer.from(await response.arrayBuffer());
        if (rawBuf.length > 0) break;
      } catch (err) {
        if (signal?.aborted || attempt >= maxSentenceAttempts - 1) throw err;
        await new Promise((r) => setTimeout(r, 200));
      } finally {
        cleanup();
      }
    }

    if (!rawBuf || rawBuf.length === 0) {
      throw new Error('Neural MP3 fallback returned empty buffer');
    }

    const cleanMp3Buf = stripId3TagsFromMp3(rawBuf);
    sentenceBuffers.push(cleanMp3Buf);

    const { totalDurationMs, speechStartMs, speechEndMs } =
      analyzeMp3BufferTiming(cleanMp3Buf);
    const activeSpeechMs = Math.max(60, speechEndMs - speechStartMs);

    const sentenceWords = tokenizeParagraphWords(sentence);
    const weighted = sentenceWords.map((w) => ({
      text: w,
      weight: estimateSpokenTokenWeight(w),
    }));
    const totalWeight =
      weighted.reduce((acc, item) => acc + item.weight, 0) || 1;

    let wordCursorMs = cumulativeMs + speechStartMs;
    for (const item of weighted) {
      const durMs = (item.weight / totalWeight) * activeSpeechMs;
      rawTimings.push({
        text: item.text,
        start: Math.round(wordCursorMs * 100) / 100,
        end: Math.round((wordCursorMs + durMs) * 100) / 100,
      });
      wordCursorMs += durMs;
    }

    cumulativeMs += totalDurationMs;
  }

  const combinedMp3 = Buffer.concat(sentenceBuffers);
  return {
    audio_base64: `data:audio/mp3;base64,${combinedMp3.toString('base64')}`,
    words: alignWordBoundariesToTokens(sourceTokens, rawTimings),
    appliedServerRate: false,
    hasExactBoundaries: false,
    engine: 'fallback',
  };
}

async function performNeuralSynthesis(
  cleanText: string,
  safeVoice: string,
  normalizedRate: string,
  priority: TtsPriority = 'high',
  signal?: AbortSignal
): Promise<SynthesizeResult> {
  const sourceTokens = tokenizeParagraphWords(cleanText);
  const speechNormalizedText = formatSpeechTextForTts(sourceTokens);
  if (!/[\p{L}\p{N}]/u.test(speechNormalizedText)) {
    return {
      audio_base64: '',
      words: [],
      appliedServerRate: true,
      hasExactBoundaries: false,
      engine: 'edge',
      skipped: true,
    };
  }
  const voiceLocale = extractVoiceLocale(safeVoice);
  // Keep per-attempt timeout crisp so foreground retries + fallback always finish well before client timeout,
  // and low-priority prefetches never stall an adopting foreground request.
  const maxAttempts = priority === 'high' ? 3 : 2;
  const perAttemptTimeoutMs = 4_500;

  // 1. Primary Studio Neural TTS: Microsoft Edge Neural TTS (96kbps HD MP3, locale-accurate SSML, WordBoundary)
  try {
    let edgeResult: {
      mp3Buffer: Buffer;
      rawBoundaries: { offset?: number; duration?: number; text?: string }[];
    } | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal?.aborted) {
        const abortErr = new Error('TTS request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      try {
        edgeResult = await runSerializedEdgeTts(
          async () => {
            const tts = new LangAwareEdgeTTS({
              headers: {
                'Accept-Language': `${voiceLocale},${voiceLocale.split('-')[0]};q=0.9`,
              },
            });
            await withSynthesisTimeout(
              tts.synthesize(speechNormalizedText, safeVoice, {
                rate: normalizedRate,
                outputFormat:
                  Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
              }),
              perAttemptTimeoutMs,
              'EdgeTTS WebSocket timeout'
            );
            const mp3Buffer = tts.toBuffer();
            const rawBoundaries = tts.getWordBoundaries
              ? tts.getWordBoundaries()
              : [];
            if (mp3Buffer && mp3Buffer.length > 0) {
              return { mp3Buffer, rawBoundaries };
            }
            return null;
          },
          priority,
          signal
        );
        if (edgeResult) break;
        break;
      } catch (err) {
        if (signal?.aborted) throw err;
        const isLastAttempt = attempt >= maxAttempts - 1;
        if (isLastAttempt) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err || '');
        const isRateLimitOrHandshake =
          /429|403|HANDSHAKE|WebSocket|ECONNRESET|timeout/i.test(msg);
        if (isRateLimitOrHandshake && attempt === 0) {
          await withSynthesisTimeout(
            new LangAwareEdgeTTS().calibrateClock().catch(() => false),
            2_200,
            'EdgeTTS clock calibration timeout'
          ).catch(() => false);
        }
        if (signal?.aborted) throw err;
        const baseBackoffMs = Math.round(280 * Math.pow(1.6, attempt));
        const jitterMs = Math.floor(Math.random() * 90);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbortSleep);
            resolve();
          }, baseBackoffMs + jitterMs);
          const onAbortSleep = () => {
            clearTimeout(timer);
            resolve();
          };
          signal?.addEventListener('abort', onAbortSleep, { once: true });
        });
        if (signal?.aborted) {
          const abortErr = new Error('TTS request aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
      }
    }

    if (edgeResult && edgeResult.mp3Buffer.length > 0) {
      const base64Mp3 = edgeResult.mp3Buffer.toString('base64');

      // Voice-lock: even if WordBoundary events were empty for a short/symbolic snippet,
      // preserve the exact same EdgeTTS studio voice rather than switching to fallback TTS!
      if (edgeResult.rawBoundaries.length > 0) {
        const rawWords: WordTiming[] = edgeResult.rawBoundaries.map(
          (wb: { offset?: number; duration?: number; text?: string }) => {
            const offsetTicks = Number(wb.offset || 0);
            const durationTicks = Number(wb.duration || 0);
            const startMs = Math.round((offsetTicks / 10000) * 100) / 100;
            const durationMs = Math.max(28, durationTicks / 10000);
            const endMs = Math.round((startMs + durationMs) * 100) / 100;
            return {
              text: String(wb.text || ''),
              start: startMs,
              end: endMs,
            };
          }
        );

        const alignedWords = alignWordBoundariesToTokens(sourceTokens, rawWords);
        return {
          audio_base64: `data:audio/mp3;base64,${base64Mp3}`,
          words: alignedWords,
          appliedServerRate: true,
          hasExactBoundaries: true,
          engine: 'edge',
        };
      }

      return {
        audio_base64: `data:audio/mp3;base64,${base64Mp3}`,
        words: buildWeightedTimingsForBuffer(sourceTokens, edgeResult.mp3Buffer),
        appliedServerRate: true,
        hasExactBoundaries: false,
        engine: 'edge',
      };
    }
  } catch (edgeErr) {
    if (signal?.aborted || priority === 'low') {
      // Never poison cache or serve a mismatched fallback voice for background prefetches / aborted requests
      throw edgeErr;
    }
    // Foreground playback falls through cleanly to ID3-sanitized neural MP3 emergency fallback
  }

  if (priority === 'low') {
    throw new Error('Prefetch skipped: primary neural voice temporarily busy.');
  }

  // 2. Emergency sentence-level MPEG-frame-calibrated Neural MP3 fallback
  return synthesizeSentenceAlignedNeuralMp3(
    sourceTokens,
    speechNormalizedText,
    safeVoice,
    signal
  );
}

interface TrackedTtsJob {
  cacheKey: string;
  priority: TtsPriority;
  promise: Promise<SynthesizeResult>;
  controller: AbortController;
  waiters: number;
}

const trackedHighServerTts = new Map<string, TrackedTtsJob>();
const trackedLowServerTts = new Map<string, TrackedTtsJob>();

function abortTrackedJobIfUnwatched(job: TrackedTtsJob): void {
  if (job.waiters > 0) return;
  const map =
    job.priority === 'high' ? trackedHighServerTts : trackedLowServerTts;
  if (map.get(job.cacheKey) === job) {
    map.delete(job.cacheKey);
  }
  job.controller.abort();
}

function sanitizeTtsVoice(rawVoice: unknown): string {
  const candidate = String(rawVoice || '').trim();
  return /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+$/.test(candidate)
    ? candidate
    : 'en-US-JennyNeural';
}

function buildServerTtsCacheKey(
  safeVoice: string,
  normalizedRate: string,
  cleanText: string
): string {
  return `v2-96k::${safeVoice}::${normalizedRate}::${cleanText}`;
}

let activePrewarmSessionId = 0;
let activePrewarmJob: TrackedTtsJob | null = null;

function startLowPriorityTrackedTtsJob(
  cacheKey: string,
  cleanText: string,
  safeVoice: string,
  normalizedRate: string
): TrackedTtsJob {
  const existing = trackedLowServerTts.get(cacheKey);
  if (existing && !existing.controller.signal.aborted) return existing;
  if (existing) {
    trackedLowServerTts.delete(cacheKey);
  }

  const controller = new AbortController();
  const promise = performNeuralSynthesis(
    cleanText,
    safeVoice,
    normalizedRate,
    'low',
    controller.signal
  )
    .then((result) => {
      if (
        result.engine === 'edge' &&
        !result.skipped &&
        result.audio_base64
      ) {
        setBoundedCache(
          serverTtsCache,
          cacheKey,
          result,
          MAX_TTS_CACHE_ENTRIES
        );
      }
      return result;
    })
    .finally(() => {
      if (trackedLowServerTts.get(cacheKey)?.promise === promise) {
        trackedLowServerTts.delete(cacheKey);
      }
    });
  const job: TrackedTtsJob = {
    cacheKey,
    priority: 'low',
    promise,
    controller,
    waiters: 0,
  };
  trackedLowServerTts.set(cacheKey, job);
  return job;
}

async function runDocumentPrewarmLoop(
  sessionId: number,
  paragraphs: string[],
  safeVoice: string,
  normalizedRate: string
): Promise<void> {
  for (const cleanText of paragraphs) {
    if (sessionId !== activePrewarmSessionId) return;

    const cacheKey = buildServerTtsCacheKey(
      safeVoice,
      normalizedRate,
      cleanText
    );
    const activeHigh = trackedHighServerTts.get(cacheKey);
    const activeLow = trackedLowServerTts.get(cacheKey);
    if (
      serverTtsCache.has(cacheKey) ||
      (activeHigh && !activeHigh.controller.signal.aborted) ||
      (activeLow && !activeLow.controller.signal.aborted)
    ) {
      continue;
    }

    while (
      sessionId === activePrewarmSessionId &&
      (highPriorityTtsQueue.length > 0 ||
        isHighTtsQueueRunning ||
        trackedHighServerTts.size > 0)
    ) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (sessionId !== activePrewarmSessionId) return;

    try {
      const job = startLowPriorityTrackedTtsJob(
        cacheKey,
        cleanText,
        safeVoice,
        normalizedRate
      );
      activePrewarmJob = job;
      await job.promise;
    } catch {
      // Best-effort background prewarm: ignore transient errors on single paragraphs
    } finally {
      if (activePrewarmJob?.cacheKey === cacheKey) {
        activePrewarmJob = null;
      }
    }
  }
}

// Whole-document background pre-warming (POST /api/tts/prewarm)
app.post('/api/tts/prewarm', (req, res) => {
  const {
    paragraphs,
    voice = 'en-US-JennyNeural',
    rate = '+0%',
  } = req.body || {};

  if (!Array.isArray(paragraphs)) {
    return res.status(400).json({ error: 'paragraphs must be an array.' });
  }

  const normalizedRate = normalizeSsmlRate(rate);
  const safeVoice = sanitizeTtsVoice(voice);

  const uniqueParagraphs: string[] = [];
  const seen = new Set<string>();
  for (const raw of paragraphs) {
    if (uniqueParagraphs.length >= 250) break;
    if (typeof raw !== 'string') continue;
    const cleanText = raw.trim().slice(0, 8000);
    if (!cleanText || !/[\p{L}\p{N}]/u.test(cleanText)) continue;
    if (seen.has(cleanText)) continue;
    seen.add(cleanText);
    uniqueParagraphs.push(cleanText);
  }

  let alreadyCached = 0;
  const pending: string[] = [];
  for (const cleanText of uniqueParagraphs) {
    const key = buildServerTtsCacheKey(safeVoice, normalizedRate, cleanText);
    if (serverTtsCache.has(key)) {
      alreadyCached += 1;
    } else {
      pending.push(cleanText);
    }
  }

  const sessionId = ++activePrewarmSessionId;
  if (activePrewarmJob) {
    abortTrackedJobIfUnwatched(activePrewarmJob);
    activePrewarmJob = null;
  }
  if (pending.length > 0) {
    void runDocumentPrewarmLoop(sessionId, pending, safeVoice, normalizedRate);
  }

  return res.status(202).json({
    ok: true,
    queued: pending.length,
    alreadyCached,
    total: uniqueParagraphs.length,
  });
});

// Neural TTS Endpoint (POST /synthesize)
app.post('/synthesize', async (req, res) => {
  let clientClosed = false;
  let activeJob: TrackedTtsJob | null = null;
  const onClose = () => {
    // On Node 24+, listen on `res` (not `req`, which closes as soon as express.json reads the body)
    if (res.writableFinished || res.writableEnded) return;
    clientClosed = true;
    if (activeJob) {
      activeJob.waiters = Math.max(0, activeJob.waiters - 1);
      abortTrackedJobIfUnwatched(activeJob);
    }
  };
  res.on('close', onClose);

  try {
    const {
      text,
      voice = 'en-US-JennyNeural',
      rate = '+0%',
      priority = 'high',
    } = req.body || {};

    if (typeof text !== 'string' && text !== undefined && text !== null) {
      return res.status(400).json({ error: 'Text must be a string.' });
    }
    const cleanText = String(text || '').trim().slice(0, 8000);
    if (!cleanText) {
      return res.status(400).json({ error: 'Text cannot be empty.' });
    }
    if (!/[\p{L}\p{N}]/u.test(cleanText)) {
      return res.json({
        audio_base64: '',
        words: [],
        appliedServerRate: true,
        hasExactBoundaries: false,
        engine: 'edge',
        skipped: true,
      });
    }

    const normalizedRate = normalizeSsmlRate(rate);
    const safeVoice = sanitizeTtsVoice(voice);
    const safePriority: TtsPriority = priority === 'low' ? 'low' : 'high';
    const cacheKey = buildServerTtsCacheKey(
      safeVoice,
      normalizedRate,
      cleanText
    );

    const cached = serverTtsCache.get(cacheKey);
    if (cached) {
      setBoundedCache(serverTtsCache, cacheKey, cached, MAX_TTS_CACHE_ENTRIES);
      return res.json(cached);
    }

    // Never let a failing low-priority prefetch poison a foreground high-priority request:
    // if a low-priority prefetch is already running for this key and succeeds, reuse it,
    // otherwise transparently run a full high-priority synthesis with fallback.
    if (safePriority === 'high') {
      let job = trackedHighServerTts.get(cacheKey);
      if (job?.controller.signal.aborted) {
        trackedHighServerTts.delete(cacheKey);
        job = undefined;
      }
      if (!job) {
        const rawLow = trackedLowServerTts.get(cacheKey);
        const existingLow =
          rawLow && !rawLow.controller.signal.aborted ? rawLow : undefined;
        const controller = new AbortController();
        const startHigh = () =>
          performNeuralSynthesis(
            cleanText,
            safeVoice,
            normalizedRate,
            'high',
            controller.signal
          ).then((result) => {
            if (
              result.engine === 'edge' &&
              !result.skipped &&
              result.audio_base64
            ) {
              setBoundedCache(
                serverTtsCache,
                cacheKey,
                result,
                MAX_TTS_CACHE_ENTRIES
              );
            }
            return result;
          });

        const promise = (
          existingLow
            ? existingLow.promise.catch(() => startHigh())
            : startHigh()
        ).finally(() => {
          if (trackedHighServerTts.get(cacheKey)?.promise === promise) {
            trackedHighServerTts.delete(cacheKey);
          }
        });
        job = {
          cacheKey,
          priority: 'high',
          promise,
          controller,
          waiters: 0,
        };
        trackedHighServerTts.set(cacheKey, job);
      }

      job.waiters += 1;
      activeJob = job;
      const result = await job.promise;
      if (clientClosed || res.writableEnded) return;
      return res.json(result);
    }

    // Low-priority background prefetch path
    const existingHigh = trackedHighServerTts.get(cacheKey);
    if (existingHigh && !existingHigh.controller.signal.aborted) {
      existingHigh.waiters += 1;
      activeJob = existingHigh;
      const result = await existingHigh.promise;
      if (clientClosed || res.writableEnded) return;
      return res.json(result);
    }

    const lowJob = startLowPriorityTrackedTtsJob(
      cacheKey,
      cleanText,
      safeVoice,
      normalizedRate
    );

    lowJob.waiters += 1;
    activeJob = lowJob;
    const result = await lowJob.promise;
    if (clientClosed || res.writableEnded) return;
    return res.json(result);
  } catch (error: unknown) {
    if (clientClosed || res.writableEnded) return;
    const isLowPriority = req.body?.priority === 'low';
    if (isLowPriority) {
      return res.json({
        audio_base64: '',
        words: [],
        appliedServerRate: true,
        hasExactBoundaries: false,
        engine: 'edge',
        prefetchDeferred: true,
      });
    }
    const errMsg =
      error instanceof Error
        ? error.message
        : 'Could not synthesize neural speech.';
    const isUpstreamUnavailable =
      /timeout|fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|WebSocket|Neural MP3|Prefetch skipped/i.test(
        errMsg
      );
    console.warn('TTS /synthesize unavailable:', errMsg);
    return res.status(isUpstreamUnavailable ? 503 : 500).json({
      error: errMsg,
    });
  } finally {
    res.off('close', onClose);
  }
});

// Ordförklaring + sammanhang + 3 användningsexempel (lokal kuraterad ordlista först, därefter gratis publik ordbok via delad wordLookup-modul)
const wordExplanationCache = new Map<string, RichWordExplanation>();

app.post('/api/word-explain', async (req, res) => {
  const {
    word = '',
    sentenceContext = '',
    preferredLanguage,
    docLang,
  } = req.body || {};

  const rawCleaned = String(word)
    .replace(/^[("""'«»¿¡([{]+|[.,!?;:"""'«»)\]}]+$/g, '')
    .trim()
    .slice(0, 120);

  if (!rawCleaned) {
    return res.status(400).json({ error: 'Inget ord angavs.' });
  }

  const validPreferred =
    preferredLanguage === 'sv' ||
    preferredLanguage === 'en' ||
    preferredLanguage === 'it' ||
    preferredLanguage === 'es'
      ? (preferredLanguage as SupportedWordLang)
      : undefined;

  const validDocLangHint =
    docLang === 'sv' ||
    docLang === 'en' ||
    docLang === 'it' ||
    docLang === 'es'
      ? (docLang as SupportedWordLang)
      : undefined;

  const targetLang: SupportedWordLang = detectWordLanguage(
    rawCleaned,
    String(sentenceContext || ''),
    validPreferred,
    validDocLangHint
  );

  const cleanWord =
    targetLang === 'it'
      ? rawCleaned.replace(
          /^(?:l|un|d|dell|nell|all|sull|dall|quell|c)['’]/i,
          ''
        ) || rawCleaned
      : rawCleaned;

  const normalizedCtx = String(sentenceContext || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const cacheKey = `${targetLang}::${cleanWord.toLowerCase()}::${normalizedCtx}`;
  const cached = wordExplanationCache.get(cacheKey);
  if (cached) {
    setBoundedCache(wordExplanationCache, cacheKey, cached, MAX_WORD_CACHE_ENTRIES);
    return res.json(cached);
  }

  const result = await resolveWordExplanation({
    word: rawCleaned,
    sentenceContext: String(sentenceContext || ''),
    preferredLanguage: validPreferred,
    docLang: validDocLangHint,
  });

  if (!result) {
    return res.status(400).json({ error: 'Inget ord angavs.' });
  }

  if (result.source === 'curated' || result.source === 'live') {
    setBoundedCache(
      wordExplanationCache,
      cacheKey,
      result.explanation,
      MAX_WORD_CACHE_ENTRIES
    );
  }

  return res.json(result.explanation);
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Pre-calibrate EdgeTTS clock skew in the background for instant first-request synthesis
  void new LangAwareEdgeTTS().calibrateClock().catch(() => undefined);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Lector AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

