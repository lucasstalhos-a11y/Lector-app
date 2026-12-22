/**
 * Pure policy & geometry helpers for the hover-triggered temporary Vocabulary Encyclopedia.
 *
 * - Hovering over any lexical word for 1.7 seconds (1700ms) opens the side encyclopedia
 *   temporarily — works anytime (both during active TTS reading and while paused).
 * - Moving the pointer past the 6px micro-jitter deadzone dismisses the temporary hover
 *   panel immediately without disturbing explicitly clicked/pinned word panels.
 */

export const HOVER_PREFETCH_DELAY_MS = 280;
export const HOVER_ENCYCLOPEDIA_DELAY_MS = 1700;
export const HOVER_POINTER_MOVE_DEADZONE_PX = 6;

export type WordSidebarMode = 'pinned' | 'hover';

/**
 * Returns true if the token contains enough real lexical characters to warrant
 * opening the Vocabulary Encyclopedia on hover (ignoring lone punctuation/symbols).
 */
export function isHoverableWordToken(rawWord: string): boolean {
  const cleaned = String(rawWord || '')
    .replace(
      /^[\u201C\u201D\u2018\u2019"'«»¿¡(\[{—–]+|[.,!?;:\u201C\u201D\u2018\u2019"'«»)\]}—–]+$/g,
      ''
    )
    .trim();
  if (cleaned.length < 2) return false;
  return /[a-zA-Z\u00C0-\u024F]/.test(cleaned);
}

/**
 * Returns true once the pointer moves farther than `deadzonePx` (Euclidean distance)
 * from its hover anchor coordinate. A small deadzone (~6px) prevents microscopic hand
 * tremor from canceling the dwell timer or flickering the temporary encyclopedia shut.
 */
export function hasPointerMovedPastDeadzone(
  anchorX: number,
  anchorY: number,
  clientX: number,
  clientY: number,
  deadzonePx: number = HOVER_POINTER_MOVE_DEADZONE_PX
): boolean {
  const dx = clientX - anchorX;
  const dy = clientY - anchorY;
  return dx * dx + dy * dy > deadzonePx * deadzonePx;
}

/**
 * Decides whether a pointer move should immediately dismiss the currently open sidebar.
 * Only temporary hover-triggered previews auto-dismiss on movement; pinned (clicked)
 * panels remain open until the user explicitly closes them.
 */
export function shouldDismissSidebarOnPointerMove(
  mode: WordSidebarMode,
  hasOpenTarget: boolean,
  anchor: { x: number; y: number } | null,
  clientX: number,
  clientY: number,
  deadzonePx: number = HOVER_POINTER_MOVE_DEADZONE_PX
): boolean {
  if (!hasOpenTarget || mode !== 'hover') return false;
  if (!anchor) return true;
  return hasPointerMovedPastDeadzone(
    anchor.x,
    anchor.y,
    clientX,
    clientY,
    deadzonePx
  );
}

/**
 * Returns true for hover-capable pointers (mouse, stylus/pen, or legacy MouseEvent
 * with an empty/undefined pointerType) and false for finger touch pointers.
 */
export function isHoverCapablePointerType(pointerType?: string | null): boolean {
  if (!pointerType) return true;
  return pointerType === 'mouse' || pointerType === 'pen';
}

/**
 * Returns true when the currently hovered word key still matches the active word key.
 */
export function shouldKeepHoverForSameWord(
  activeWordKey: string | null,
  hoveredWordKey: string | null
): boolean {
  return Boolean(activeWordKey && hoveredWordKey && activeWordKey === hoveredWordKey);
}
