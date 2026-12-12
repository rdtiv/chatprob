import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FOLLOW,
  arrived,
  begin,
  behaviorFor,
  createFollow,
  end,
  innerConsumes,
  keyScrolls,
  leave,
  lookahead,
  nudgeAboveBand,
  pillVisible,
  resume,
  rest,
  revealTop,
  tick,
  touchScrolls,
  userScrolled,
  wheelScrolls,
} from './scrollFollow.js';

const VIEW = 600;

// A tiny stand-in for a scroller: it carries out each command at once (as a
// reduced-motion visitor would see it) and counts them.
function page({ scrollTop = 0, viewHeight = VIEW, contentHeight = 1000 } = {}) {
  const sim = {
    state: createFollow(),
    scrollTop,
    viewHeight,
    contentHeight,
    anchorTop: null,
    edgeBottom: null,
    endBottom: null,
    stageTops: [],
    commands: [],
    pill: false,
    pad: 0,
    metrics() {
      return {
        scrollTop: sim.scrollTop,
        viewHeight: sim.viewHeight,
        contentHeight: sim.contentHeight,
        anchorTop: sim.anchorTop,
        edgeBottom: sim.edgeBottom,
        endBottom: sim.endBottom,
        stageTops: sim.stageTops,
      };
    },
    take(result) {
      sim.state = result.state;
      sim.pad = result.pad;
      sim.pill = result.pill;
      if (result.command) {
        sim.commands.push(result.command);
        sim.scrollTop = result.command.top;
      }
      return result;
    },
    begin() { sim.state = begin(sim.state); },
    end() { sim.state = end(sim.state); },
    rest() { sim.state = rest(sim.state); },
    tick(change = {}) {
      Object.assign(sim, change);
      return sim.take(tick(sim.state, sim.metrics()));
    },
    // The reader scrolls: the gesture, then the scroll event it causes.
    scrollBy(delta) {
      sim.state = userScrolled(sim.state);
      const max = Math.max(0, sim.contentHeight + sim.pad - sim.viewHeight);
      sim.scrollTop = Math.max(0, Math.min(max, sim.scrollTop + delta));
      return sim.tick();
    },
    press() { return sim.take(resume(sim.state, sim.metrics())); },
    // The reader scrolls while no run is live: only the scroll event.
    moveTo(top) {
      sim.state = userScrolled(sim.state);
      sim.scrollTop = top;
      return sim.tick();
    },
  };
  return sim;
}

// A reply that streams line by line under a new question at `anchorTop`.
function streamingTurn(sim, { anchorTop = 2000, lines = 60, lineHeight = 24, head = 60 } = {}) {
  sim.begin();
  sim.tick({ anchorTop, edgeBottom: anchorTop + head, contentHeight: anchorTop + head + 32 });
  for (let i = 1; i <= lines; i += 1) {
    const edge = anchorTop + head + i * lineHeight;
    sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  }
}

test('idle: nothing moves, however the content changes', () => {
  const sim = page();
  sim.tick({ anchorTop: 400, edgeBottom: 900 });
  sim.tick({ edgeBottom: 4000, contentHeight: 4100 });
  assert.deepEqual(sim.commands, []);
  assert.equal(sim.pill, false);
});

test('anchor: the first line of the new turn goes just under the header, once', () => {
  const sim = page({ scrollTop: 300, contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  assert.deepEqual(sim.commands, [{ top: 2000 - FOLLOW.TOP_GAP, reason: 'anchor' }]);
  // More ticks with content that still fits do not anchor again or move.
  sim.tick({ edgeBottom: 2200, contentHeight: 2232 });
  sim.tick({ edgeBottom: 2500, contentHeight: 2532 });
  assert.equal(sim.commands.length, 1);
});

test('anchor waits for the new turn to exist', () => {
  const sim = page({ scrollTop: 300 });
  sim.begin();
  sim.tick();
  assert.deepEqual(sim.commands, []);
  sim.tick({ anchorTop: 700, edgeBottom: 760 });
  assert.equal(sim.commands.length, 1);
  assert.equal(sim.commands[0].reason, 'anchor');
});

test('anchor: a turn already sitting under the header needs no scroll', () => {
  const sim = page({ scrollTop: 0, contentHeight: 300 });
  sim.begin();
  sim.tick({ anchorTop: 0, edgeBottom: 200 });
  assert.deepEqual(sim.commands, []);
  assert.equal(sim.state.anchored, true);
});

test('anchor: space is reserved so a turn near the end can still reach the top', () => {
  const sim = page({ scrollTop: 1500, contentHeight: 2100 });
  sim.begin();
  const result = sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // 1984 + 600 would run past 2100 without help.
  assert.equal(result.pad, 1984 + VIEW - 2100);
  // The reserve shrinks as real content takes its place, and ends at zero.
  assert.equal(sim.tick({ edgeBottom: 2400, contentHeight: 2432 }).pad, 1984 + VIEW - 2432);
  assert.equal(sim.tick({ edgeBottom: 2560, contentHeight: 2600 }).pad, 0);
});

test('follow threshold: no movement until the newest line passes the bottom', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  const bottom = 1984 + VIEW;
  sim.tick({ edgeBottom: bottom - 40, contentHeight: bottom });
  sim.tick({ edgeBottom: bottom, contentHeight: bottom + 32 });
  assert.equal(sim.commands.length, 1, 'content that exactly fits does not move the page');
  sim.tick({ edgeBottom: bottom + 24, contentHeight: bottom + 56 });
  assert.equal(sim.commands.length, 2);
  assert.equal(sim.commands[1].reason, 'edge');
  assert.equal(sim.commands[1].top, bottom + 24 + lookahead(VIEW) - VIEW);
});

test('follow: a stream moves the page a few times, not on every line', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 60 });
  const follows = sim.commands.filter((command) => command.reason === 'edge');
  // 60 lines of 24px is 1440px of text; 540px fit before the first move.
  assert.ok(follows.length >= 4 && follows.length <= 10, `got ${follows.length}`);
  // Every move goes forward and the newest line is on screen at the end.
  const tops = sim.commands.map((command) => command.top);
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
  assert.ok(sim.edgeBottom <= sim.scrollTop + VIEW);
});

test('follow never skips a line that has not been on screen', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // Everything lands at once: three screens of content in a single tick.
  sim.tick({ edgeBottom: 2060 + 1800, contentHeight: 3900 });
  const last = sim.commands.at(-1);
  // The first new line (at 2060) is still on screen, under the header.
  assert.ok(last.top <= 2060 - FOLLOW.TOP_GAP);
  // More content while the reader is behind does not move them again.
  const before = sim.commands.length;
  sim.tick({ edgeBottom: 4400, contentHeight: 4440 });
  sim.tick({ edgeBottom: 5200, contentHeight: 5240 });
  assert.equal(sim.commands.length, before);
  // And they were not handed a pill: they never scrolled away.
  assert.equal(sim.pill, false);
});

test('stage hop: the next stage heading goes under the header instead of tracking lines', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2100, stageTops: [2060] });
  // Stage 1 grows inside the view; stage 2 begins near the bottom.
  sim.tick({ edgeBottom: 2500, contentHeight: 2540 });
  sim.tick({ edgeBottom: 2560, contentHeight: 2600, stageTops: [2060, 2520] });
  assert.equal(sim.commands.length, 1, 'a stage that still fits does not hop');
  // Stage 2 outgrows the view: hop to its heading.
  sim.tick({ edgeBottom: 2700, contentHeight: 2740 });
  assert.deepEqual(sim.commands.at(-1), { top: 2520 - FOLLOW.TOP_GAP, reason: 'stage' });
  // Inside a stage that is already at the top, lines are followed as usual.
  sim.tick({ edgeBottom: 3000, contentHeight: 3040 });
  sim.tick({ edgeBottom: 3200, contentHeight: 3240 });
  assert.equal(sim.commands.at(-1).reason, 'edge');
});

test('very fast stream: several stages in one tick produce one move at most', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2100, stageTops: [2060] });
  const before = sim.commands.length;
  sim.tick({ edgeBottom: 4800, contentHeight: 4840, stageTops: [2060, 2900, 3700] });
  assert.ok(sim.commands.length - before <= 1);
  // Stage 1's first new line is not skipped on the way to stage 3.
  assert.ok(sim.scrollTop <= 2100 - FOLLOW.TOP_GAP);
});

test('settling: late panels after the run ends are followed like streamed text', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  const before = sim.commands.length;
  sim.end();
  // A receipt and a cost card land under the reply.
  const edge = sim.edgeBottom + 300;
  sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  assert.equal(sim.commands.length, before + 1);
  assert.equal(sim.commands.at(-1).top, edge + FOLLOW.BOTTOM_GAP - VIEW);
  sim.rest();
  // Once the run has come to rest, a panel the learner opens is their own.
  sim.tick({ edgeBottom: edge + 500, contentHeight: edge + 532 });
  assert.equal(sim.commands.length, before + 1);
});

test('settling: a late panel never pushes the turn\'s first line off the screen', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // The reply fits; the reader is still under the question they asked.
  sim.tick({ edgeBottom: 2500, contentHeight: 2532 });
  sim.end();
  // A tall cost card lands below the fold.
  sim.tick({ edgeBottom: 3100, contentHeight: 3132 });
  assert.equal(sim.commands.length, 1, 'only the anchor scroll');
  assert.equal(sim.scrollTop, 2000 - FOLLOW.TOP_GAP);
  // The reader is told instead of moved, once the page is still.
  assert.equal(sim.pill, false);
  sim.rest();
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.commands.length, 1);
});

test('settling: a late panel keeps the last stage heading on screen', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2100, stageTops: [2060] });
  sim.tick({ edgeBottom: 2560, contentHeight: 2600, stageTops: [2060, 2520] });
  sim.tick({ edgeBottom: 2700, contentHeight: 2740 });
  assert.equal(sim.scrollTop, 2520 - FOLLOW.TOP_GAP);
  sim.tick({ edgeBottom: 3050, contentHeight: 3090 });
  const before = sim.commands.length;
  sim.end();
  // The receipt and the next step land under the last stage.
  sim.tick({ edgeBottom: 3500, contentHeight: 3540 });
  assert.equal(sim.commands.length, before);
  assert.equal(sim.scrollTop, 2520 - FOLLOW.TOP_GAP);
});

test('settling: a late panel pulls the view down only as far as the heading allows', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // The last stage begins part way down the screen and fits.
  sim.tick({ edgeBottom: 2400, contentHeight: 2432, stageTops: [2200] });
  sim.end();
  sim.tick({ edgeBottom: 3400, contentHeight: 3432 });
  assert.deepEqual(sim.commands.at(-1), { top: 2200 - FOLLOW.TOP_GAP, reason: 'edge' });
});

test('settling: a strip that docks when the run ends does not cover lines that were on screen', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // The reply fits, with its last line near the bottom of the view.
  sim.tick({ edgeBottom: 2560, contentHeight: 2592 });
  assert.equal(sim.commands.length, 1);
  sim.end();
  // The view loses 108px to a docked strip as the late panels land.
  sim.tick({ viewHeight: VIEW - 108, edgeBottom: 3000, contentHeight: 3032 });
  assert.equal(sim.commands.length, 2);
  // The last line that was showing sits above the strip again, clear of the
  // band the pill takes (the late panels are still below the fold).
  assert.equal(sim.commands.at(-1).top, 2560 + FOLLOW.PILL_GAP - (VIEW - 108 - FOLLOW.PILL_BAND));
  // The late panels themselves still do not pull the reader further.
  sim.tick({ edgeBottom: 3300, contentHeight: 3332 });
  sim.rest();
  sim.tick();
  assert.equal(sim.commands.length, 2);
  assert.equal(sim.pill, true);
});

test('settling: the pill appearing does not, by itself, move the reader', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // The reply fits, and its last line is 24px above the fold.
  sim.tick({ edgeBottom: 2560, contentHeight: 2592 });
  sim.end();
  // Late panels land below the fold. The view did not get shorter.
  sim.tick({ edgeBottom: 3000, contentHeight: 3032 });
  sim.rest();
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.commands.length, 1, 'only the anchor scroll');
});

test('settling: a docked strip with no pill to come leaves the usual gap', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.tick({ edgeBottom: 2560, contentHeight: 2592 });
  sim.end();
  // The strip docks; only a short receipt lands, and it ends up in view.
  sim.tick({ viewHeight: VIEW - 108, edgeBottom: 2600, contentHeight: 2632 });
  assert.equal(sim.commands.at(-1).top, 2600 + FOLLOW.BOTTOM_GAP - (VIEW - 108));
  assert.equal(sim.pill, false);
});

test('settling: a run that ends with everything in view does not move', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.tick({ edgeBottom: 2300, contentHeight: 2332 });
  sim.end();
  sim.tick({ edgeBottom: 2360, contentHeight: 2392 });
  sim.rest();
  sim.tick();
  assert.equal(sim.commands.length, 1);
  assert.equal(sim.pill, false);
});

test('intent latch: after the reader scrolls, nothing moves for the rest of the run', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  const count = sim.commands.length;
  sim.scrollBy(-400);
  const held = sim.scrollTop;
  for (let i = 0; i < 40; i += 1) {
    const edge = sim.edgeBottom + 24;
    sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  }
  sim.end();
  sim.tick({ edgeBottom: sim.edgeBottom + 300, contentHeight: sim.contentHeight + 300 });
  sim.rest();
  sim.tick();
  assert.equal(sim.commands.length, count);
  assert.equal(sim.scrollTop, held);
});

test('intent latch: our own scrolls never count as the reader scrolling', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 60 });
  // Only userScrolled() can detach; ticks after our own moves do not.
  assert.equal(sim.state.detached, false);
  assert.equal(sim.pill, false);
});

test('pill: shows once the reader has scrolled away and new content is below', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  assert.equal(sim.pill, false);
  assert.equal(sim.scrollBy(-400).pill, true);
  assert.equal(pillVisible(sim.state, sim.metrics()), true);
});

test('pill: hidden while the newest line is still in view, shown when it leaves', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // A small scroll that keeps the newest line on screen.
  assert.equal(sim.scrollBy(-40).pill, false);
  assert.equal(sim.tick({ edgeBottom: 2400, contentHeight: 2432 }).pill, false);
  assert.equal(sim.tick({ edgeBottom: 2900, contentHeight: 2932 }).pill, true);
});

test('pill: goes away when the reader reaches the bottom themselves', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  sim.scrollBy(-400);
  assert.equal(sim.pill, true);
  assert.equal(sim.scrollBy(400).pill, false);
  // Still their page for the rest of the run: more lines bring the pill back
  // instead of moving them.
  const count = sim.commands.length;
  assert.equal(sim.tick({ edgeBottom: sim.edgeBottom + 400, contentHeight: sim.contentHeight + 400 }).pill, true);
  assert.equal(sim.commands.length, count);
});

test('pill: stays after the run ends until everything is in view', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  sim.scrollBy(-400);
  sim.end();
  sim.tick();
  sim.rest();
  assert.equal(sim.tick().pill, true);
  sim.scrollBy(10000);
  assert.equal(sim.pill, false);
  // Finished: scrolling back up afterwards does not bring it back.
  sim.scrollBy(-400);
  assert.equal(sim.pill, false);
});

test('resume: the pill jumps to the newest content and following starts again', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  sim.scrollBy(-700);
  for (let i = 0; i < 10; i += 1) {
    const edge = sim.edgeBottom + 24;
    sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  }
  const result = sim.press();
  assert.equal(result.command.reason, 'resume');
  assert.equal(result.pill, false);
  assert.ok(sim.edgeBottom <= sim.scrollTop + VIEW, 'the newest line is on screen');
  assert.equal(sim.state.detached, false);
  // Following is back: the next overflow moves the page again.
  const count = sim.commands.length;
  for (let i = 0; i < 12; i += 1) {
    const edge = sim.edgeBottom + 24;
    sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  }
  assert.ok(sim.commands.length > count);
  assert.ok(sim.edgeBottom <= sim.scrollTop + VIEW);
});

test('resume: a run that fits on one screen is shown from its first line', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.scrollBy(-900);
  sim.tick({ edgeBottom: 2300, contentHeight: 2332 });
  assert.equal(sim.pill, true);
  sim.press();
  assert.equal(sim.scrollTop, 2000 - FOLLOW.TOP_GAP);
});

test('resume after the run has ended pages forward to the end and finishes the pill', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  sim.scrollBy(-700);
  sim.end();
  sim.tick({ edgeBottom: sim.edgeBottom + 200, contentHeight: sim.contentHeight + 200 });
  sim.rest();
  sim.tick();
  assert.equal(sim.pill, true);
  const from = sim.scrollTop;
  sim.press();
  // One page, keeping the line the fold had cut.
  assert.equal(sim.scrollTop, from + VIEW - FOLLOW.PILL_BAND - FOLLOW.PAGE_KEEP);
  assert.equal(sim.pill, true, 'more is still below');
  sim.press();
  assert.equal(sim.scrollTop, sim.edgeBottom + FOLLOW.BOTTOM_GAP - VIEW, 'never past the end');
  assert.equal(sim.tick().pill, false);
  assert.equal(sim.state.detached, false);
  assert.equal(sim.state.owed, false);
});

// --- The pill for a reader who never scrolled ------------------------------

// A result that lands all at once under a run row, taller than the view.
function tallResult(sim, { anchorTop = 2000, height = 1500 } = {}) {
  sim.begin();
  sim.tick({ anchorTop, edgeBottom: anchorTop + 60, contentHeight: anchorTop + 92 });
  sim.end();
  sim.tick({ edgeBottom: anchorTop + height, contentHeight: anchorTop + height + 32 });
}

test('run end: content left below the fold shows the pill, though the reader never scrolled', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  assert.equal(sim.state.detached, false);
  // Not while late panels may still be landing.
  assert.equal(sim.pill, false);
  // It shows once the run has come to rest, and stays.
  sim.rest();
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.commands.length, 1, 'only the anchor scroll: the reader is told, not moved');
});

test('run end: the pill does not flash while the reader is still being carried to the end', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  // A long reply: the reader is at its newest line when it ends.
  for (let edge = 2400; edge <= 3600; edge += 200) sim.tick({ edgeBottom: edge, contentHeight: edge + 32 });
  sim.end();
  // The view gets shorter (a strip docks) and a receipt lands, in two steps.
  let shown = sim.tick({ viewHeight: VIEW - 108 }).pill;
  shown = sim.tick({ edgeBottom: 3900, contentHeight: 3932 }).pill || shown;
  shown = sim.tick().pill || shown;
  assert.equal(shown, false);
  sim.rest();
  assert.equal(sim.tick().pill, false);
  assert.ok(sim.scrollTop + (VIEW - 108) >= 3900, 'the reader was carried to the end');
  assert.equal(sim.state.owed, false);
});

test('run end: no pill while the run is live and the reader is being followed', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 60 });
  assert.equal(sim.pill, false);
});

test('run end: no pill when everything the run produced is in view', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.tick({ edgeBottom: 2300, contentHeight: 2332 });
  sim.end();
  sim.tick({ edgeBottom: 2400, contentHeight: 2432 });
  assert.equal(sim.pill, false);
  sim.rest();
  assert.equal(sim.tick().pill, false);
  assert.equal(sim.state.owed, false);
  // What the learner opens later is their own: still no pill.
  sim.tick({ edgeBottom: 3400, contentHeight: 3432 });
  assert.equal(sim.pill, false);
});

test('run end: a panel that lands late, before the run comes to rest, shows the pill', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.tick({ edgeBottom: 2300, contentHeight: 2332 });
  sim.end();
  assert.equal(sim.tick().pill, false);
  // The cost card arrives a moment after the reply finished.
  sim.tick({ edgeBottom: 3000, contentHeight: 3032 });
  sim.rest();
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.commands.length, 1, 'and the reader is not moved');
});

test('run end: the pill answers for the run\'s own content, not what comes after it', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  // The run's content ends in view; a next-lab card sits below the fold.
  sim.tick({ edgeBottom: 2300, endBottom: 2500, contentHeight: 3200 });
  sim.rest();
  assert.equal(sim.tick().pill, false);
  assert.equal(sim.state.owed, false);
});

test('run end: the pill answers for everything through the last block of the run', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  // The growing edge is in view, but the "Now change something" block is not.
  sim.tick({ edgeBottom: 2300, endBottom: 2700, contentHeight: 3200 });
  sim.rest();
  assert.equal(sim.tick().pill, true);
});

test('run end: the pill hides once the end has been in view, and stays hidden', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  sim.rest();
  sim.tick();
  assert.equal(sim.pill, true);
  // Part of the way down: still more below.
  sim.moveTo(2500);
  assert.equal(sim.pill, true);
  // The end is on screen.
  sim.moveTo(3500 - VIEW);
  assert.equal(sim.pill, false);
  assert.equal(sim.state.owed, false);
  // Scrolling back up does not bring it back.
  sim.moveTo(2000);
  assert.equal(sim.pill, false);
  assert.equal(sim.commands.length, 1, 'the reader was never moved after the anchor');
});

test('run end: a press pages forward, so a long result is not skipped', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  sim.rest();
  sim.tick();
  const start = sim.scrollTop;
  let presses = 0;
  let last = start;
  while (sim.pill && presses < 10) {
    const result = sim.press();
    presses += 1;
    assert.equal(result.command.reason, 'resume');
    // The first line the band was hiding is on the new screen, under the header.
    assert.ok(sim.scrollTop <= last + VIEW - FOLLOW.PILL_BAND - FOLLOW.PAGE_KEEP);
    assert.ok(sim.scrollTop > last);
    last = sim.scrollTop;
  }
  assert.equal(presses, 2);
  assert.equal(sim.scrollTop, 3500 + FOLLOW.BOTTOM_GAP - VIEW, 'it stops at the end, not past it');
  assert.equal(sim.pill, false);
});

test('run end: a press from above the run starts at the run\'s first line', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.scrollBy(-1500);
  sim.end();
  sim.tick({ edgeBottom: 3500, contentHeight: 3532 });
  sim.rest();
  sim.tick();
  assert.equal(sim.pill, true);
  sim.press();
  assert.equal(sim.scrollTop, 2000 - FOLLOW.TOP_GAP);
});

test('run end: a new run clears the pill', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  sim.rest();
  assert.equal(sim.tick().pill, true);
  sim.begin();
  sim.tick({ anchorTop: 3600, edgeBottom: 3660, contentHeight: 3700 });
  assert.equal(sim.pill, false);
  assert.equal(sim.state.owed, false);
});

test('run end: no pill for a page that was restored rather than run', () => {
  const sim = page({ contentHeight: 5000 });
  sim.tick({ anchorTop: 2000, edgeBottom: 4800, endBottom: 4900 });
  assert.equal(sim.pill, false);
});

test('run end: leaving the lab finishes a waiting pill, but not a run in flight', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  sim.rest();
  sim.tick();
  assert.equal(sim.pill, true);
  sim.state = leave(sim.state);
  assert.equal(sim.tick().pill, false);

  const live = page({ contentHeight: 2100 });
  streamingTurn(live, { lines: 30 });
  live.scrollBy(-700);
  const before = live.state;
  assert.equal(leave(before), before);
});

test('run end: a hidden lab shows no pill', () => {
  const sim = page({ contentHeight: 2100 });
  tallResult(sim);
  assert.equal(sim.tick({ viewHeight: 0 }).pill, false);
});

test('new run: begin clears the latch and the pill, and anchors again', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  sim.scrollBy(-700);
  assert.equal(sim.pill, true);
  const count = sim.commands.length;
  // A second run starts while the pill is showing.
  sim.begin();
  const anchorTop = sim.contentHeight;
  const result = sim.tick({ anchorTop, edgeBottom: anchorTop + 60, contentHeight: anchorTop + 92 });
  assert.equal(result.pill, false);
  assert.equal(sim.state.detached, false);
  assert.equal(sim.commands.length, count + 1);
  assert.deepEqual(sim.commands.at(-1), { top: anchorTop - FOLLOW.TOP_GAP, reason: 'anchor' });
});

test('submit while scrolled up in a long transcript still anchors the new turn', () => {
  const sim = page({ scrollTop: 120, contentHeight: 5000 });
  sim.begin();
  sim.tick({ anchorTop: 5000, edgeBottom: 5060, contentHeight: 5092 });
  assert.equal(sim.scrollTop, 5000 - FOLLOW.TOP_GAP);
});

test('stop mid-stream: the run settles where it is', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  const count = sim.commands.length;
  const top = sim.scrollTop;
  sim.end();
  // A one-line "stopped" note that still fits.
  sim.tick({ edgeBottom: sim.edgeBottom + 20, contentHeight: sim.contentHeight + 20 });
  sim.rest();
  sim.tick();
  assert.equal(sim.commands.length, count);
  assert.equal(sim.scrollTop, top);
});

test('an error result that fits under the anchor does not move the page', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  sim.tick({ edgeBottom: 2110, contentHeight: 2140 });
  assert.equal(sim.commands.length, 1);
});

test('keyboard opening: a shorter view alone never moves the page or detaches', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  const count = sim.commands.length;
  const top = sim.scrollTop;
  sim.tick({ viewHeight: 300 });
  sim.tick({ viewHeight: VIEW });
  assert.equal(sim.commands.length, count);
  assert.equal(sim.scrollTop, top);
  assert.equal(sim.state.detached, false);
  assert.equal(sim.pill, false);
});

test('keyboard opening while idle does nothing either', () => {
  const sim = page({ scrollTop: 400, contentHeight: 3000 });
  sim.tick({ viewHeight: 300 });
  assert.deepEqual(sim.commands, []);
  assert.equal(sim.pill, false);
});

test('content that shrinks does not move the page or show the pill', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 30 });
  const count = sim.commands.length;
  // A placeholder is swapped for something shorter mid-run.
  const result = sim.tick({ edgeBottom: sim.edgeBottom - 200, contentHeight: sim.contentHeight - 200 });
  assert.equal(result.command, null);
  assert.equal(result.pill, false);
  // The held position stays reachable while the content is shorter.
  assert.ok(sim.contentHeight + result.pad >= sim.scrollTop + VIEW);
  assert.equal(sim.commands.length, count);
});

test('reserved space: once idle it only shrinks, and never under the reader', () => {
  const sim = page({ scrollTop: 1500, contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  sim.tick();
  sim.rest();
  const resting = sim.tick().pad;
  assert.equal(resting, 1984 + VIEW - 2100);
  // The reader scrolls up a little: only the part they can no longer see goes.
  assert.equal(sim.scrollBy(-100).pad, resting - 100);
  // Scrolling back down cannot bring it back.
  assert.equal(sim.scrollBy(100).pad, resting - 100);
  assert.equal(sim.scrollBy(-2000).pad, 0);
});

test('a hidden lab (no view height) is left alone', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  const result = sim.tick({ viewHeight: 0, anchorTop: 2000, edgeBottom: 2060 });
  assert.equal(result.command, null);
  assert.equal(sim.state.anchored, false);
});

test('a scroll in flight counts as already there', () => {
  let state = begin(createFollow());
  const base = { scrollTop: 300, viewHeight: VIEW, contentHeight: 2100, anchorTop: 2000, edgeBottom: 2060, stageTops: [] };
  let result = tick(state, base);
  assert.equal(result.command.top, 1984);
  state = result.state;
  // The animation has only reached 900, and content grew inside the target
  // view: nothing to do.
  result = tick(state, { ...base, scrollTop: 900, edgeBottom: 2500, contentHeight: 2532 });
  assert.equal(result.command, null);
  state = arrived(result.state);
  assert.equal(state.target, null);
});

test('userScrolled outside a run only cancels a scroll in flight', () => {
  const idle = createFollow();
  assert.equal(userScrolled(idle), idle);
  assert.equal(userScrolled({ ...idle, target: 40 }).target, null);
  assert.equal(userScrolled({ ...idle, target: 40 }).detached, false);
});

test('reduced motion jumps instead of animating', () => {
  assert.equal(behaviorFor(true), 'instant');
  assert.equal(behaviorFor(false), 'smooth');
});

test('lookahead scales with the view inside fixed bounds', () => {
  assert.equal(lookahead(100), FOLLOW.LOOKAHEAD_MIN);
  assert.equal(lookahead(400), 100);
  assert.equal(lookahead(2000), FOLLOW.LOOKAHEAD_MAX);
});

test('revealTop: nearest moves as little as possible', () => {
  const view = { scrollTop: 1000, viewHeight: VIEW };
  // Already in view.
  assert.equal(revealTop({ ...view, top: 1100, bottom: 1300 }), null);
  // Hanging off the bottom: line its bottom up with the bottom.
  assert.equal(revealTop({ ...view, top: 1500, bottom: 1800 }), 1800 + FOLLOW.TOP_GAP - VIEW);
  // Above the view: line its top up under the header.
  assert.equal(revealTop({ ...view, top: 700, bottom: 900 }), 700 - FOLLOW.TOP_GAP);
  // Taller than the view: start at its top so its heading stays on screen.
  assert.equal(revealTop({ ...view, top: 1500, bottom: 2600 }), 1500 - FOLLOW.TOP_GAP);
  // The reader is in the middle of something tall: stay.
  assert.equal(revealTop({ ...view, top: 600, bottom: 2600 }), null);
});

test('revealTop: start always lines the top up, and never goes negative', () => {
  assert.equal(revealTop({ scrollTop: 1000, viewHeight: VIEW, top: 1100, bottom: 1300, block: 'start' }), 1084);
  assert.equal(revealTop({ scrollTop: 300, viewHeight: VIEW, top: 4, bottom: 90, block: 'start' }), 0);
  assert.equal(revealTop({ scrollTop: 0, viewHeight: VIEW, top: 4, bottom: 90, block: 'start' }), null);
});

test('keys: paging keys and arrows scroll; Space only when no control has focus', () => {
  assert.equal(keyScrolls({ key: 'PageDown' }), true);
  assert.equal(keyScrolls({ key: 'Home', control: true }), true);
  assert.equal(keyScrolls({ key: 'ArrowUp' }), true);
  assert.equal(keyScrolls({ key: ' ' }), true);
  assert.equal(keyScrolls({ key: ' ', control: true }), false);
  // On a plain button, a link, or a word in a reply the arrows scroll the
  // page. (This used to expect false; a reader with focus on a word was
  // pulled back down after pressing the up arrow.)
  assert.equal(keyScrolls({ key: 'ArrowDown', control: true }), true);
  assert.equal(keyScrolls({ key: 'ArrowDown', control: true, widget: true }), false);
  assert.equal(keyScrolls({ key: 'ArrowDown', prevented: true }), false);
  assert.equal(keyScrolls({ key: 'ArrowDown', editable: true }), false);
  assert.equal(keyScrolls({ key: 'End', editable: true }), false);
  assert.equal(keyScrolls({ key: 'Enter' }), false);
  assert.equal(keyScrolls({ key: 'Tab' }), false);
  assert.equal(keyScrolls({ key: 'ArrowDown', ctrlKey: true }), false);
});

test('wheel and touch: only a real vertical gesture counts', () => {
  assert.equal(wheelScrolls({ deltaY: -3 }), true);
  assert.equal(wheelScrolls({ deltaY: 0 }), false);
  assert.equal(wheelScrolls({ deltaY: -120, ctrlKey: true }), false);
  assert.equal(touchScrolls(300, 300 + FOLLOW.TOUCH_SLOP), false);
  assert.equal(touchScrolls(300, 300 - FOLLOW.TOUCH_SLOP - 1), true);
});

test('an inner scroller takes the gesture while it has room that way', () => {
  const box = { scrollTop: 100, clientHeight: 320, scrollHeight: 900 };
  assert.equal(innerConsumes(box, -10), true);
  assert.equal(innerConsumes(box, 10), true);
  assert.equal(innerConsumes({ ...box, scrollTop: 0 }, -10), false);
  assert.equal(innerConsumes({ ...box, scrollTop: 580 }, 10), false);
  assert.equal(innerConsumes({ scrollTop: 0, clientHeight: 320, scrollHeight: 320 }, 10), false);
});

// --- One place scrolls -----------------------------------------------------

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(rel);
    return /\.jsx?$/.test(entry.name) ? [rel] : [];
  });
}

test('only the shared follow moves a scroller', () => {
  const moves = /\.scrollIntoView\(|\.scrollTo\(|\.scrollBy\(|\.scroll\(|\.scrollTop\s*[-+]?=(?!=)|\.scrollLeft\s*[-+]?=(?!=)/;
  const offenders = [...sources('components'), ...sources('pages')]
    .filter((file) => file !== path.join('components', 'useStreamFollow.js'))
    .filter((file) => moves.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('every lab is wired to the shared follow and marks its own turn', () => {
  const labs = {
    'components/ChatInterface.js': /useStreamFollow\(messagesContainerRef, \{ live: isLoading \}\)/,
    'components/CallWorkbench.js': /useStreamFollow\(\w+, \{ live: loading \}\)/,
    'components/ToolsWorkbench.js': /useStreamFollow\(\w+, \{ live: loading \}\)/,
    'components/DecisionWorkbench.js': /useStreamFollow\(\w+, \{ live: loading \}\)/,
    'components/CodeWorkbench.js': /useStreamFollow\(\w+, \{ live: loading \}\)/,
    'components/AgentWorkbench.js': /useStreamFollow\(\w+, \{ live: session\.status === 'running' \}\)/,
    'components/EvalsWorkbench.js': /useStreamFollow\(\w+, \{ live: loading \}\)/,
  };
  for (const [file, hook] of Object.entries(labs)) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(source, hook, `${file} uses the hook`);
    assert.match(source, /<FollowProvider\b/, `${file} shares it with the template`);
    assert.match(source, /<FollowTail\b/, `${file} renders the pill and the reserved space`);
    assert.match(source, /data-follow-edge/, `${file} marks its growing edge`);
  }
  for (const file of ['components/CallWorkbench.js', 'components/ToolsWorkbench.js', 'components/DecisionWorkbench.js', 'components/CodeWorkbench.js', 'components/AgentWorkbench.js', 'components/EvalsWorkbench.js', 'components/Message.js']) {
    assert.match(fs.readFileSync(path.join(ROOT, file), 'utf8'), /data-follow-anchor/, `${file} marks where a turn starts`);
  }
  // Lab 7's scorecard anchors directly to itself (not "start" / page top) so clicking
  // Run frames the live matrix front and center instead of scrolling back to the test set.
  const evalsSource = fs.readFileSync(path.join(ROOT, 'components/EvalsWorkbench.js'), 'utf8');
  assert.doesNotMatch(evalsSource, /data-follow-anchor="start"/, 'EvalsWorkbench anchors to the scorecard, not page top');
  assert.match(evalsSource, /evals-board-card"[\s\S]{0,120}data-follow-anchor=""/, 'EvalsWorkbench anchors directly to evals-board-card');
  // Stage hops: the four stages of Tools, Analyze's three, and Agent's final answer.
  assert.match(fs.readFileSync(path.join(ROOT, 'components/ToolsWorkbench.js'), 'utf8'), /data-follow-stage/);
  assert.match(fs.readFileSync(path.join(ROOT, 'components/CodeWorkbench.js'), 'utf8'), /data-follow-stage/);
  assert.match(fs.readFileSync(path.join(ROOT, 'components/AgentWorkbench.js'), 'utf8'), /agent-answer-card"[^>]*data-follow-stage/);
});

test('the streaming code block is held to the cap in CSS', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles/code.css'), 'utf8');
  assert.match(css, new RegExp(`\\.code-fence\\.is-capped \\.code-ts \\{[^}]*max-height: ${FOLLOW.STREAM_CAP}px`));
});

test('the reserved space resizes at once, even under the reduced-motion reset', () => {
  // base.css gives every element a 0.01ms transition when the visitor asks
  // for less motion. Left alone, the space would still be its old height when
  // the jump that needs it runs, and the jump would be cut short.
  const css = fs.readFileSync(path.join(ROOT, 'styles/lab.css'), 'utf8');
  assert.match(css, /\.follow-pad \{[^}]*transition-property: none;/);
});

test('the floating Liquid Glass button sits in a transparent pass-through lane of the height the module counts on', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles/lab.css'), 'utf8');
  const band = css.match(/\.new-below-band \{([^}]*)\}/)?.[1] ?? '';
  const pillCss = css.match(/\.new-below-pill \{([^}]*)\}/)?.[1] ?? '';
  // resume() and the settle rule keep lines clear of this height.
  assert.match(band, new RegExp(`height: ${FOLLOW.PILL_BAND}px;`));
  // Transparent pass-through lane: never an opaque bottom banner.
  assert.match(band, /background: transparent;/);
  assert.match(band, /pointer-events: none;/);
  assert.doesNotMatch(band, /border-top:/);
  assert.match(band, /width: var\(--band-width, 100%\);/);
  // Liquid Glass button: frosted backdrop blur + clickable circular target.
  assert.match(pillCss, /pointer-events: auto;/);
  assert.match(pillCss, /backdrop-filter: blur\(/);
  assert.match(pillCss, /width: 44px;/);
  assert.match(pillCss, /height: 44px;/);
  assert.match(css, /\.new-below-dock \{[^}]*position: sticky;[^}]*bottom: 0;[^}]*height: 0;/);
  // A control reached with Tab is scrolled into view above the floating lane.
  const margin = css.match(/\[data-new-below\] :where\([^)]*\):not\(\.new-below-pill\) \{\s*scroll-margin-bottom: (\d+)px;/);
  assert.ok(margin && Number(margin[1]) >= FOLLOW.PILL_BAND + FOLLOW.PILL_GAP);
});

test('the pill is announced once per appearance, politely', () => {
  const pill = fs.readFileSync(path.join(ROOT, 'components/NewBelowPill.js'), 'utf8');
  // One status line that is always on the page; only its text changes.
  assert.equal(pill.match(/role="status"/g)?.length, 1);
  assert.match(pill, /<span className="sr-only" role="status">\{visible \? NEW_BELOW_LABEL : ''\}<\/span>\s*\{visible && \(/);
  assert.doesNotMatch(pill, /aria-live|role="alert"/);
  // A real button with an accessible label, not a link or a div.
  assert.match(pill, /<button[\s\S]*?type="button"[\s\S]*?className="new-below-pill"[\s\S]*?onClick=\{onClick\}/);
  assert.match(pill, /<span className="sr-only">\{NEW_BELOW_LABEL\}<\/span>/);
});

test('the next-lab card is not part of a run: the follow\'s marks end before it', () => {
  const chat = fs.readFileSync(path.join(ROOT, 'components/ChatInterface.js'), 'utf8');
  assert.ok(chat.lastIndexOf('data-follow-edge') < chat.lastIndexOf('<NextLab'));
  const decide = fs.readFileSync(path.join(ROOT, 'components/DecisionWorkbench.js'), 'utf8');
  assert.match(decide, /data-follow-end/);
  assert.ok(decide.lastIndexOf('data-follow-end') < decide.lastIndexOf('<NextLab'));
  for (const file of ['components/CodeWorkbench.js', 'components/AgentWorkbench.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(source.lastIndexOf('data-follow-edge') < source.lastIndexOf('<NextLab'), file);
  }
  for (const file of ['components/CallWorkbench.js', 'components/ToolsWorkbench.js', 'components/EvalsWorkbench.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(source, /data-follow-end/, file);
    assert.ok(source.lastIndexOf('data-follow-end') < source.lastIndexOf('<NextLab'), file);
    assert.ok(source.lastIndexOf('data-follow-edge') < source.lastIndexOf('<NextLab'), file);
  }
  // The reply inside a Tools stage is not its own growing edge: the run's is.
  assert.match(
    fs.readFileSync(path.join(ROOT, 'components/Message.js'), 'utf8'),
    /data-follow-edge=\{role === 'assistant' && !bare \? '' : undefined\}/,
  );
});

test('Agent on a phone holds room for a second row of step buttons', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles/agent.css'), 'utf8');
  assert.match(css, /@media \(max-width: 680px\) \{[\s\S]*?\.agent-loop-track \{\s*min-height: 70px;\s*align-content: flex-start;/);
});

test('run end: less than a line left below the fold is not worth a pill', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  // The run's content ends 20px below the fold: the band would hide more.
  const fold = 2000 - FOLLOW.TOP_GAP + VIEW;
  sim.tick({ edgeBottom: fold + 20, contentHeight: fold + 400 });
  sim.rest();
  assert.equal(sim.tick().pill, false);
  assert.equal(sim.state.owed, false);
});

test('run end: more than a line left below the fold shows the pill', () => {
  const sim = page({ contentHeight: 2100 });
  sim.begin();
  sim.tick({ anchorTop: 2000, edgeBottom: 2060 });
  sim.end();
  const fold = 2000 - FOLLOW.TOP_GAP + VIEW;
  sim.tick({ edgeBottom: fold + FOLLOW.END_SLACK + 1, contentHeight: fold + 400 });
  sim.rest();
  assert.equal(sim.tick().pill, true);
  assert.equal(sim.commands.length, 1, 'only the anchor scroll');
});

// --- Found in independent review -------------------------------------------

test('settling: a late panel does not push a first turn at the very top off the screen', () => {
  const sim = page({ contentHeight: 300 });
  sim.begin();
  // The first turn of a conversation: its anchor is the top of the page.
  sim.tick({ anchorTop: 0, edgeBottom: 60 });
  sim.tick({ edgeBottom: 500, contentHeight: 532 });
  sim.end();
  // The receipt and the cost card land below the fold.
  sim.tick({ edgeBottom: 1100, contentHeight: 1132 });
  assert.equal(sim.commands.length, 0, 'the reply stays where it was read');
  assert.equal(sim.scrollTop, 0);
  sim.rest();
  assert.equal(sim.tick().pill, true, 'the reader is told instead');
});

test('settling: a first line that settled a few pixels higher after the anchor is still kept on screen', () => {
  const sim = page({ contentHeight: 1200 });
  sim.begin();
  // Anchored while the opening was still easing into place.
  sim.tick({ anchorTop: 243, edgeBottom: 830 });
  assert.equal(sim.scrollTop, 243 - FOLLOW.TOP_GAP);
  sim.end();
  // The opening came to rest 2px higher, and the response lands below the fold.
  sim.tick({ anchorTop: 241, edgeBottom: 1094, contentHeight: 1900 });
  assert.equal(sim.commands.length, 1, 'only the anchor scroll');
  assert.equal(sim.scrollTop, 243 - FOLLOW.TOP_GAP);
  sim.rest();
  assert.equal(sim.tick().pill, true, 'the reader is told instead');
});

test('settling: a first line the reader was carried past does not hold a late panel back', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 60 });
  const before = sim.scrollTop;
  sim.end();
  sim.tick({ edgeBottom: sim.edgeBottom + 200, contentHeight: sim.contentHeight + 200 });
  assert.ok(sim.scrollTop > before, 'the receipt is followed');
});

test('settling: a stage heading within a few pixels of the top is still kept on screen', () => {
  const sim = page({ contentHeight: 300 });
  sim.begin();
  sim.tick({ anchorTop: 0, edgeBottom: 60, stageTops: [8] });
  sim.tick({ edgeBottom: 500, contentHeight: 532 });
  sim.end();
  sim.tick({ edgeBottom: 1100, contentHeight: 1132 });
  assert.equal(sim.scrollTop, 0);
});

test('a press while the run is still settling keeps the pill while more is below', () => {
  const sim = page({ contentHeight: 2100 });
  streamingTurn(sim, { lines: 60 });
  sim.scrollBy(-1200);
  sim.end();
  assert.equal(sim.tick().pill, true);
  sim.press();
  assert.equal(sim.pill, true, 'no gap between the press and the page coming to rest');
  assert.equal(sim.tick().pill, true);
  sim.rest();
  assert.equal(sim.tick().pill, true);
  // And it still finishes once the end has been reached.
  sim.scrollBy(10000);
  assert.equal(sim.pill, false);
  assert.equal(sim.state.detached, false);
  assert.equal(sim.state.owed, false);
});

test('keys: paging keys belong to a slider, tab, or menu item that has focus', () => {
  for (const key of ['Home', 'End', 'PageUp', 'PageDown']) {
    assert.equal(keyScrolls({ key, control: true, widget: true }), false, key);
    assert.equal(keyScrolls({ key, control: true }), true, `${key} on a plain button still pages`);
  }
});

test('keys: only real controls count as controls, not everything inside a labelled region', () => {
  const source = fs.readFileSync(path.join(ROOT, 'components/useStreamFollow.js'), 'utf8');
  const control = source.match(/const CONTROL = (\[[\s\S]*?\]\.join\(', '\)|'[^']*');/);
  assert.ok(control, 'CONTROL selector found');
  assert.doesNotMatch(control[1], /(^|[\s,'])\[role\]/, 'a bare [role] matches every child of a tabpanel');
  assert.match(source, /widget: Boolean\(target\?\.closest\(WIDGET\)\)/);
  assert.match(source, /prevented: event\.defaultPrevented/);
});

test('focus: a control behind the pill band is brought above it, and no further than it needs', () => {
  const view = 600;
  const limit = view - FOLLOW.PILL_BAND - FOLLOW.PILL_GAP;
  assert.equal(nudgeAboveBand({ top: 100, bottom: 140, viewHeight: view }), 0, 'already clear');
  assert.equal(nudgeAboveBand({ top: 540, bottom: 580, viewHeight: view }), 580 - limit);
  assert.equal(nudgeAboveBand({ top: 590, bottom: 690, viewHeight: view }), 690 - limit, 'partly below the view');
  // Something taller than the room above the band keeps its own top on screen.
  assert.equal(nudgeAboveBand({ top: 40, bottom: 900, viewHeight: view }), 40 - FOLLOW.TOP_GAP);
  assert.equal(nudgeAboveBand({ top: 0, bottom: 900, viewHeight: view }), 0);
});
