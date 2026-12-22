import { Capacitor } from '@capacitor/core';
import { hasExplicitApiServerUrl } from './apiClient.ts';

export interface NativeVoiceInfo {
  voiceURI?: string;
  name?: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export interface NativeRangeStartEvent {
  start: number;
  end: number;
  spokenWord?: string;
}

export interface NativeTtsSpeakOptions {
  text: string;
  lang?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  voice?: number;
  queueStrategy?: number;
}

export interface NativeTtsPlugin {
  speak(options: NativeTtsSpeakOptions): Promise<void>;
  stop(): Promise<void>;
  getSupportedLanguages?(): Promise<{ languages: string[] }>;
  getSupportedVoices?(): Promise<{ voices: NativeVoiceInfo[] }>;
  isLanguageSupported?(options: { lang: string }): Promise<{ supported: boolean }>;
  addListener?(
    eventName: 'onRangeStart',
    listenerFunc: (info: NativeRangeStartEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface NativeSpeechTokenItem {
  wordIdx: number;
  text: string;
}

export interface NativeSpeechChunk {
  items: NativeSpeechTokenItem[];
  text: string;
  offsets: Array<{ charStart: number; charEnd: number; wordIdx: number }>;
}

let testPluginOverride: NativeTtsPlugin | null = null;
let testNativePlatformOverride: boolean | null = null;
let testRemoteServerOverride: boolean | null = null;
let testOfflineOverride: boolean | null = null;
let cachedPluginPromise: Promise<NativeTtsPlugin | null> | null = null;
let cachedVoices: NativeVoiceInfo[] | null = null;

export function setNativeTtsPluginForTest(plugin: NativeTtsPlugin | null): void {
  testPluginOverride = plugin;
  cachedVoices = null;
}

export function setNativePlatformOverrideForTest(
  isNative: boolean | null
): void {
  testNativePlatformOverride = isNative;
  cachedVoices = null;
}

export function setRemoteServerOverrideForTest(
  hasRemoteServer: boolean | null
): void {
  testRemoteServerOverride = hasRemoteServer;
}

export function setDeviceOfflineOverrideForTest(
  isOffline: boolean | null
): void {
  testOfflineOverride = isOffline;
}

export function isCapacitorNativePlatform(): boolean {
  if (testNativePlatformOverride !== null) {
    return testNativePlatformOverride;
  }
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isDeviceOffline(): boolean {
  if (testOfflineOverride !== null) {
    return testOfflineOverride;
  }
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch {
    return false;
  }
}

function hasConfiguredRemoteServer(override?: boolean): boolean {
  if (override !== undefined) return override;
  if (testRemoteServerOverride !== null) return testRemoteServerOverride;
  return hasExplicitApiServerUrl();
}

/**
 * Returns true when running inside the installed Android/iOS APK WITH an
 * explicit remote voice server URL configured (`VITE_API_BASE_URL` or custom URL).
 */
export function isNativeWithRemoteVoiceServer(options?: {
  isNative?: boolean;
  hasServerUrl?: boolean;
}): boolean {
  const isNative = options?.isNative ?? isCapacitorNativePlatform();
  if (!isNative) return false;
  return hasConfiguredRemoteServer(options?.hasServerUrl);
}

/**
 * Uses the on-device Capacitor TextToSpeech plugin exclusively when running
 * inside the installed Android/iOS APK and no external TTS server URL is configured.
 * If `VITE_API_BASE_URL` or a custom saved server URL is configured, returns
 * `false` so the app uses studio Edge neural voices via that server (falling back
 * temporarily to on-device voices while the server wakes up or when offline).
 */
export function shouldUseNativeDeviceTts(options?: {
  isNative?: boolean;
  hasServerUrl?: boolean;
}): boolean {
  const isNative = options?.isNative ?? isCapacitorNativePlatform();
  if (!isNative) return false;
  return !hasConfiguredRemoteServer(options?.hasServerUrl);
}

export async function loadNativeTtsPlugin(): Promise<NativeTtsPlugin | null> {
  if (testPluginOverride) {
    return testPluginOverride;
  }
  if (!isCapacitorNativePlatform()) {
    return null;
  }
  if (!cachedPluginPromise) {
    cachedPluginPromise = import('@capacitor-community/text-to-speech')
      .then((mod) => (mod?.TextToSpeech as unknown as NativeTtsPlugin) || null)
      .catch(() => null);
  }
  return cachedPluginPromise;
}

function normalizeLocaleTag(tag?: string): string {
  return String(tag || '')
    .trim()
    .replace(/_/g, '-')
    .toLowerCase();
}

export function getDisplayLanguageName(lang: string): string {
  const prefix = normalizeLocaleTag(lang).split('-')[0];
  switch (prefix) {
    case 'sv':
      return 'Swedish';
    case 'es':
      return 'Spanish';
    case 'it':
      return 'Italian';
    case 'en':
    default:
      return 'English';
  }
}

/**
 * Selects the best installed device voice index for `lang` from `getSupportedVoices()`.
 * Prefers offline/local voices matching the exact locale (e.g. `sv-SE`), then same
 * language prefix (`sv`). Maps `voiceSlotIndex` across matching installed voices so
 * switching voice presets in the UI can pick among multiple tablet voices if available.
 */
export function resolveNativeVoiceIndex(
  voices: NativeVoiceInfo[],
  lang: string,
  voiceSlotIndex: number = 0
): number | undefined {
  if (!Array.isArray(voices) || voices.length === 0) return undefined;

  const targetExact = normalizeLocaleTag(lang);
  const targetPrefix = targetExact.split('-')[0];
  if (!targetPrefix) return undefined;

  const scored: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    const vTag = normalizeLocaleTag(v?.lang);
    if (!vTag) continue;
    const isExact = vTag === targetExact;
    const isPrefix = vTag === targetPrefix || vTag.startsWith(`${targetPrefix}-`);
    if (!isExact && !isPrefix) continue;

    let score = 0;
    if (isExact) score += 100;
    else score += 50;
    if (v.localService !== false) score += 20;
    if (v.default) score += 5;
    scored.push({ idx: i, score });
  }

  if (scored.length === 0) return undefined;
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const safeSlot = Math.max(0, Math.floor(voiceSlotIndex));
  return scored[safeSlot % scored.length].idx;
}

export async function getCachedNativeVoices(
  plugin: NativeTtsPlugin
): Promise<NativeVoiceInfo[]> {
  if (cachedVoices && cachedVoices.length > 0) {
    return cachedVoices;
  }
  if (typeof plugin.getSupportedVoices !== 'function') {
    return [];
  }
  try {
    const res = await plugin.getSupportedVoices();
    const list = Array.isArray(res?.voices) ? res.voices : [];
    if (list.length > 0) {
      cachedVoices = list;
    }
    return list;
  } catch {
    return [];
  }
}

/**
 * Splits spoken paragraph tokens into natural sentence-sized chunks (<= 260 chars)
 * so Android native TextToSpeech starts promptly and highlights stay tightly aligned.
 */
export function buildNativeSpeechChunks(
  items: NativeSpeechTokenItem[],
  maxChunkChars: number = 260
): NativeSpeechChunk[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const rawGroups: NativeSpeechTokenItem[][] = [];
  let current: NativeSpeechTokenItem[] = [];
  let currentLen = 0;

  for (const item of items) {
    const nextLen = currentLen + item.text.length + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && nextLen > maxChunkChars) {
      rawGroups.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(item);
    currentLen += item.text.length + (current.length > 1 ? 1 : 0);

    const endsSentence = /[.!?…]["”’')\]]*$/.test(item.text);
    const endsClause = /[,;:—–]["”’')\]]*$/.test(item.text);
    if (
      (endsSentence && currentLen >= 55) ||
      (endsClause && currentLen >= Math.floor(maxChunkChars * 0.72))
    ) {
      rawGroups.push(current);
      current = [];
      currentLen = 0;
    }
  }

  if (current.length > 0) {
    rawGroups.push(current);
  }

  return rawGroups.map((group) => {
    const offsets: Array<{ charStart: number; charEnd: number; wordIdx: number }> =
      [];
    let text = '';
    for (const item of group) {
      if (text.length > 0) text += ' ';
      const charStart = text.length;
      text += item.text;
      offsets.push({
        charStart,
        charEnd: text.length,
        wordIdx: item.wordIdx,
      });
    }
    return { items: group, text, offsets };
  });
}

/**
 * Estimates per-word onset offsets (ms) within a spoken chunk when the device's
 * TTS engine does not emit `onRangeStart` word boundary callbacks.
 */
export function estimateNativeWordOffsetsMs(
  items: NativeSpeechTokenItem[],
  rate: number
): number[] {
  const safeRate = Math.max(0.5, Math.min(2.0, Number.isFinite(rate) ? rate : 1.0));
  const offsets: number[] = [];
  let cursorMs = 0;

  for (let i = 0; i < items.length; i++) {
    offsets.push(Math.round(cursorMs));
    const tok = items[i].text || '';
    const letterCount = tok.replace(/[^\p{L}\p{N}]/gu, '').length;
    const effectiveChars = Math.max(2, letterCount || tok.length);
    let durMs = (effectiveChars * 56 + 70) / safeRate;
    if (/[.!?…]["”’')\]]*$/.test(tok)) {
      durMs += 210 / safeRate;
    } else if (/[,;:—–]["”’')\]]*$/.test(tok)) {
      durMs += 110 / safeRate;
    }
    cursorMs += Math.max(95, durMs);
  }

  return offsets;
}

export function mapRangeStartToWordIndex(
  chunk: NativeSpeechChunk,
  charStart: number
): number {
  if (!chunk.offsets.length) return -1;
  const safeStart = Math.max(0, Number.isFinite(charStart) ? charStart : 0);
  let matched = chunk.offsets[0].wordIdx;
  for (let i = 0; i < chunk.offsets.length; i++) {
    const off = chunk.offsets[i];
    if (safeStart >= off.charStart && safeStart < off.charEnd) {
      return off.wordIdx;
    }
    if (off.charStart <= safeStart) {
      matched = off.wordIdx;
    } else {
      break;
    }
  }
  return matched;
}

export function formatNativeTtsErrorMessage(
  err: unknown,
  lang: string,
  languageUnsupported: boolean = false,
  platformOverride?: 'ios' | 'android'
): string {
  const langName = getDisplayLanguageName(lang);
  const raw = err instanceof Error ? err.message : String(err || '');

  if (
    languageUnsupported ||
    /not supported|missing|language|locale|voice/i.test(raw)
  ) {
    const isIos =
      platformOverride === 'ios' ||
      (!platformOverride &&
        (() => {
          try {
            return Capacitor.getPlatform() === 'ios';
          } catch {
            return false;
          }
        })());
    if (isIos) {
      return `${langName} voice is not available on this device. Install ${langName} voices in iOS Settings → Accessibility → Spoken Content → Voices.`;
    }
    return `${langName} voice is not available on this device. Install ${langName} speech data in Android settings.`;
  }

  return `Read-aloud voice failed to start on this device (${langName}).`;
}
