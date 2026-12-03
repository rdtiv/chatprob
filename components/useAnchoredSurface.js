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
// something" strip when it is showing, otherwise the composer.
function dockedTop(fallback) {
  const strip = document.querySelector('.chat-container > .lab-change');
  const form = document.querySelector('.message-form');
  const edge = strip?.getClientRects().length ? strip : form;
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
      // Stay above whatever is docked under the transcript: the "Now change
      // something" strip when it is showing, otherwise the composer.
      const bottomSafe = dockedTop(window.innerHeight - 80) - 8;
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

      // Clamp horizontally to the chat panel, not the viewport: the card is
      // rendered inside the masked transcript scroller, and a mask clips even
      // position: fixed descendants at the panel's edges. The header spans the
      // panel's full width, so its rect is the panel's horizontal extent.
      const panel = header?.getBoundingClientRect();
      const leftSafe = (panel?.left ?? 0) + padding;
      const rightSafe = (panel?.right ?? viewportWidth) - padding;
      left = Math.max(leftSafe, Math.min(left, rightSafe - rect.width));

      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    };
    return observeSurfaceEdges(apply);
  }, [ref, anchor, isSheet, remeasureKey]);

  // `bottom` on a fixed element is measured from the layout viewport, which iOS does
  // not shrink for the keyboard; `visualViewport.offsetTop + height` is the bottom of
  // what is actually visible; `min(formTop, viewportBottom)` docks above the composer
  // when visible, above the keyboard when not.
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
      const dockTop = Math.min(dockedTop(viewportBottom), viewportBottom) - 8;
      card.style.bottom = `${window.innerHeight - dockTop}px`;
      card.style.maxHeight = `${Math.min(dockTop - vvTop - 12, Math.max(160, Math.round(vvHeight * 0.7)))}px`;
    };
    return observeSurfaceEdges(apply);
  }, [ref, isSheet, remeasureKey]);
}
