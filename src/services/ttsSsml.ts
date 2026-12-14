import { normalizeTokenForSpeech } from './wordAlignment.ts';

/**
 * Extracts the BCP-47 locale (e.g. `es-ES`, `it-IT`, `sv-SE`, `en-US`)
 * from a Microsoft Edge neural voice short name (e.g. `es-ES-ElviraNeural`).
 */
export function extractVoiceLocale(voice: string): string {
  const match = String(voice || '')
    .trim()
    .match(/^([a-z]{2,3}-[A-Z]{2})(?:-|$)/);
  return match ? match[1] : 'en-US';
}

/**
 * Escapes XML special characters for SSML and normalizes Unicode to NFC so
 * decomposed Spanish/Italian diacritics (e.g. `e\u0301`, `o\u0300`, `n\u0303`)
 * are sent as canonical precomposed characters (`é`, `ò`, `ñ`).
 */
export function escapeSsmlXml(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Normalizes an EdgeTTS rate option into SSML percentage form (`+0%`, `-20%`, `+50%`).
 */
export function normalizeSsmlRate(rate?: string | number): string {
  if (typeof rate === 'number' && Number.isFinite(rate)) {
    const clamped = Math.max(-50, Math.min(100, Math.round(rate)));
    return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
  }
  const parsed = parseFloat(String(rate ?? '0').replace('%', ''));
  if (!Number.isFinite(parsed)) return '+0%';
  const clamped = Math.max(-50, Math.min(100, Math.round(parsed)));
  return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
}

/**
 * Normalizes an EdgeTTS pitch option into SSML Hz form (`+0Hz`, `-10Hz`).
 */
export function normalizeSsmlPitch(pitch?: string | number): string {
  if (typeof pitch === 'number' && Number.isFinite(pitch)) {
    const clamped = Math.max(-100, Math.min(100, Math.round(pitch)));
    return clamped >= 0 ? `+${clamped}Hz` : `${clamped}Hz`;
  }
  const str = String(pitch ?? '+0Hz').trim();
  if (/^[+-]?\d{1,3}(?:\.\d+)?Hz$/.test(str)) {
    return str;
  }
  return '+0Hz';
}

/**
 * Normalizes an EdgeTTS volume option into SSML percentage form (`+0%`).
 */
export function normalizeSsmlVolume(volume?: string | number): string {
  if (typeof volume === 'number' && Number.isFinite(volume)) {
    const clamped = Math.max(-100, Math.min(100, Math.round(volume)));
    return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
  }
  const parsed = parseInt(String(volume ?? '0').replace('%', ''), 10);
  if (!Number.isFinite(parsed)) return '+0%';
  const clamped = Math.max(-100, Math.min(100, parsed));
  return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
}

/**
 * Builds clean, compact, locale-accurate SSML for Microsoft Edge Neural TTS.
 * Crucially sets `xml:lang` to the voice's true locale (e.g. `es-ES`, `it-IT`)
 * rather than hardcoding `en-US`, preventing mid-phrase accent/prosody shifts
 * on cognates, numbers, and abbreviations in Spanish and Italian.
 */
export function buildLangAwareSSML(
  text: string,
  voice: string,
  pitch: string | number = '+0Hz',
  rate: string | number = '+0%',
  volume: string | number = '+0%'
): string {
  const safeVoice = String(voice || 'en-US-JennyNeural').trim();
  const xmlLang = extractVoiceLocale(safeVoice);
  const safePitch = normalizeSsmlPitch(pitch);
  const safeRate = normalizeSsmlRate(rate);
  const safeVolume = normalizeSsmlVolume(volume);
  const escapedText = escapeSsmlXml(text).trim();

  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ` +
    `xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${xmlLang}">` +
    `<voice name="${safeVoice}">` +
    `<prosody pitch="${safePitch}" rate="${safeRate}" volume="${safeVolume}">` +
    `${escapedText}` +
    `</prosody></voice></speak>`
  );
}

/**
 * Joins normalized tokens into natural spoken prose for neural TTS while smoothing
 * PDF text-extraction quirks that commonly disrupt Italian and Spanish prosody:
 * - Detached apostrophe elisions (`l' ossigeno` -> `l'ossigeno`, `dell' emoglobina` -> `dell'emoglobina`)
 * - Detached inverted Spanish punctuation (`¿ Por qué ?` -> `¿Por qué?`, `¡ Atención !` -> `¡Atención!`)
 * - Stray whitespace before closing punctuation (`,`, `.`, `;`, `:`, `?`, `!`)
 */
export function formatSpeechTextForTts(tokens: string[]): string {
  const joined = tokens
    .map((tok) => normalizeTokenForSpeech(tok))
    .filter((tok) => tok.length > 0)
    .join(' ');

  return joined
    .normalize('NFC')
    // Rejoin Italian/Romance elided apostrophes separated by PDF extraction (`l' ossigeno`, `un' area`)
    .replace(
      /\b(l|d|c|s|m|t|v|n|gl|un|dell|all|nell|sull|dall|quell|quest|tutt|anch|cos|po)'\s+(?=[\p{L}])/giu,
      "$1'"
    )
    // Attach detached Spanish opening punctuation (`¿ Por` -> `¿Por`, `¡ Atención` -> `¡Atención`)
    .replace(/([¿¡])\s+(?=[\p{L}\p{N}])/gu, '$1')
    // Tighten stray spaces before punctuation that cause unnatural hesitation pauses
    .replace(/\s+([.,;:?!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips leading ID3v2 headers and trailing ID3v1 tags from an MP3 buffer so
 * multi-sentence MP3 frames can be concatenated cleanly without mid-stream header glitches.
 */
export function stripId3TagsFromMp3(buf: Buffer): Buffer {
  if (!buf || buf.length === 0) return buf;

  let start = 0;
  let end = buf.length;

  // Strip one or more leading ID3v2 headers (`ID3` + 2-byte version + 1-byte flags + 4-byte synchsafe size)
  while (
    end - start >= 10 &&
    buf[start] === 0x49 &&
    buf[start + 1] === 0x44 &&
    buf[start + 2] === 0x33
  ) {
    const flags = buf[start + 5];
    const hasFooter = (flags & 0x10) !== 0;
    const tagSize =
      ((buf[start + 6] & 0x7f) << 21) |
      ((buf[start + 7] & 0x7f) << 14) |
      ((buf[start + 8] & 0x7f) << 7) |
      (buf[start + 9] & 0x7f);
    const totalHeader = 10 + tagSize + (hasFooter ? 10 : 0);
    if (start + totalHeader > end) break;
    start += totalHeader;
  }

  // Strip trailing ID3v1 tag (`TAG`, fixed 128 bytes)
  if (
    end - start >= 128 &&
    buf[end - 128] === 0x54 &&
    buf[end - 127] === 0x41 &&
    buf[end - 126] === 0x47
  ) {
    end -= 128;
  }

  if (start === 0 && end === buf.length) {
    return buf;
  }
  return buf.subarray(start, end);
}
