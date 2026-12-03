// One scroll behavior for every lab, as plain decisions with no DOM.
//
// A run (send, Score it, Ask the table, Run the agent, a chip) goes through:
//   begin   the learner submitted
//   tick    something changed size (or the view scrolled); decide whether to move
//   end     the run stopped producing; late panels may still land ("settling")
//   rest    nothing more is expected; back to idle
//
// The rules the ticks enforce:
//   1. Anchor once: the first line of the new turn goes just under the header.
//   2. Then stay put while the new content still fits on screen.
//   3. Follow the growing edge only once it passes the bottom, only if the
//      reader was at that edge, and never past a line that has not been on
//      screen yet. A new stage is one hop to its heading. Once the run has
//      ended, late panels never push the current heading off the screen.
//   4. A scroll gesture from the reader ends all movement for the rest of the
//      run; a "New below" pill takes over until they come back.
//   5. A run that ends with some of its own content still below the fold
//      shows the same pill, whether or not the reader scrolled. It goes away
//      once the end of that content has been in view.
//
// Every number is a distance in pixels from the top of the scrolled content.
// A metrics object is:
//   scrollTop      where the view is now
//   viewHeight     how tall the visible area is
//   contentHeight  how tall the content is without any reserved space
//   anchorTop      top of the new turn (null until it exists)
//   edgeBottom     bottom of the newest content (null: use contentHeight)
//   endBottom      bottom of everything the run produced, once it has ended
//                  (null: the same as the newest content)
//   stageTops      tops of this run's stage headings, in order

export const FOLLOW = Object.freeze({
  // Space between the header and the anchored line.
  TOP_GAP: 16,
  // Breathing room under the newest line once a run has ended.
  BOTTOM_GAP: 24,
  // While text streams, each follow step leaves this much of the view free
  // below the newest line, so the page moves a few times, not on every line.
  LOOKAHEAD_RATIO: 0.25,
  LOOKAHEAD_MIN: 48,
  LOOKAHEAD_MAX: 160,
  // A finger has to travel this far before it counts as a scroll.
  TOUCH_SLOP: 8,
  // How far below the fold the newest line must be before the pill shows
  // during a run.
  PILL_SLACK: 8,
  // After a run, the pill is for more than one line of text left below the
  // fold. For less than that, its band would hide more than it points to.
  END_SLACK: 24,
  // The pill sits in a band of its own along the bottom of the view, this
  // tall. Lines behind it count as below the fold.
  PILL_BAND: 60,
  // Space between the band and the last line kept clear of it.
  PILL_GAP: 8,
  // A press on the pill after a run pages forward and keeps this much of
  // the old screen, so the line that was cut by the fold is whole again.
  PAGE_KEEP: 32,
  // A streaming code block is held to this height.
  STREAM_CAP: 320,
});

const NEAR = 1;

export function createFollow() {
  return {
    phase: 'idle',
    anchored: false,
    detached: false,
    // Where a scroll we started is heading, until it arrives.
    target: null,
    // The position this run is holding, so reserved space can keep it reachable.
    hold: null,
    // The newest edge at the previous tick.
    edge: null,
    // How far down this run's content has been on screen.
    shown: null,
    // The run has ended and the reader has not yet had its last line in view.
    owed: false,
    // Reserved space under the content, in pixels.
    pad: 0,
  };
}

export function begin(state) {
  return { ...createFollow(), phase: 'live', pad: state?.pad ?? 0 };
}

export function end(state) {
  return state.phase === 'live' ? { ...state, phase: 'settling', owed: true } : state;
}

// The lab went out of sight (another lab is showing). A pill that was waiting
// there is finished; a run still in flight carries on.
export function leave(state) {
  if (state.phase !== 'idle' || !(state.detached || state.owed)) return state;
  return { ...state, detached: false, owed: false };
}

export function rest(state) {
  return state.phase === 'settling' ? { ...state, phase: 'idle', hold: null } : state;
}

// The reader scrolled on purpose. During a run that ends our movement for
// the rest of it; outside a run it only cancels a scroll we had in flight.
export function userScrolled(state) {
  if (state.phase === 'idle') {
    return state.target == null ? state : { ...state, target: null };
  }
  if (state.detached) return state;
  return { ...state, detached: true, target: null, hold: null };
}

// A scroll we started has finished (or was cut short by the browser).
export function arrived(state) {
  return state.target == null ? state : { ...state, target: null };
}

export function lookahead(viewHeight) {
  const wanted = Math.round(viewHeight * FOLLOW.LOOKAHEAD_RATIO);
  return Math.max(FOLLOW.LOOKAHEAD_MIN, Math.min(FOLLOW.LOOKAHEAD_MAX, wanted));
}

function edgeOf(metrics) {
  return metrics.edgeBottom ?? metrics.contentHeight;
}

function newestStage(metrics) {
  const tops = metrics.stageTops;
  return Array.isArray(tops) && tops.length > 0 ? tops[tops.length - 1] : null;
}

// The last line the pill answers for: the growing edge while a run is live,
// and everything the run produced once it has ended.
function endOf(state, metrics) {
  if (state.phase === 'live') return edgeOf(metrics);
  return metrics.endBottom ?? edgeOf(metrics);
}

// During a run the pill is for a reader who scrolled away. After it, the pill
// is for anyone who has not yet had the end of the run's content in view;
// that is decided once the late panels have landed and the page is still, so
// it cannot flash on and off while we are still carrying the reader down. A
// scroll of ours that is still on its way counts as having arrived.
export function pillVisible(state, metrics) {
  if (!(metrics.viewHeight > 0)) return false;
  if (!state.detached && !(state.owed && state.phase === 'idle')) return false;
  const top = state.target ?? metrics.scrollTop;
  const slack = state.phase === 'live' ? FOLLOW.PILL_SLACK : FOLLOW.END_SLACK;
  return endOf(state, metrics) > top + metrics.viewHeight + slack;
}

// Space to reserve under the content. While we are holding a position it is
// whatever keeps that position reachable; otherwise it only ever shrinks, and
// never below what the reader's own position needs, so removing it cannot
// move them.
function padFor(state, metrics) {
  const attached = state.phase !== 'idle' && !state.detached;
  const top = Math.max(
    metrics.scrollTop,
    state.target ?? 0,
    attached ? state.hold ?? 0 : 0,
  );
  const need = Math.max(0, Math.ceil(top + metrics.viewHeight - metrics.contentHeight));
  if (attached || state.target != null) return need;
  return Math.min(state.pad, need);
}

function done(state, metrics, command) {
  const next = { ...state };
  next.pad = padFor(next, metrics);
  const pill = pillVisible(next, metrics);
  // The run is over and the reader has caught up: the pill is finished.
  if (next.phase === 'idle' && !pill && (next.detached || next.owed)) {
    next.detached = false;
    next.owed = false;
  }
  return { state: next, command, pad: next.pad, pill };
}

// Something changed. Returns the next state, at most one scroll command
// ({ top, reason }), the space to reserve, and whether the pill shows.
export function tick(state, metrics) {
  // A hidden lab has no view to move.
  if (!(metrics.viewHeight > 0)) {
    return { state, command: null, pad: state.pad, pill: false };
  }
  const next = { ...state };
  const edge = edgeOf(metrics);
  if (next.target != null && Math.abs(metrics.scrollTop - next.target) <= NEAR) next.target = null;
  const top = next.target ?? metrics.scrollTop;
  let command = null;

  if (next.phase !== 'idle' && !next.detached) {
    if (!next.anchored) {
      if (metrics.anchorTop != null) {
        const wanted = Math.max(0, metrics.anchorTop - FOLLOW.TOP_GAP);
        next.anchored = true;
        next.hold = wanted;
        if (Math.abs(wanted - top) > NEAR) command = { top: wanted, reason: 'anchor' };
      }
    } else if (next.edge != null && edge > next.edge + 0.5) {
      const bottom = top + metrics.viewHeight;
      // Only a reader who was at the newest line is carried along. If lines
      // were already waiting below the fold, more of them changes nothing.
      const atEdge = next.edge <= (next.shown ?? -Infinity) + NEAR;
      if (atEdge && edge > bottom) {
        const stage = newestStage(metrics);
        // Where the view would sit to show that heading. Never above the top
        // of the page: a first turn's heading is already as high as it goes.
        const stageTop = stage == null ? null : Math.max(0, stage - FOLLOW.TOP_GAP);
        const live = next.phase === 'live';
        let wanted = edge + (live ? lookahead(metrics.viewHeight) : FOLLOW.BOTTOM_GAP) - metrics.viewHeight;
        let reason = 'edge';
        if (live) {
          // A new stage began below the top line: one hop to its heading
          // instead of tracking every line of it.
          if (stageTop != null && stageTop > top + NEAR) {
            wanted = stageTop;
            reason = 'stage';
          }
        } else {
          // The run is over and this is a late panel (a receipt, a cost card).
          // It may pull the view down, but not so far that the heading the
          // reader is under leaves the screen.
          const head = stageTop ?? (metrics.anchorTop == null ? null : Math.max(0, metrics.anchorTop - FOLLOW.TOP_GAP));
          // "On screen" is the heading's own line, not the gap above it: a
          // heading that settled a few pixels higher after we anchored to it
          // (the opening was still easing into place) is still protected.
          const line = stage ?? metrics.anchorTop;
          if (head != null && line >= top - NEAR) {
            // One exception: the view itself got shorter (a strip docked above
            // the composer when the run ended) and now covers lines that were
            // on screen. Those lines come back into view, and no further. If
            // the pill is about to show, they are kept clear of its band too;
            // if what would be left is too little for a pill, go to the end.
            let keep = (next.shown ?? -Infinity) - metrics.viewHeight;
            if (keep > top + NEAR) {
              const plain = keep + FOLLOW.BOTTOM_GAP;
              const stay = Math.min(wanted, Math.max(head, plain));
              const pillNext = (metrics.endBottom ?? edge) > stay + metrics.viewHeight + FOLLOW.END_SLACK;
              keep = pillNext ? keep + FOLLOW.PILL_BAND + FOLLOW.PILL_GAP : wanted;
            }
            wanted = Math.min(wanted, Math.max(head, keep));
          }
        }
        // Never past the first line that has not been on screen.
        const capped = Math.min(wanted, next.edge - FOLLOW.TOP_GAP);
        if (capped > top + NEAR) {
          command = { top: capped, reason };
          next.hold = capped;
        }
      }
    }
    const after = command ? command.top : top;
    next.shown = Math.max(next.shown ?? -Infinity, Math.min(edge, after + metrics.viewHeight));
  }

  if (command) next.target = command.top;
  next.edge = edge;
  return done(next, metrics, command);
}

// The reader pressed the pill. During a run: jump to the newest content and
// follow again. After a run: one page forward, so the first line that was
// below the fold comes up under the header and nothing unread is skipped,
// and never past the end of what the run produced.
export function resume(state, metrics) {
  const edge = edgeOf(metrics);
  let wanted;
  if (state.phase === 'live') {
    wanted = edge + lookahead(metrics.viewHeight) - metrics.viewHeight;
    // A run that fits on one screen is shown from its first line.
    if (metrics.anchorTop != null) wanted = Math.max(wanted, metrics.anchorTop - FOLLOW.TOP_GAP);
  } else {
    // The band the pill sits in hid the bottom of the old screen.
    wanted = metrics.scrollTop + metrics.viewHeight - FOLLOW.PILL_BAND - FOLLOW.PAGE_KEEP;
    // The reader is still above the whole run: start at its first line.
    if (metrics.anchorTop != null) wanted = Math.max(wanted, metrics.anchorTop - FOLLOW.TOP_GAP);
    wanted = Math.min(wanted, endOf(state, metrics) + FOLLOW.BOTTOM_GAP - metrics.viewHeight);
  }
  wanted = Math.max(0, wanted);
  const next = {
    ...state,
    // Only a live run goes back to following. After a run the pill stays
    // the reader's until the end has been in view, with no gap while the
    // page is still coming to rest.
    detached: state.phase === 'live' ? false : state.detached,
    anchored: true,
    target: wanted,
    hold: state.phase === 'idle' ? null : wanted,
    edge,
    shown: Math.max(state.shown ?? -Infinity, Math.min(edge, wanted + metrics.viewHeight)),
  };
  const moves = Math.abs(wanted - metrics.scrollTop) > NEAR;
  if (!moves) next.target = null;
  return done(next, metrics, moves ? { top: wanted, reason: 'resume' } : null);
}

// How a command is carried out: animated, unless the visitor asked for less
// motion, in which case it jumps.
export function behaviorFor(reducedMotion) {
  return reducedMotion ? 'instant' : 'smooth';
}

// Where to scroll so one element the learner asked for is in view. `nearest`
// moves as little as possible and lines a too-tall element up with the top;
// `start` always lines it up with the top. Null means stay.
export function revealTop({ scrollTop, viewHeight, top, bottom, block = 'nearest' }) {
  const gap = FOLLOW.TOP_GAP;
  let wanted;
  if (block === 'start') {
    wanted = top - gap;
  } else {
    const above = top - gap < scrollTop;
    const below = bottom + gap > scrollTop + viewHeight;
    if (!above && !below) return null;
    // The reader is inside something taller than the view: leave them there.
    if (above && below) return null;
    const tooTall = bottom - top + gap * 2 > viewHeight;
    wanted = above || tooTall ? top - gap : bottom + gap - viewHeight;
  }
  wanted = Math.max(0, wanted);
  return Math.abs(wanted - scrollTop) <= NEAR ? null : wanted;
}

// --- Intent: did the reader mean to scroll? -------------------------------

const PAGE_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End']);
const LINE_KEYS = new Set(['ArrowUp', 'ArrowDown', ' ', 'Spacebar']);

const SPACE_KEYS = new Set([' ', 'Spacebar']);

// `editable`: focus is in a text field. `control`: focus is on anything
// that is pressed (a button, a link, a word in a reply), where Space does
// the control's job. `widget`: focus is on a control that also moves with
// the arrows, Home, End, and the Page keys (a slider, a tab, a menu item, a
// radio button). `prevented`: something already handled the key.
// On a plain button or link the arrows and the Page keys still scroll the
// page, so those count.
export function keyScrolls({
  key, ctrlKey = false, altKey = false, editable = false, control = false, widget = false, prevented = false,
}) {
  if (ctrlKey || altKey || editable || prevented) return false;
  if (SPACE_KEYS.has(key)) return !control && !widget;
  if (PAGE_KEYS.has(key) || LINE_KEYS.has(key)) return !widget;
  return false;
}

export function wheelScrolls({ deltaY = 0, ctrlKey = false }) {
  // Ctrl plus wheel is a zoom, and a sideways wheel does not move the page.
  return !ctrlKey && deltaY !== 0;
}

export function touchScrolls(startY, y) {
  return Math.abs(y - startY) > FOLLOW.TOUCH_SLOP;
}

// A scrollable box inside the page (a capped code block, a table) takes the
// gesture itself while it still has room in that direction.
export function innerConsumes({ scrollTop, clientHeight, scrollHeight }, deltaY) {
  if (scrollHeight <= clientHeight + NEAR) return false;
  if (deltaY < 0) return scrollTop > 0;
  if (deltaY > 0) return scrollTop + clientHeight < scrollHeight - NEAR;
  return false;
}

// A control took keyboard focus while the pill's band is showing. `top` and
// `bottom` are its edges measured from the top of the visible area. Returns
// how far to scroll down so it sits above the band, without pushing its own
// top off the screen. Zero means it is already clear.
export function nudgeAboveBand({ top, bottom, viewHeight }) {
  const limit = viewHeight - FOLLOW.PILL_BAND - FOLLOW.PILL_GAP;
  if (bottom <= limit) return 0;
  const room = top - FOLLOW.TOP_GAP;
  return Math.max(0, Math.round(Math.min(bottom - limit, room)));
}
