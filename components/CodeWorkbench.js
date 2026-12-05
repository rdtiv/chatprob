import { Fragment, forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import { CODE_DATASETS, getDataset } from '../lib/codeDatasets';
import {
  MAX_TURNS,
  beginRun,
  historyFromTurns,
  initialCodeSession,
  isThreadAtLimit,
  markRunFailed,
  noteFollowUp,
  pickDataset,
  resetToPicker,
  stopRun,
} from '../lib/codeSession';
import { RUN_LABELS } from '../lib/coachCopy';
import { STAGE_TITLES } from '../lib/codeFlow';
import { applyCodeEvent, readCodeStream, visibleTypeScript } from '../lib/codeStream';
import { formatElapsed } from '../lib/decisionPlayground';
import { formatUsd, rateFor, turnCost } from '../lib/openaiRates';
import { plainRunError } from '../lib/toolsLab';
import { readApiError } from '../lib/rateLimit';
import { formatTokenSummary } from '../lib/usage';
import CodeAnswerBox from './CodeAnswerBox';
import CodeFence from './CodeFence';
import CodeFlowDiagram from './CodeFlowDiagram';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import RunButton from './lab/RunButton';
import { createStartGuard } from '../lib/startGuard';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';

const EXAMPLE_CARDS = CODE_DATASETS.map(({ id, title, blurb }) => ({ id, title, blurb }));

// What the code fence says while the first stage is still streaming.
function liveStageLabel(turn) {
  if (turn?.livePhase === 'running') return 'Running in the sandbox…';
  if (turn?.livePhase === 'markdown' || turn?.livePhase === 'result') return 'Writing the write-up…';
  return 'Writing code…';
}

function formatSandboxMs(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 1) return '<1 ms';
  return `${Math.round(ms)} ms`;
}

// The receipt shows one time: all three stages added up. Each stage shows
// its own time next to its heading.
function totalTime(timing) {
  if (!timing) return null;
  const parts = [timing.codeMs, timing.sandboxMs, timing.narrativeMs].filter(Number.isFinite);
  if (!parts.length) return null;
  return formatElapsed(parts.reduce((sum, ms) => sum + ms, 0));
}

function receiptParts(turn) {
  const rates = turn.model ? rateFor(turn.model) : null;
  const cost = rates && turn.usage ? turnCost(turn.usage, rates) : null;
  return {
    model: turn.model || null,
    time: totalTime(turn.timing),
    tokens: formatTokenSummary(turn.usage) || null,
    cost: cost && cost.total > 0 ? formatUsd(cost.total) : null,
  };
}

function formatJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function RequestMessageList({ title, subtitle, messages }) {
  if (!Array.isArray(messages) || !messages.length) return null;
  return (
    <div className="lab-exact-block">
      <div className="code-request-head">
        <strong>{title}</strong>
        {subtitle ? <span>{subtitle}</span> : null}
      </div>
      <ol className="lab-exact-list" aria-label={title}>
        {messages.map((item, idx) => (
          <li key={idx} className="lab-exact-item">
            <span className="lab-exact-role">{item.role}</span>
            <pre className="lab-exact-body">{item.content}</pre>
          </li>
        ))}
      </ol>
    </div>
  );
}

const CodeWorkbench = forwardRef(function CodeWorkbench({ hidden = false, onDirtyChange, onOpenLab, onHome }, ref) {
  const [session, setSession] = useState(initialCodeSession);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const [tableOpen, setTableOpen] = useState(false);
  const [tableCache, setTableCache] = useState({});
  const requestRef = useRef(0);
  const abortRef = useRef(null);
  const askInputRef = useRef(null);
  const askSectionRef = useRef(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    requestRef.current += 1;
  }, []);

  const dataset = session.datasetId ? getDataset(session.datasetId) : null;
  const loading = session.status === 'loading';

  // Scrolling goes through the shared follow (lib/scrollFollow.js): a new
  // question is anchored under the header, each stage heading is brought up
  // as its stage outgrows the view, and the reader is never pulled back.
  const rootRef = useRef(null);
  const errorRef = useRef(null);
  const pageFollow = useStreamFollow(rootRef, { live: loading });
  const { reveal: followReveal, show: followShow } = pageFollow;

  // A request that failed outright takes its turn off the page and leaves
  // only this line, so make sure the line is where the reader is looking.
  useEffect(() => {
    if (error) followShow(errorRef.current);
  }, [error, followShow]);
  const atLimit = isThreadAtLimit(session.turns);
  const cachedTable = dataset ? tableCache[dataset.id] : null;

  const loadFullTable = useCallback(async (datasetId) => {
    if (!datasetId) return;
    setTableCache((current) => {
      const existing = current[datasetId];
      if (existing && (existing.status === 'ready' || existing.status === 'loading')) {
        return current;
      }
      return {
        ...current,
        [datasetId]: { status: 'loading', rows: null, fields: null, error: null },
      };
    });
    try {
      const res = await fetch(`/api/code-table?datasetId=${encodeURIComponent(datasetId)}`);
      if (!res.ok) throw new Error(await readApiError(res, 'Could not load the saved table.'));
      const data = await res.json();
      setTableCache((current) => ({
        ...current,
        [datasetId]: {
          status: 'ready',
          rows: Array.isArray(data.rows) ? data.rows : [],
          fields: Array.isArray(data.fields) ? data.fields : null,
          sampleSize: Number.isFinite(data.sampleSize) ? data.sampleSize : 4,
          error: null,
        },
      }));
    } catch {
      setTableCache((current) => ({
        ...current,
        [datasetId]: {
          status: 'error',
          rows: null,
          fields: null,
          error: 'Could not load all rows from the server. Showing the 4 sample rows instead.',
        },
      }));
    }
  }, []);

  const jumpToStage = useCallback((stageId, turnIndex = null) => {
    if (stageId === 'table') {
      if (dataset) {
        setTableOpen(true);
        if (!tableCache[dataset.id] || tableCache[dataset.id].status === 'error') {
          loadFullTable(dataset.id);
        }
      }
      requestAnimationFrame(() => {
        followReveal(document.getElementById('code-table-card'), 'start');
      });
      return;
    }
    if (turnIndex === null) return;
    followReveal(document.getElementById(`code-turn-${turnIndex}-${stageId}`), 'start');
  }, [dataset, loadFullTable, tableCache, followReveal]);

  const reset = useCallback(() => {
    const next = resetToPicker(abortRef.current);
    abortRef.current = next.controller;
    requestRef.current += 1;
    setSession(next.session);
    setDraft('');
    setError(null);
    setTableOpen(false);
  }, []);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  useEffect(() => {
    onDirtyChange?.(session.phase !== 'picker' || session.turns.length > 0 || loading);
  }, [session.phase, session.turns.length, loading, onDirtyChange]);

  const stop = useCallback(() => {
    requestRef.current += 1;
    setSession((current) => {
      const next = stopRun(current, abortRef.current);
      abortRef.current = next.controller;
      return next.session;
    });
    setError(null);
  }, []);

  const pick = (id) => {
    const card = getDataset(id);
    if (!card || loading) return;
    abortRef.current?.abort();
    abortRef.current = null;
    requestRef.current += 1;
    setError(null);
    setDraft(card.question);
    setTableOpen(false);
    setSession(pickDataset(initialCodeSession(), id));
  };

  const toggleTable = () => {
    if (!dataset) return;
    const nextOpen = !tableOpen;
    setTableOpen(nextOpen);
    if (nextOpen && (!cachedTable || cachedTable.status === 'error')) {
      loadFullTable(dataset.id);
    }
  };

  const focusFollowUp = useCallback((prefill = null) => {
    if (typeof prefill === 'string') {
      setDraft(prefill);
    }
    requestAnimationFrame(() => {
      followReveal(askSectionRef.current, 'nearest');
      const el = askInputRef.current;
      if (el) {
        // The follow has already placed the box; focusing must not move it.
        el.focus({ preventScroll: true });
        const len = el.value.length;
        el.setSelectionRange?.(len, len);
      }
    });
  }, [followReveal]);

  const [allowStart] = useState(() => createStartGuard());
  const focusWasInAskRef = useRef(false);
  const prevLoadingRef = useRef(false);

  // When the first Analyze run starts, `askSection` moves below the live turn
  // and unmounts the focused submit button; when any run ends, clearing the
  // draft disables the submit button. In both cases, recover focus only if it
  // actually dropped to document.body after a submission from inside the form.
  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    prevLoadingRef.current = loading;
    if (!focusWasInAskRef.current) return;
    const active = document.activeElement;
    const dropped = !active || active === document.body || Boolean(active.matches?.(':disabled'));
    if (!wasLoading && loading) {
      if (dropped) {
        const turns = rootRef.current?.querySelectorAll('.code-turn');
        const liveTurn = turns?.[turns.length - 1];
        if (liveTurn) {
          if (!liveTurn.hasAttribute('tabindex')) {
            liveTurn.setAttribute('tabindex', '-1');
            liveTurn.addEventListener('blur', () => liveTurn.removeAttribute('tabindex'), { once: true });
          }
          liveTurn.focus({ preventScroll: true });
        }
      }
    } else if (wasLoading && !loading) {
      focusWasInAskRef.current = false;
      const hasSelection = Boolean(window.getSelection?.()?.toString());
      if (dropped && !hasSelection) {
        askInputRef.current?.focus({ preventScroll: true });
      }
    }
  }, [loading, session.turns.length]);

  const ask = async (overrideMessage = null) => {
    if (!dataset) return;
    const raw = typeof overrideMessage === 'string' ? overrideMessage : draft;
    const message = raw.trim();
    if (!message || loading || atLimit) return;
    if (!allowStart()) return;
    focusWasInAskRef.current = Boolean(askSectionRef.current?.contains(document.activeElement));
    if (session.turns.length) {
      const follow = noteFollowUp(session, dataset.id);
      if (!follow.ok) {
        setError(follow.error);
        return;
      }
    }
    const started = beginRun(session, abortRef.current);
    abortRef.current = started.controller;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    const history = historyFromTurns(session.turns);
    const live = {
      user: message,
      typescript: '',
      markdown: '',
      error: '',
      errorKind: null,
      output: null,
      rowCount: dataset.rowCount,
      sandboxMs: null,
      codeMs: null,
      markdownSource: null,
      ungrounded: [],
      replaced: false,
      model: null,
      usage: null,
      timing: null,
      requests: null,
      stopped: false,
      live: true,
      livePhase: 'code',
    };
    setSession({
      ...started.session,
      turns: [...started.session.turns, live],
    });
    setDraft('');
    setError(null);
    let sawTerminal = false;
    try {
      const response = await fetch('/api/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetId: dataset.id,
          message,
          history,
        }),
        signal: started.controller.signal,
      });
      if (requestId !== requestRef.current) return;
      if (!response.ok || !response.body) {
        const msg = await readApiError(response, 'The model did not answer. Try again.');
        if (requestId !== requestRef.current) return;
        setSession(markRunFailed({
          ...started.session,
          turns: started.session.turns,
        }, msg));
        setDraft(message);
        setError(msg);
        return;
      }
      await readCodeStream(response.body, (event) => {
        if (requestId !== requestRef.current) return;
        const normalized = event.type === 'error'
          ? { ...event, message: plainRunError(event.message || 'The model did not answer. Try again.') }
          : event;
        if (normalized.type === 'done' || normalized.type === 'error') sawTerminal = true;
        setSession((current) => {
          if (current.phase !== 'dataset') return current;
          const turns = current.turns.slice();
          const last = turns[turns.length - 1];
          if (!last) return current;
          turns[turns.length - 1] = applyCodeEvent(last, normalized);
          let status = current.status;
          if (normalized.type === 'done') status = 'ready';
          if (normalized.type === 'error') status = 'error';
          return { ...current, status, turns };
        });
      }, started.controller.signal);
      if (requestId !== requestRef.current) return;
      if (!sawTerminal) {
        setSession((current) => markRunFailed(current, 'The stream ended before the run finished. Try again.'));
      }
    } catch (fetchError) {
      if (requestId !== requestRef.current) return;
      if (fetchError?.name === 'AbortError') return;
      setSession(markRunFailed(started.session, 'The model did not answer. Try again.'));
      setDraft(message);
      setError('The model did not answer. Try again.');
    }
  };

  const tableRows = cachedTable?.status === 'ready' && cachedTable.rows?.length
    ? cachedTable.rows
    : (dataset?.sample || []);
  const tableFields = cachedTable?.fields?.length
    ? cachedTable.fields
    : (dataset?.fields || []);
  const sampleBoundary = cachedTable?.sampleSize ?? dataset?.sample?.length ?? 4;
  const showingAllRows = cachedTable?.status === 'ready' && tableRows.length > sampleBoundary;
  const hasSettledTurn = session.turns.some((turn) => !turn.live);
  const askedQuestions = new Set(
    session.turns.map((turn) => turn.user.trim().toLowerCase()),
  );
  const remainingFollowUps = (dataset?.followUps || []).filter(
    (prompt) => !askedQuestions.has(prompt.trim().toLowerCase()),
  );

  const datasetIndex = dataset ? CODE_DATASETS.findIndex((item) => item.id === dataset.id) : -1;
  const runState = loading ? 'busy' : session.turns.length ? 'again' : 'idle';

  // The question and its button. Before the first run it sits right under
  // the example title; after a run it becomes the last stage, "Your turn".
  const askSection = !dataset ? null : atLimit ? (
    <p className="decision-note" role="status">
      This example reached its limit of {MAX_TURNS} questions. Use Reset to start it again.
    </p>
  ) : (
    <section
      ref={askSectionRef}
      // Once a run has settled, this card is the newest thing on the page.
      data-follow-edge={session.turns.length > 0 && !loading ? '' : undefined}
      className={hasSettledTurn ? 'decision-card code-step4-card' : 'code-ask-wrap'}
      aria-label={hasSettledTurn ? `Stage 4: ${STAGE_TITLES.yourTurn}` : 'Ask a question'}
    >
      {hasSettledTurn && (
        <div className="code-step4-head">
          <div className="code-step-head">
            <span className="code-step-badge is-next">Stage 4</span>
            <h2>{STAGE_TITLES.yourTurn}</h2>
          </div>
          <p className="code-step-caption">
            Nothing here is prepared ahead of time. Change the question and the model writes new code, our server runs it on all {dataset.rowCount} rows, and the model writes a new write-up.
          </p>
        </div>
      )}

      {hasSettledTurn && (
        <ChangeSomething
          className="code-change"
          chips={remainingFollowUps.map((prompt) => ({
            id: prompt,
            label: prompt,
            onClick: () => ask(prompt),
          }))}
          disabled={loading}
        />
      )}

      <form
        className="code-ask"
        onSubmit={(event) => {
          event.preventDefault();
          ask();
        }}
      >
        <label htmlFor="code-ask">
          {hasSettledTurn ? 'Or write your own question about this table' : 'The question'}
          <textarea
            ref={askInputRef}
            id="code-ask"
            rows={3}
            value={draft}
            placeholder={hasSettledTurn ? 'Ask for a different filter, measure, or comparison…' : undefined}
            maxLength={2000}
            readOnly={loading}
            aria-disabled={loading || undefined}
            onChange={(event) => {
              if (!loading) setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                ask();
              }
            }}
          />
        </label>
        <div className="lab-actions code-ask-actions">
          <RunButton
            type="submit"
            labels={RUN_LABELS.analyze}
            state={runState}
            disabled={loading || !draft.trim()}
          />
          {loading && (
            <button
              type="button"
              className="lab-run-button is-stop"
              onClick={stop}
            >
              Stop
            </button>
          )}
          {!loading && (
            <span className="code-ask-hint">⌘↵ or Ctrl↵ to ask</span>
          )}
        </div>
      </form>
    </section>
  );

  return (
    <div
      ref={rootRef}
      className="decision-workbench code-workbench"
      id="mode-panel-code"
      role="tabpanel"
      aria-labelledby="mode-tab-code"
      hidden={hidden}
      aria-busy={loading}
    >
      <FollowProvider value={pageFollow.api}>
      {session.phase === 'picker' || !dataset ? (
        <>
          <LabIntro labId="analyze" />
          <ExampleCards examples={EXAMPLE_CARDS} onPick={pick} />
        </>
      ) : (
        <div className="decision-expand" key={dataset.id}>
          <LabIntro labId="analyze" compact />
          <LabCrumb onBack={reset} index={datasetIndex} total={CODE_DATASETS.length} />
          <ExampleHead title={dataset.title} blurb={dataset.blurb} />

          {session.turns.length === 0 && askSection}

          <section className="decision-card" id="code-table-card" aria-label="The saved table">
            <header className="decision-card-head">
              <h3>The saved table</h3>
              <span className="code-meta-pill">{dataset.rowCount} rows · <code>{dataset.constant}</code></span>
            </header>
            <p className="decision-note">
              {dataset.tableLine} The code reads it as <code>{dataset.constant}</code>. You do not upload anything.
            </p>
            <div className="code-disclosure">
              <button
                type="button"
                className="code-disclosure-trigger"
                aria-expanded={tableOpen}
                onClick={toggleTable}
              >
                <span className="code-disclosure-caret" aria-hidden="true">{tableOpen ? '▾' : '▸'}</span>
                <span>Look at the saved table (all {dataset.rowCount} rows)</span>
                <span className="code-disclosure-file">{dataset.file}</span>
              </button>
              {tableOpen && (
                <div className="code-disclosure-body">
                  <div className="code-table-toolbar">
                    <p className="code-disclosure-note">
                      {cachedTable?.status === 'loading'
                        ? `Loading all ${dataset.rowCount} rows from ${dataset.file}…`
                        : showingAllRows
                          ? `Showing all ${tableRows.length} rows of ${dataset.file}. Only rows 1–${sampleBoundary} (highlighted) are sent to the model as a sample. Our server runs the code on all ${tableRows.length}.`
                          : `The model sees only the column names, the category values, and these ${sampleBoundary} sample rows. Our server runs the code it writes on all ${dataset.rowCount}.`}
                    </p>
                    {cachedTable?.status === 'error' && (
                      <button
                        type="button"
                        className="code-table-retry"
                        onClick={() => loadFullTable(dataset.id)}
                      >
                        Retry full table
                      </button>
                    )}
                  </div>
                  {cachedTable?.error && (
                    <p className="code-disclosure-warn">{cachedTable.error}</p>
                  )}
                  <div className="code-table-scroll" role="region" aria-label={`All rows of ${dataset.file}`} tabIndex={0}>
                    <table className="code-sample-table">
                      <thead>
                        <tr>
                          <th className="code-row-num" scope="col">#</th>
                          {tableFields.map((field) => <th key={field} scope="col">{field}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {tableRows.map((row, rowIndex) => {
                          const isSample = rowIndex < sampleBoundary;
                          const showDivider = showingAllRows && rowIndex === sampleBoundary;
                          return (
                            <Fragment key={rowIndex}>
                              {showDivider && (
                                <tr className="code-sample-divider">
                                  <td colSpan={tableFields.length + 1}>
                                    ↑ Rows 1–{sampleBoundary} are sent to the model as a sample · ↓ Rows {sampleBoundary + 1}–{tableRows.length} stay on our server. Only the sandbox reads them.
                                  </td>
                                </tr>
                              )}
                              <tr className={isSample ? 'is-sample-row' : ''}>
                                <td className="code-row-num">{rowIndex + 1}</td>
                                {tableFields.map((field) => <td key={field}>{row[field]}</td>)}
                              </tr>
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </section>

          {session.turns.length === 0 && (
            <CodeFlowDiagram dataset={dataset} onSelectStage={(stageId) => jumpToStage(stageId, null)} />
          )}

          {session.turns.map((turn, index) => {
            const code = visibleTypeScript(turn.typescript);
            const hasSandboxOutput = turn.output !== null && turn.output !== undefined;
            const jsonText = hasSandboxOutput ? formatJson(turn.output) : '';
            const receipt = !turn.live ? receiptParts(turn) : null;
            const hasRequests = Boolean(turn.requests?.code || turn.requests?.narrative);
            const stage1Time = turn.timing?.codeMs ?? turn.codeMs;
            const stage2Time = turn.timing?.sandboxMs ?? turn.sandboxMs;
            const rowsUsed = turn.rowCount ?? dataset.rowCount;
            return (
              // For the scroll follow: a turn starts at "You asked", grows at
              // its own end while it runs, and has a heading per stage.
              <article className="code-turn" key={`${turn.user}-${index}`} data-follow-anchor="" data-follow-edge="">
                <div className="code-ask-head">
                  <h3 className="code-ask-label">You asked</h3>
                  {turn.live && loading ? (
                    <button
                      type="button"
                      className="lab-run-button is-stop code-stop-inline"
                      onClick={stop}
                    >
                      Stop
                    </button>
                  ) : (!turn.live && !loading && !atLimit && (
                    <button
                      type="button"
                      className="code-reask-btn"
                      onClick={() => focusFollowUp(turn.user)}
                    >
                      Edit and ask again
                    </button>
                  ))}
                </div>
                <p className="code-question">{turn.user}</p>

                {(code || (turn.live && turn.livePhase === 'code')) && (
                  <section
                    id={`code-turn-${index}-step-1`}
                    data-follow-stage=""
                    className="code-step"
                    aria-label={`Stage 1: ${STAGE_TITLES.code}`}
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge">Stage 1</span>
                      <h2 className="code-ask-label">{STAGE_TITLES.code}</h2>
                      {Number.isFinite(stage1Time) && !turn.live && (
                        <span className="code-step-meta">{formatElapsed(stage1Time)}</span>
                      )}
                    </div>
                    <p className="code-step-caption">
                      The model saw the column names, the category values, and 4 sample rows of <code>{dataset.constant}</code>. It never sees the full table.
                    </p>
                    {code ? (
                      <CodeFence
                        source={code}
                        writing={Boolean(turn.live && turn.livePhase === 'code')}
                        status={turn.live ? liveStageLabel(turn) : ''}
                      />
                    ) : (
                      <p className="code-running">Waiting for the model to start writing…</p>
                    )}
                  </section>
                )}

                {turn.live && turn.livePhase === 'running' && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    data-follow-stage=""
                    className="code-step"
                    aria-label={`Stage 2: ${STAGE_TITLES.run}`}
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge">Stage 2</span>
                      <h2 className="code-ask-label">{STAGE_TITLES.run}</h2>
                    </div>
                    <p className="code-running">
                      Running <code>analyze()</code> on all {rowsUsed} saved rows in a fresh sandbox: no network, no disk, a 1-second limit.
                    </p>
                  </section>
                )}

                {hasSandboxOutput && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    data-follow-stage=""
                    className="decision-card code-sandbox-card"
                    aria-label={`Stage 2: ${STAGE_TITLES.run}`}
                  >
                    <header className="decision-card-head">
                      <div className="code-step-head">
                        <span className="code-step-badge">Stage 2</span>
                        <h2>{STAGE_TITLES.run}</h2>
                      </div>
                      <span className="code-meta-pill">
                        {rowsUsed} rows
                        {formatSandboxMs(stage2Time) ? ` · ${formatSandboxMs(stage2Time)}` : ''}
                        {' · no network or disk'}
                      </span>
                    </header>
                    <pre className="code-json"><code>{jsonText}</code></pre>
                    <p className="code-step-caption">
                      Our server ran the code and got this JSON. Only this JSON goes to the model for the write-up. It never sees the table rows or the code.
                    </p>
                  </section>
                )}

                {turn.error && turn.errorKind === 'sandbox' && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    data-follow-stage=""
                    className="code-teaching"
                    aria-label={`Stage 2: ${STAGE_TITLES.run}`}
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge is-warn">Stage 2</span>
                      <h2>{STAGE_TITLES.run}</h2>
                    </div>
                    <p><strong>The sandbox stopped the code.</strong> {turn.error}</p>
                    <p className="code-step-caption">
                      Our server runs <code>analyze()</code> in a fresh sandbox with no network, no files, no code built from text, and a 1-second limit.
                    </p>
                  </section>
                )}

                {turn.markdown && (turn.live || turn.markdownSource) && (
                  <section
                    id={`code-turn-${index}-step-3`}
                    data-follow-stage=""
                    className="decision-card code-narrative-card"
                    aria-label={`Stage 3: ${STAGE_TITLES.explain}`}
                  >
                    <header className="decision-card-head">
                      <div className="code-step-head">
                        <span className="code-step-badge">Stage 3</span>
                        <h2>{STAGE_TITLES.explain}</h2>
                      </div>
                      {!turn.live && turn.markdownSource === 'model' && (
                        <span className="code-grounding-pill is-verified">Numbers checked against JSON</span>
                      )}
                      {!turn.live && turn.markdownSource === 'run' && (
                        <span className="code-grounding-pill is-replaced">Draft replaced by our server</span>
                      )}
                    </header>
                    <CodeAnswerBox
                      markdown={turn.markdown}
                      writing={Boolean(turn.live && turn.livePhase === 'markdown')}
                      replaced={!turn.live && turn.markdownSource === 'run'}
                      model={turn.model || turn.usage?.model || null}
                    />
                    {!turn.live && turn.markdownSource === 'model' && (
                      <p className="code-grounding-note">
                        <strong>Our check:</strong> Every number in the write-up above came from the sandbox JSON or your question. Check whether the story still fits the numbers.
                      </p>
                    )}
                    {!turn.live && turn.markdownSource === 'run' && (
                      <p className="code-grounding-note is-warn">
                        <strong>Our check:</strong>{' '}
                        {turn.ungrounded?.length
                          ? `The model wrote ${turn.ungrounded.length === 1 ? 'a number' : 'numbers'} not in the sandbox JSON or your question (${turn.ungrounded.join(', ')}), so our server replaced its draft with a table built only from that JSON.`
                          : 'Our server built this table directly from the sandbox JSON.'}
                      </p>
                    )}
                  </section>
                )}

                {turn.error && turn.errorKind !== 'sandbox' && (
                  <p className="decision-error" role="alert">{turn.error}</p>
                )}

                {turn.stopped && (
                  <p className="code-stopped-note">Stopped before this run finished.</p>
                )}

                <CodeFlowDiagram
                  dataset={dataset}
                  turn={turn}
                  onSelectStage={(stageId) => jumpToStage(stageId, index)}
                  onAdjustQuery={!turn.live && !atLimit ? () => focusFollowUp() : undefined}
                />

                {receipt && (
                  <footer className="code-turn-foot">
                    <Receipt {...receipt} />
                    {hasRequests && (
                      <ExactRequest
                        note="Two requests, both sent by our server. The first asks for code and carries a sample of the table. The second asks for the write-up and carries only your question and the sandbox JSON. Keys and headers are added by our server and are never shown."
                      >
                        <RequestMessageList
                          title="The code request"
                          subtitle="Instructions, earlier questions, column names, category values, and 4 sample rows"
                          messages={turn.requests?.code}
                        />
                        <RequestMessageList
                          title="The write-up request"
                          subtitle="Only the question and the sandbox JSON"
                          messages={turn.requests?.narrative}
                        />
                      </ExactRequest>
                    )}
                  </footer>
                )}
              </article>
            );
          })}

          {session.turns.length > 0 && askSection}

          {error && (
            <p ref={errorRef} className="decision-error" role="alert">{error}</p>
          )}
        </div>
      )}
      <NextLab labId="analyze" onOpenLab={onOpenLab} onHome={onHome} />
      <FollowTail {...pageFollow.tail} />
      </FollowProvider>
    </div>
  );
});

export default CodeWorkbench;
