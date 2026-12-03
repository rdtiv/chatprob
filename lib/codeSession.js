// Picker, ask, follow-up, stop, and reset for the Code tab. A follow-up
// cannot change the table. Reset drops the thread and returns to the four cards.

export const MAX_TURNS = 5;

export function initialCodeSession() {
  return {
    phase: 'picker',
    datasetId: null,
    status: 'idle',
    turns: [],
  };
}

export function pickDataset(session, datasetId) {
  return {
    phase: 'dataset',
    datasetId,
    status: 'idle',
    turns: [],
  };
}

export function markRunStarted(session) {
  if (session?.phase !== 'dataset') return session;
  return { ...session, status: 'loading' };
}

export function markRunFinished(session) {
  if (session?.phase !== 'dataset') return session;
  return { ...session, status: 'ready' };
}

export function markRunFailed(session, errorMessage) {
  if (session?.phase !== 'dataset') return session;
  const turns = (session.turns || []).map((turn) => (
    turn?.live
      ? {
        ...turn,
        markdown: turn.markdownSource ? turn.markdown : '',
        live: false,
        livePhase: 'done',
        error: turn.error || errorMessage || 'The model did not answer. Try again.',
        errorKind: turn.errorKind || 'api',
      }
      : turn
  ));
  return { ...session, status: 'error', turns };
}

export function noteFollowUp(session, datasetId) {
  if (session?.phase !== 'dataset' || !session.datasetId) {
    return { ok: false, error: 'Pick a table first.' };
  }
  if (session.datasetId !== datasetId) {
    return { ok: false, error: 'A follow-up stays on this table. Reset to pick another.', session };
  }
  return { ok: true, session: { ...session, status: 'loading' } };
}

export function recordTurn(session, turn) {
  if (session?.phase !== 'dataset') return session;
  return {
    ...session,
    status: 'ready',
    turns: [...(session.turns || []), turn],
  };
}

export function historyFromTurns(turns) {
  const history = [];
  for (const turn of turns || []) {
    if (!turn?.user) continue;
    if (turn.live || turn.stopped) continue;
    if (turn.output == null && turn.errorKind === 'api') continue;
    history.push({ role: 'user', content: String(turn.user) });
    const note = turn.output != null
      ? `The sandbox returned ${JSON.stringify(turn.output)}`
      : String(turn.error || 'The code did not finish.');
    history.push({ role: 'assistant', content: note });
  }
  return history;
}

export function isThreadAtLimit(turns) {
  return historyFromTurns(turns).length > (MAX_TURNS - 1) * 2;
}

export function beginRun(session, controller) {
  controller?.abort();
  return {
    session: markRunStarted(session),
    controller: new AbortController(),
  };
}

// Stops an in-flight turn without wiping the earlier thread on this table.
export function stopRun(session, controller) {
  controller?.abort();
  if (session?.phase !== 'dataset') {
    return { session, controller: null };
  }
  const turns = (session.turns || []).map((turn) => (
    turn?.live
      ? {
        ...turn,
        markdown: turn.markdownSource ? turn.markdown : '',
        live: false,
        livePhase: 'done',
        stopped: true,
      }
      : turn
  ));
  return {
    session: {
      ...session,
      status: turns.length ? 'ready' : 'idle',
      turns,
    },
    controller: null,
  };
}

// Two-click Reset lands here: four cards again, empty thread, and any
// request still running is aborted.
export function resetToPicker(controller) {
  controller?.abort();
  return {
    session: initialCodeSession(),
    controller: null,
  };
}
