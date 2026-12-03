import { useEffect, useState } from 'react';

import { shouldUseSheet, SHEET_POINTER, SHEET_NARROW } from '../lib/sheetMode';

function prefersSheet() {
  if (typeof window === 'undefined') return false;
  return shouldUseSheet({
    coarse: window.matchMedia(SHEET_POINTER).matches,
    narrow: window.matchMedia(SHEET_NARROW).matches,
  });
}

export function useSheetMode() {
  const [isSheet, setIsSheet] = useState(prefersSheet);
  useEffect(() => {
    const pointer = window.matchMedia(SHEET_POINTER);
    const narrow = window.matchMedia(SHEET_NARROW);
    const sync = () => setIsSheet(shouldUseSheet({ coarse: pointer.matches, narrow: narrow.matches }));
    sync();
    pointer.addEventListener('change', sync);
    narrow.addEventListener('change', sync);
    return () => {
      pointer.removeEventListener('change', sync);
      narrow.removeEventListener('change', sync);
    };
  }, []);
  return isSheet;
}

// The top edge of everything docked under the transcript: the "Now change
// something" strip when it is showing, otherwise the composer. Only visible
// elements count: when another lab is active, Generate's composer is still in
// the DOM with `hidden`, whose bounding rect would otherwise read 0.
function dockedTop(fallback) {
  const strip = document.querySelector('.chat-container > .lab-change');
  const form = document.querySelector('.message-form');
  const edge = strip?.getClientRects().length
    ? strip
    : (form?.getClientRects().length ? form : null);
  return edge ? edge.getBoundingClientRect().top : fallback;
}

function observeSurfaceEdges(apply) {
  apply();
  const vv = window.visualViewport;
  const form = document.querySelector('.message-form');
  // The transcript resizes when the strip above the composer comes or goes.
  const transcript = document.querySelector('.messages-container');
  const observer = typeof ResizeObserver !== 'undefined' && form ? new ResizeObserver(apply) : null;
  observer?.observe(form);
  if (transcript) observer?.observe(transcript);
  window.addEventListener('resize', apply);
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', apply);
    vv?.removeEventListener('resize', apply);
    vv?.removeEventListener('scroll', apply);
  };
}

export function useAnchoredSurface({ ref, isSheet, anchor, remeasureKey }) {
  useEffect(() => {
    if (!ref.current) return;
    const card = ref.current;
    if (isSheet) {
      card.style.top = '';
      card.style.left = '';
      card.style.overflowY = '';
      return;
    }
    const apply = () => {
      if (!ref.current) return;
      // Layout size, not getBoundingClientRect(): the entrance animation scales
      // the card, and a remeasure that lands mid-animation (mode toggle, a
      // sheet/popover flip) would otherwise read the shrunken box and misplace
      // the card by a few px. offsetWidth/Height ignore transforms.
      const viewportWidth = window.innerWidth;
      const padding = 12;
      const header = document.querySelector('.chat-header');
      const chromeBottom = header?.getBoundingClientRect().bottom ?? 0;
      const topSafe = Math.max(padding, chromeBottom + 8);
      // Stay above whatever is docked under the transcript when Generate is
      // active; in other labs (like Tools) use the full viewport height.
      const bottomSafe = dockedTop(window.innerHeight - 4) - 8;
      // On a short window the card may not fit between the header and the
      // dock; cap it there and let it scroll inside rather than cover the
      // chips and the send button. Measure the natural height first.
      card.style.maxHeight = '';
      card.style.overflowY = '';
      const room = Math.max(160, Math.floor(bottomSafe - topSafe));
      if (card.offsetHeight > room) {
        card.style.maxHeight = `${room}px`;
        card.style.overflowY = 'auto';
      }
      const rect = { width: card.offsetWidth, height: card.offsetHeight };

      // Prefer below the token so the card does not cover the header.
      let top = anchor.y + 20;
      let left = anchor.x - (rect.width / 2);

      if (top + rect.height > bottomSafe) {
        top = anchor.y - rect.height - 8;
      }
      if (top < topSafe) {
        top = topSafe;
      }
      if (top + rect.height > bottomSafe) {
        top = Math.max(topSafe, bottomSafe - rect.height);
      }

      // Keep the popover horizontally aligned within the chat panel's bounds.
      // The header spans the panel's full width, so its rect is the panel's
      // horizontal extent.
      const panel = header?.getBoundingClientRect();
      const leftSafe = (panel?.left ?? 0) + padding;
      const rightSafe = (panel?.right ?? viewportWidth) - padding;
      left = Math.max(leftSafe, Math.min(left, rightSafe - rect.width));

      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    };
    return observeSurfaceEdges(apply);
  }, [ref, anchor, isSheet, remeasureKey]);

  // `bottom` on a fixed element is measured from the layout viewport, which iOS
  // does not shrink for the keyboard; `visualViewport.offsetTop + height` is
  // the bottom of what is actually visible, so mobile sheets dock cleanly to
  // the bottom of the visual viewport (rising above the keyboard if open) and
  // never cross into `.chat-header`.
  useEffect(() => {
    if (!isSheet) {
      const card = ref.current;
      // maxHeight belongs to the popover effect above in this mode.
      if (card) card.style.bottom = '';
      return undefined;
    }
    const vv = window.visualViewport;
    const apply = () => {
      const card = ref.current;
      if (!card) return;
      const vvTop = vv ? vv.offsetTop : 0;
      const vvHeight = vv ? vv.height : window.innerHeight;
      const viewportBottom = vvTop + vvHeight;
      const header = document.querySelector('.chat-header');
      const chromeBottom = header?.getBoundingClientRect().bottom ?? vvTop;
      const topSafe = Math.max(vvTop + 8, chromeBottom + 8);
      const bottomGap = 8;
      card.style.bottom = `${Math.max(0, window.innerHeight - viewportBottom) + bottomGap}px`;
      const available = Math.max(0, Math.floor(viewportBottom - bottomGap - topSafe));
      const heightRatio = vvHeight < 640 ? 0.78 : 0.68;
      card.style.maxHeight = `${Math.min(available, Math.round(vvHeight * heightRatio))}px`;
    };
    return observeSurfaceEdges(apply);
  }, [ref, isSheet, remeasureKey]);
}
