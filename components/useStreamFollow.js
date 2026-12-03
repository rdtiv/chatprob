import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  arrived,
  begin,
  behaviorFor,
  createFollow,
  end,
  innerConsumes,
  keyScrolls,
  leave,
  nudgeAboveBand,
  rest,
  resume,
  revealTop,
  tick,
  touchScrolls,
  userScrolled,
  wheelScrolls,
} from '../lib/scrollFollow';
import NewBelowPill from './NewBelowPill';

// The one place in the app that scrolls a lab. The decisions live in
// lib/scrollFollow.js; this file measures the page, listens for the reader's
// own scrolling, and carries the decisions out.
//
// A lab marks three kinds of element and passes `live` (a run is in flight):
//   data-follow-anchor   the first line of a turn (the last one in the page
//                        is the new turn; the value "start" means "the top of
//                        the page")
//   data-follow-edge     the newest content (the last one in the page counts)
//   data-follow-end      the end of everything a finished run produced, where
//                        that is further down than the newest content mark
//   data-follow-stage    a stage heading inside the turn

export const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// How long after a run ends late panels still count as part of it.
const SETTLE_MS = 600;
// A scroll we started that has not arrived by now was cut short.
const ARRIVE_MS = 1500;

const EDITABLE = 'input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, select, [contenteditable=""], [contenteditable="true"]';
// Real controls only. Every lab is a labelled region (a tabpanel), so a bare
// [role] would match each line of text inside it.
const CONTROL = [
  'button', 'a[href]', 'summary', 'input',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="switch"]', '[role="checkbox"]',
  '[role="radio"]', '[role="slider"]', '[role="spinbutton"]', '[role="combobox"]', '[role="listbox"]',
  '[role="option"]', '[role="menuitem"]', '[role="menuitemradio"]', '[role="menuitemcheckbox"]',
  '[role="textbox"]',
].join(', ');
// Controls that use the arrows, Home, End, and the Page keys themselves.
const WIDGET = [
  'input[type="range"]', 'input[type="radio"]', '[role="slider"]', '[role="spinbutton"]', '[role="tab"]',
  '[role="radio"]', '[role="combobox"]', '[role="listbox"]', '[role="option"]', '[role="menuitem"]',
  '[role="menuitemradio"]', '[role="menuitemcheckbox"]',
].join(', ');

function scrolls(el) {
  const { overflowY } = window.getComputedStyle(el);
  return overflowY === 'auto' || overflowY === 'scroll';
}

// The nearest element that scrolls, starting with `node` itself.
export function scrollerOf(node) {
  for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
    if (scrolls(el)) return el;
  }
  return null;
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

// How far in from the right edge a drawn-over scrollbar can reach.
const OVERLAY_BAR = 16;

function scrollNow(scroller, top) {
  scroller.scrollTo({ top, behavior: behaviorFor(prefersReducedMotion()) });
}

// Viewport y of the scrolled content's own zero.
function originOf(scroller) {
  return scroller.getBoundingClientRect().top + scroller.clientTop - scroller.scrollTop;
}

function last(scroller, attribute) {
  const all = scroller.querySelectorAll(`[${attribute}]`);
  return all.length > 0 ? all[all.length - 1] : null;
}

// Padding between the reserved-space element and the end of the scroller.
function trailing(padEl, scroller) {
  let total = 0;
  for (let el = padEl.parentElement; el; el = el.parentElement) {
    const style = window.getComputedStyle(el);
    total += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    if (el === scroller) break;
  }
  return total;
}

function measure(scroller, padEl) {
  if (!scroller || scroller.clientHeight === 0) return null;
  const origin = originOf(scroller);
  const anchorEl = last(scroller, 'data-follow-anchor');
  const edgeEl = last(scroller, 'data-follow-edge');
  const endEl = last(scroller, 'data-follow-end');
  let anchorTop = null;
  if (anchorEl) {
    anchorTop = anchorEl.getAttribute('data-follow-anchor') === 'start'
      ? 0
      : anchorEl.getBoundingClientRect().top - origin;
  }
  const stageTops = [];
  if (anchorTop != null) {
    scroller.querySelectorAll('[data-follow-stage]').forEach((el) => {
      const top = el.getBoundingClientRect().top - origin;
      if (top >= anchorTop) stageTops.push(top);
    });
  }
  return {
    scrollTop: scroller.scrollTop,
    viewHeight: scroller.clientHeight,
    contentHeight: padEl
      ? padEl.getBoundingClientRect().top - origin + trailing(padEl, scroller)
      : scroller.scrollHeight,
    anchorTop,
    edgeBottom: edgeEl ? edgeEl.getBoundingClientRect().bottom - origin : null,
    endBottom: endEl ? endEl.getBoundingClientRect().bottom - origin : null,
    stageTops,
  };
}

// Is there a scrollable box between the gesture and the page that will take
// it? `deltaY` null asks "is there one at all" (for keys).
function takenInside(target, scroller, deltaY) {
  for (let el = target; el && el !== scroller && el.nodeType === 1; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && scrolls(el)) {
      if (deltaY == null || innerConsumes(el, deltaY)) return true;
    }
  }
  return false;
}

// Bring one element the learner asked for into view inside its scroller.
function revealIn(scroller, el, block) {
  if (!scroller || !el || scroller.clientHeight === 0) return;
  const origin = originOf(scroller);
  const box = el.getBoundingClientRect();
  const top = revealTop({
    scrollTop: scroller.scrollTop,
    viewHeight: scroller.clientHeight,
    top: box.top - origin,
    bottom: box.bottom - origin,
    block,
  });
  if (top != null) scrollNow(scroller, top);
}

// For shared pieces rendered outside any lab: the same moves, without a run.
const DETACHED_API = {
  reveal(el, block = 'nearest') {
    revealIn(scrollerOf(el?.parentElement), el, block);
  },
  toTop(node) {
    const scroller = scrollerOf(node?.parentElement);
    if (scroller && scroller.scrollTop !== 0) scroller.scrollTop = 0;
  },
};

const FollowContext = createContext(DETACHED_API);

export const FollowProvider = FollowContext.Provider;

// For pieces inside a lab (the opening, "See the exact request", a code
// block): `reveal(el, block)` and `toTop(node)`.
export function useFollow() {
  return useContext(FollowContext);
}

// `nodeRef` is the lab's scroller or any element inside it.
export function useStreamFollow(nodeRef, { live = false } = {}) {
  const stateRef = useRef(createFollow());
  const padRef = useRef(null);
  const padPxRef = useRef(0);
  const frameRef = useRef(0);
  const restTimerRef = useRef(null);
  const arriveTimerRef = useRef(null);
  const wasLiveRef = useRef(false);
  const [pill, setPill] = useState(false);

  const getScroller = useCallback(() => scrollerOf(nodeRef.current), [nodeRef]);

  const setPad = useCallback((px) => {
    if (padPxRef.current === px || !padRef.current) return;
    padPxRef.current = px;
    padRef.current.style.height = px > 0 ? `${px}px` : '';
  }, []);

  const apply = useCallback((scroller, result) => {
    stateRef.current = result.state;
    // Reserve first, so the position we are about to scroll to exists.
    setPad(result.pad);
    if (result.command) {
      scrollNow(scroller, result.command.top);
      clearTimeout(arriveTimerRef.current);
      arriveTimerRef.current = setTimeout(() => {
        stateRef.current = arrived(stateRef.current);
      }, ARRIVE_MS);
    }
    setPill((shown) => (shown === result.pill ? shown : result.pill));
  }, [setPad]);

  const run = useCallback(() => {
    const scroller = getScroller();
    const metrics = measure(scroller, padRef.current);
    if (!metrics) {
      // The lab is out of sight: a pill that was waiting there is finished.
      const left = leave(stateRef.current);
      if (left !== stateRef.current) {
        stateRef.current = left;
        setPill(false);
      }
      return;
    }
    apply(scroller, tick(stateRef.current, metrics));
  }, [apply, getScroller]);

  const schedule = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      run();
    });
  }, [run]);

  // A run begins or ends. This runs in the same commit that put the new turn
  // on the page, so the anchor is measured before the browser paints it.
  useBrowserLayoutEffect(() => {
    if (live === wasLiveRef.current) return;
    wasLiveRef.current = live;
    clearTimeout(restTimerRef.current);
    if (live) {
      // For the length of a run this file decides where the view sits. The
      // browser's own scroll anchoring would pin the view to whatever the
      // reader was looking at when they pressed (a chip at the foot of the
      // last run) and carry them back down there as the new response lands.
      const scroller = getScroller();
      if (scroller) scroller.style.overflowAnchor = 'none';
      stateRef.current = begin(stateRef.current);
      run();
      return;
    }
    stateRef.current = end(stateRef.current);
    run();
    restTimerRef.current = setTimeout(() => {
      stateRef.current = rest(stateRef.current);
      run();
      // Idle again: the browser keeps the reader's place (a rotated phone, a
      // font that loads late).
      const scroller = getScroller();
      if (scroller) scroller.style.overflowAnchor = '';
    }, SETTLE_MS);
  }, [getScroller, live, run]);

  // Watch size, not messages: anything that changes the height of the
  // content (streamed text, a late panel, a card) or of the view.
  useEffect(() => {
    const scroller = getScroller();
    if (!scroller || typeof ResizeObserver === 'undefined') return undefined;
    const sizes = new ResizeObserver(schedule);
    const watched = new Set();
    const sync = () => {
      const now = new Set(scroller.children);
      now.delete(padRef.current);
      for (const el of watched) {
        if (!now.has(el)) {
          sizes.unobserve(el);
          watched.delete(el);
        }
      }
      for (const el of now) {
        if (!watched.has(el)) {
          sizes.observe(el);
          watched.add(el);
        }
      }
    };
    sizes.observe(scroller);
    sync();
    const children = new MutationObserver(() => {
      sync();
      schedule();
    });
    children.observe(scroller, { childList: true });
    return () => {
      sizes.disconnect();
      children.disconnect();
    };
  }, [getScroller, schedule]);

  // The reader's own scrolling. A gesture is what counts, never a scroll
  // event (those fire for our scrolls too) and never a distance.
  useEffect(() => {
    const scroller = getScroller();
    if (!scroller) return undefined;
    let touchY = null;
    let touchTarget = null;
    const watching = () => stateRef.current.phase !== 'idle' || stateRef.current.target != null;
    const intent = () => {
      const before = stateRef.current;
      const next = userScrolled(before);
      if (next === before) return;
      // The reader wins at once: an animated scroll of ours that is still
      // moving is stopped where it is, not left to finish under their hand.
      if (before.target != null) scroller.scrollTo({ top: scroller.scrollTop, behavior: 'instant' });
      stateRef.current = next;
      schedule();
    };
    const onWheel = (event) => {
      if (!watching() || !wheelScrolls(event)) return;
      if (takenInside(event.target, scroller, event.deltaY)) return;
      intent();
    };
    const onTouchStart = (event) => {
      touchY = event.touches[0]?.clientY ?? null;
      touchTarget = event.target;
    };
    const onTouchMove = (event) => {
      const y = event.touches[0]?.clientY;
      if (!watching() || touchY == null || y == null || !touchScrolls(touchY, y)) return;
      // A finger moving up scrolls the page down.
      if (takenInside(touchTarget, scroller, touchY - y)) return;
      intent();
    };
    const onPointerDown = (event) => {
      // A press on the scrollbar itself: it sits outside the content box, or,
      // where scrollbars are drawn over the content, along its right edge.
      if (!watching() || event.target !== scroller) return;
      const box = scroller.getBoundingClientRect();
      const classic = event.clientX >= box.left + scroller.clientLeft + scroller.clientWidth;
      const overlay = event.pointerType === 'mouse' && event.clientX >= box.right - OVERLAY_BAR;
      if (classic || overlay) intent();
    };
    const onKeyDown = (event) => {
      if (!watching() || scroller.clientHeight === 0) return;
      const target = event.target instanceof Element ? event.target : null;
      const scrollsPage = keyScrolls({
        key: event.key,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        editable: Boolean(target?.closest(EDITABLE)),
        control: Boolean(target?.closest(CONTROL)),
        widget: Boolean(target?.closest(WIDGET)),
        prevented: event.defaultPrevented,
      });
      if (!scrollsPage) return;
      if (target && scroller.contains(target) && takenInside(target, scroller, null)) return;
      intent();
    };
    const passive = { passive: true };
    scroller.addEventListener('wheel', onWheel, passive);
    scroller.addEventListener('touchstart', onTouchStart, passive);
    scroller.addEventListener('touchmove', onTouchMove, passive);
    scroller.addEventListener('pointerdown', onPointerDown, passive);
    scroller.addEventListener('scroll', schedule, passive);
    scroller.addEventListener('scrollend', schedule, passive);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('pointerdown', onPointerDown);
      scroller.removeEventListener('scroll', schedule);
      scroller.removeEventListener('scrollend', schedule);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [getScroller, schedule]);

  useEffect(() => () => {
    cancelAnimationFrame(frameRef.current);
    clearTimeout(restTimerRef.current);
    clearTimeout(arriveTimerRef.current);
  }, []);

  // The pill. During a run: jump to the newest content and follow again.
  // After a run: one page forward, never past the end of what it produced.
  const resumeFollow = useCallback(() => {
    const scroller = getScroller();
    const metrics = measure(scroller, padRef.current);
    if (!metrics) return;
    apply(scroller, resume(stateRef.current, metrics));
  }, [apply, getScroller]);

  // Something the learner asked to see. During a run that is their scroll.
  const reveal = useCallback((el, block = 'nearest') => {
    if (stateRef.current.phase === 'live') stateRef.current = userScrolled(stateRef.current);
    revealIn(getScroller(), el, block);
    schedule();
  }, [getScroller, schedule]);

  // The outcome of a run that landed somewhere the follow does not track.
  // Shown, unless the reader has taken the page over.
  const show = useCallback((el) => {
    if (stateRef.current.detached) return;
    revealIn(getScroller(), el, 'nearest');
  }, [getScroller]);

  // A different view in the same scroller starts at its top.
  const toTop = useCallback(() => {
    const scroller = getScroller();
    stateRef.current = createFollow();
    setPad(0);
    setPill(false);
    if (scroller && scroller.scrollTop !== 0) scroller.scrollTop = 0;
  }, [getScroller, setPad]);

  // A restored conversation lands on its latest turn, without animation.
  const toEnd = useCallback(() => {
    const scroller = getScroller();
    if (!scroller || scroller.clientHeight === 0) return;
    const top = scroller.scrollHeight - scroller.clientHeight;
    if (Math.abs(top - scroller.scrollTop) > 1) scroller.scrollTo({ top, behavior: 'instant' });
  }, [getScroller]);

  const api = useMemo(() => ({ reveal, toTop }), [reveal, toTop]);

  const tail = useMemo(() => ({ padRef, pill, onResume: resumeFollow }), [pill, resumeFollow]);

  return { api, tail, reveal, show, toTop, toEnd };
}

// A capped box (the streaming code block) that keeps its own last line in
// view while `active`, until the reader scrolls inside it. Returns whether
// the box currently holds more than it shows.
export function useInnerFollow(ref, active, content) {
  const latchedRef = useRef(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return undefined;
    latchedRef.current = false;
    let touchY = null;
    const latch = () => { latchedRef.current = true; };
    // Only a gesture the block itself takes counts. While it still fits, or
    // sits at the end the gesture is heading for, the page takes the gesture
    // and the block keeps showing its newest line.
    const onWheel = (event) => { if (wheelScrolls(event) && innerConsumes(el, event.deltaY)) latch(); };
    const onTouchStart = (event) => { touchY = event.touches[0]?.clientY ?? null; };
    const onTouchMove = (event) => {
      const y = event.touches[0]?.clientY;
      // A finger moving up scrolls the block down.
      if (touchY != null && y != null && touchScrolls(touchY, y) && innerConsumes(el, touchY - y)) latch();
    };
    // Back at the newest line: follow again.
    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) latchedRef.current = false;
    };
    const onPointerDown = (event) => {
      const box = el.getBoundingClientRect();
      if (event.clientX >= box.left + el.clientLeft + el.clientWidth) latch();
    };
    const onKeyDown = (event) => { if (keyScrolls({ key: event.key, ctrlKey: event.ctrlKey, altKey: event.altKey })) latch(); };
    const passive = { passive: true };
    el.addEventListener('wheel', onWheel, passive);
    el.addEventListener('touchstart', onTouchStart, passive);
    el.addEventListener('touchmove', onTouchMove, passive);
    el.addEventListener('pointerdown', onPointerDown, passive);
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('scroll', onScroll, passive);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('keydown', onKeyDown);
    };
  }, [ref, active]);

  useBrowserLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const more = el.scrollHeight > el.clientHeight + 1;
    setOverflows((value) => (value === more ? value : more));
    if (active && more && !latchedRef.current) {
      const top = el.scrollHeight - el.clientHeight;
      if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
    }
  }, [ref, active, content]);

  return overflows;
}

// The last thing inside a lab's scroller: the reserved space, and the pill
// docked in its band along the bottom edge of the visible area.
export function FollowTail({ padRef, pill, onResume }) {
  const dockRef = useRef(null);
  const pillWasFocusedRef = useRef(false);

  const focusRevealed = useCallback((scroller) => {
    const target = dockRef.current || scroller;
    if (!target) return;
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
      target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
    }
    target.focus({ preventScroll: true });
  }, []);

  // Only hand off focus once the pill actually disappears while keyboard focus
  // was on it (whether dismissed by reaching the end on click/Enter or by
  // scrolling down with PageDown). While the pill stays up for another page
  // step, focus remains on the pill. Focusing the dock at the bottom of the
  // scroller keeps the next Tab at the revealed end instead of jumping back up.
  useEffect(() => {
    if (pill) return undefined;
    if (!pillWasFocusedRef.current) return undefined;
    pillWasFocusedRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) {
      focusRevealed(scrollerOf(dockRef.current?.parentElement));
    }
    return undefined;
  }, [pill, focusRevealed]);

  // The band is drawn from the dock, which sits inside the scroller's
  // padding. Measure how far the band has to reach to span the visible area
  // from side to side and down to its bottom edge.
  useBrowserLayoutEffect(() => {
    const dock = dockRef.current;
    const scroller = scrollerOf(dock?.parentElement);
    if (!pill || !dock || !scroller) return undefined;
    const onDockFocusIn = () => { pillWasFocusedRef.current = true; };
    const onDockFocusOut = (event) => {
      if (event.relatedTarget && !dock.contains(event.relatedTarget)) {
        pillWasFocusedRef.current = false;
      }
    };
    dock.addEventListener('focusin', onDockFocusIn);
    dock.addEventListener('focusout', onDockFocusOut);
    const place = () => {
      if (scroller.clientHeight === 0) return;
      const box = scroller.getBoundingClientRect();
      const at = dock.getBoundingClientRect();
      const left = box.left + scroller.clientLeft;
      const bottom = box.top + scroller.clientTop + scroller.clientHeight;
      dock.style.setProperty('--band-left', `${Math.round(left - at.left)}px`);
      dock.style.setProperty('--band-width', `${scroller.clientWidth}px`);
      dock.style.setProperty('--band-drop', `${Math.round(at.bottom - bottom)}px`);
    };
    place();
    // Lets the stylesheet keep a control reached with Tab clear of the band.
    scroller.setAttribute('data-new-below', '');
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    sizes?.observe(scroller);
    // The stylesheet covers most controls. This catches what it cannot: a
    // box that scrolls and so takes focus with no tabindex, and a control
    // the browser judged close enough and left behind the band.
    let frame = 0;
    const onFocusIn = (event) => {
      const el = event.target;
      if (!(el instanceof Element) || dock.contains(el) || !el.matches(':focus-visible')) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== el || scroller.clientHeight === 0) return;
        const viewTop = scroller.getBoundingClientRect().top + scroller.clientTop;
        const at = el.getBoundingClientRect();
        const by = nudgeAboveBand({
          top: at.top - viewTop,
          bottom: at.bottom - viewTop,
          viewHeight: scroller.clientHeight,
        });
        if (by > 0) scrollNow(scroller, scroller.scrollTop + by);
      });
    };
    scroller.addEventListener('focusin', onFocusIn);
    return () => {
      sizes?.disconnect();
      cancelAnimationFrame(frame);
      dock.removeEventListener('focusin', onDockFocusIn);
      dock.removeEventListener('focusout', onDockFocusOut);
      scroller.removeEventListener('focusin', onFocusIn);
      scroller.removeAttribute('data-new-below');
    };
  }, [pill]);

  return (
    <>
      <div ref={padRef} className="follow-pad" aria-hidden="true" />
      <NewBelowPill visible={pill} onClick={onResume} dockRef={dockRef} />
    </>
  );
}
