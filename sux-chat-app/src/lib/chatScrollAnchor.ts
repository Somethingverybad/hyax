// Строки — прямые дети position:relative ленты. Их координата внутри
// ленты не меняется от инерции, перемещения окна и анимаций transform.
export type ChatScrollAnchor = { row: HTMLElement; offset: number };

export function captureChatAnchor(scroller: HTMLElement, feed: HTMLElement): ChatScrollAnchor | null {
  const rows = feed.querySelectorAll<HTMLElement>(':scope > [id^="msg-"]');
  if (!rows.length || !scroller.clientHeight) return null;
  const edge = scroller.getBoundingClientRect().top + 8 - feed.getBoundingClientRect().top;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row.offsetTop + row.offsetHeight <= edge) lo = mid + 1;
    else hi = mid;
  }
  const row = rows[lo];
  return { row, offset: row.offsetTop };
}

// Одна и та же вставка может попасть в layout effect, scroll и ResizeObserver.
// Сразу обновляем координату, чтобы повторный вызов ничего не сдвинул.
export function compensateChatAnchor(scroller: HTMLElement, feed: HTMLElement, anchor: ChatScrollAnchor | null) {
  if (!anchor || anchor.row.parentElement !== feed || !scroller.clientHeight) return 0;
  const next = anchor.row.offsetTop;
  const shift = next - anchor.offset;
  anchor.offset = next;
  if (shift) scroller.scrollTop += shift;
  return shift;
}
