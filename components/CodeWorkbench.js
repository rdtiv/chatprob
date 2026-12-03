import { Fragment, forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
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
import { CODE_COACH } from '../lib/coachCopy';
import { applyCodeEvent, readCodeStream, visibleTypeScript } from '../lib/codeStream';
import { formatElapsed } from '../lib/decisionPlayground';
import { formatUsd, rateFor, turnCost } from '../lib/openaiRates';
import { formatTokenSummary } from '../lib/usage';
import CodeAnswerBox from './CodeAnswerBox';
import CodeFence from './CodeFence';
import CodeFlowDiagram from './CodeFlowDiagram';

function askLabel(turn, loading) {
  if (!loading) return 'Ask';
  if (turn?.livePhase === 'running') return 'Running sandbox…';
  if (turn?.livePhase === 'markdown' || turn?.livePhase === 'result') return 'Writing note…';
  return 'Writing TypeScript…';
}

function formatSandboxMs(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 1) return '<1 ms';
  return `${Math.round(ms)} ms`;
}

function formatTimingLine(timing) {
  if (!timing) return null;
  const parts = [];
  if (Number.isFinite(timing.codeMs)) parts.push(`code ${formatElapsed(timing.codeMs)}`);
  if (Number.isFinite(timing.sandboxMs)) parts.push(`sandbox ${formatSandboxMs(timing.sandboxMs)}`);
  if (Number.isFinite(timing.narrativeMs)) parts.push(`note ${formatElapsed(timing.narrativeMs)}`);
  return parts.length ? parts.join(' · ') : null;
}

function receiptLine(turn) {
  const parts = [];
  if (turn.model) parts.push(turn.model);
  const timing = formatTimingLine(turn.timing);
  if (timing) parts.push(timing);
  const tokens = formatTokenSummary(turn.usage);
  if (tokens) parts.push(tokens);
  const rates = turn.model ? rateFor(turn.model) : null;
  const cost = rates && turn.usage ? turnCost(turn.usage, rates) : null;
  if (cost && cost.total > 0) parts.push(formatUsd(cost.total));
  return parts.join(' · ');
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
    <div className="code-request-group">
      <div className="code-request-head">
        <strong>{title}</strong>
        {subtitle ? <span>{subtitle}</span> : null}
      </div>
      <ol className="code-request-list">
        {messages.map((item, idx) => (
          <li key={idx} className="code-request-item">
            <span className="code-request-role">{item.role}</span>
            <pre className="code-request-body">{item.content}</pre>
          </li>
        ))}
      </ol>
    </div>
  );
}

const CodeWorkbench = forwardRef(function CodeWorkbench({ hidden = false, onDirtyChange }, ref) {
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
  const atLimit = isThreadAtLimit(session.turns);
  const lastTurn = session.turns.length ? session.turns[session.turns.length - 1] : null;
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
      if (!res.ok) throw new Error('Could not load the saved table.');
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
        const el = document.getElementById('code-table-card');
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }
    if (turnIndex === null) return;
    const el = document.getElementById(`code-turn-${turnIndex}-${stageId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [dataset, loadFullTable, tableCache]);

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
      askSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const el = askInputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange?.(len, len);
      }
    });
  }, []);

  const ask = async (overrideMessage = null) => {
    if (!dataset) return;
    const raw = typeof overrideMessage === 'string' ? overrideMessage : draft;
    const message = raw.trim();
    if (!message || loading || atLimit) return;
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
        const data = await response.json().catch(() => ({}));
        const msg = data.error || 'The model did not answer. Try again.';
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
        if (event.type === 'done' || event.type === 'error') sawTerminal = true;
        setSession((current) => {
          if (current.phase !== 'dataset') return current;
          const turns = current.turns.slice();
          const last = turns[turns.length - 1];
          if (!last) return current;
          turns[turns.length - 1] = applyCodeEvent(last, event);
          let status = current.status;
          if (event.type === 'done') status = 'ready';
          if (event.type === 'error') status = 'error';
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

  return (
    <div
      className="decision-workbench code-workbench"
      id="mode-panel-code"
      role="tabpanel"
      aria-labelledby="mode-tab-code"
      hidden={hidden}
      aria-busy={loading}
    >
      <ul className="decision-coach">
        {CODE_COACH.map((line) => <li key={line}>{line}</li>)}
      </ul>

      {session.phase === 'picker' || !dataset ? (
        <section className="decision-picker" aria-label="Pick a table">
          {CODE_DATASETS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="decision-card decision-pick code-pick"
              onClick={() => pick(item.id)}
            >
              <span className="code-pick-head">
                <span className="decision-pick-title">{item.title}</span>
                <span className="code-pick-meta">{item.rowCount} rows</span>
              </span>
              <span className="decision-pick-blurb">{item.blurb}</span>
              <span className="code-pick-coach">{item.coach}</span>
            </button>
          ))}
        </section>
      ) : (
        <div className="decision-expand" key={dataset.id}>
          <div className="workbench-back-row">
            <button
              type="button"
              className="workbench-back-btn"
              onClick={reset}
            >
              ← All tables
            </button>
          </div>
          <section className="decision-card" id="code-table-card" aria-label={dataset.title}>
            <header className="decision-card-head">
              <h2>{dataset.title}</h2>
              <span className="code-meta-pill">{dataset.rowCount} rows · <code>{dataset.constant}</code></span>
            </header>
            <p className="decision-pick-blurb">{dataset.blurb}</p>
            <p className="code-pick-coach">{dataset.coach}</p>
            <p className="decision-note">
              {dataset.tableLine} The sandbox binds it as <code>{dataset.constant}</code> on our server — you do not upload it.
            </p>
            <div className="code-disclosure">
              <button
                type="button"
                className="code-disclosure-trigger"
                aria-expanded={tableOpen}
                onClick={toggleTable}
              >
                <span className="code-disclosure-caret" aria-hidden="true">{tableOpen ? '▾' : '▸'}</span>
                <span>Inspect the saved table (all {dataset.rowCount} rows)</span>
                <span className="code-disclosure-file">{dataset.file}</span>
              </button>
              {tableOpen && (
                <div className="code-disclosure-body">
                  <div className="code-table-toolbar">
                    <p className="code-disclosure-note">
                      {cachedTable?.status === 'loading'
                        ? `Loading all ${dataset.rowCount} rows from ${dataset.file}…`
                        : showingAllRows
                          ? `Showing all ${tableRows.length} rows of ${dataset.file}. Only rows 1–${sampleBoundary} (highlighted) are sent to Model call 1; our server runs the code against all ${tableRows.length}.`
                          : `Model call 1 sees only the column names, category values, and these ${sampleBoundary} sample rows. Our server runs the generated TypeScript against all ${dataset.rowCount}.`}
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
                                    ↑ Rows 1–{sampleBoundary} sent to Model call 1 as a schema sample · ↓ Rows {sampleBoundary + 1}–{tableRows.length} stay on our server — only the sandbox sees them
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
            const receipt = !turn.live ? receiptLine(turn) : '';
            const callCount = turn.requests?.narrative ? 2 : (turn.requests?.code ? 1 : 0);
            const step1Time = turn.timing?.codeMs ?? turn.codeMs;
            const step2Time = turn.timing?.sandboxMs ?? turn.sandboxMs;
            const rowsUsed = turn.rowCount ?? dataset.rowCount;
            return (
              <article className="code-turn" key={`${turn.user}-${index}`}>
                <div className="code-ask-head">
                  <h3 className="code-ask-label">You asked</h3>
                  {!turn.live && !loading && !atLimit && (
                    <button
                      type="button"
                      className="code-reask-btn"
                      onClick={() => focusFollowUp(turn.user)}
                    >
                      Edit &amp; re-ask
                    </button>
                  )}
                </div>
                <p className="code-question">{turn.user}</p>

                {(code || (turn.live && turn.livePhase === 'code')) && (
                  <section
                    id={`code-turn-${index}-step-1`}
                    className="code-step"
                    aria-label="Step 1: TypeScript written by the model"
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge">Step 1</span>
                      <h3 className="code-ask-label">Model call 1 wrote TypeScript</h3>
                      {Number.isFinite(step1Time) && !turn.live && (
                        <span className="code-step-meta">{formatElapsed(step1Time)}</span>
                      )}
                    </div>
                    <p className="code-step-caption">
                      Prompted with the column names, category values, and 4 sample rows of <code>{dataset.constant}</code>.
                    </p>
                    {code ? (
                      <CodeFence
                        source={code}
                        writing={Boolean(turn.live && turn.livePhase === 'code')}
                        status={turn.live ? askLabel(turn, true) : ''}
                      />
                    ) : (
                      <p className="code-running">Waiting for the first token from Model call 1…</p>
                    )}
                  </section>
                )}

                {turn.live && turn.livePhase === 'running' && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    className="code-step"
                    aria-label="Step 2: Running in the server sandbox"
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge">Step 2</span>
                      <h3 className="code-ask-label">Our server is running the sandbox</h3>
                    </div>
                    <p className="code-running">
                      Running <code>analyze()</code> against all {rowsUsed} saved rows in a fresh Node sandbox (no network, no disk, 1s limit).
                    </p>
                  </section>
                )}

                {hasSandboxOutput && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    className="decision-card code-sandbox-card"
                    aria-label="Step 2: Sandbox JSON output"
                  >
                    <header className="decision-card-head">
                      <div className="code-step-head">
                        <span className="code-step-badge">Step 2</span>
                        <h2>Our server ran it and got JSON</h2>
                      </div>
                      <span className="code-meta-pill">
                        {rowsUsed} rows
                        {formatSandboxMs(step2Time) ? ` · ${formatSandboxMs(step2Time)}` : ''}
                        {' · no network or disk'}
                      </span>
                    </header>
                    <pre className="code-json"><code>{jsonText}</code></pre>
                    <p className="code-step-caption">
                      Only this JSON is sent to Model call 2. The second call never sees the CSV rows or the TypeScript.
                    </p>
                  </section>
                )}

                {turn.error && turn.errorKind === 'sandbox' && (
                  <section
                    id={`code-turn-${index}-step-2`}
                    className="code-teaching"
                    aria-label="Step 2: What the sandbox stopped"
                  >
                    <div className="code-step-head">
                      <span className="code-step-badge is-warn">Step 2</span>
                      <h2>The sandbox stopped the code</h2>
                    </div>
                    <p>{turn.error}</p>
                    <p className="code-step-caption">
                      The server runs <code>analyze()</code> inside a fresh Node VM with no network, no files, no code-from-strings, and a 1-second timeout.
                    </p>
                  </section>
                )}

                {turn.markdown && (turn.live || turn.markdownSource) && (
                  <section
                    id={`code-turn-${index}-step-3`}
                    className="decision-card code-narrative-card"
                    aria-label="Step 3: Commentary written from the sandbox JSON"
                  >
                    <header className="decision-card-head">
                      <div className="code-step-head">
                        <span className="code-step-badge">Step 3</span>
                        <h2>Model call 2 wrote the commentary</h2>
                      </div>
                      {!turn.live && turn.markdownSource === 'model' && (
                        <span className="code-grounding-pill is-verified">Numbers checked against JSON</span>
                      )}
                      {!turn.live && turn.markdownSource === 'run' && (
                        <span className="code-grounding-pill is-replaced">Draft replaced by server</span>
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
                        <strong>Our check:</strong> Every number in the answer above came from the sandbox JSON or your question. Check whether the story still fits the counts.
                      </p>
                    )}
                    {!turn.live && turn.markdownSource === 'run' && (
                      <p className="code-grounding-note is-warn">
                        <strong>Our check:</strong>{' '}
                        {turn.ungrounded?.length
                          ? `Model call 2 wrote ${turn.ungrounded.length === 1 ? 'a number' : 'numbers'} not in the sandbox JSON or your question (${turn.ungrounded.join(', ')}), so our server replaced its draft with a table built only from that JSON.`
                          : 'Our server built this table directly from the sandbox JSON.'}
                      </p>
                    )}
                  </section>
                )}

                {turn.error && turn.errorKind !== 'sandbox' && (
                  <p className="decision-error" role="alert">{turn.error}</p>
                )}

                {turn.stopped && (
                  <p className="code-stopped-note">Stopped before this turn finished.</p>
                )}

                <CodeFlowDiagram
                  dataset={dataset}
                  turn={turn}
                  onSelectStage={(stageId) => jumpToStage(stageId, index)}
                  onAdjustQuery={!turn.live && !atLimit ? () => focusFollowUp() : undefined}
                />

                {!turn.live && (receipt || callCount > 0) && (
                  <footer className="code-turn-foot">
                    {receipt && <p className="code-receipt">{receipt}</p>}
                    {callCount > 0 && (
                      <details className="code-disclosure">
                        <summary>
                          View what was sent ({callCount === 2 ? '2 model calls' : '1 model call'})
                        </summary>
                        <div className="code-disclosure-body">
                          <RequestMessageList
                            title="Call 1 · Write TypeScript"
                            subtitle="Sees instructions, prior turns, column names, category values, and 4 sample rows"
                            messages={turn.requests?.code}
                          />
                          <RequestMessageList
                            title="Call 2 · Write the note"
                            subtitle="Sees only the question and the sandbox JSON"
                            messages={turn.requests?.narrative}
                          />
                        </div>
                      </details>
                    )}
                  </footer>
                )}
              </article>
            );
          })}

          {atLimit ? (
            <p className="decision-note" role="status">
              This thread reached the {MAX_TURNS}-turn limit. Use Reset to pick a table and start a fresh thread.
            </p>
          ) : (
            <section
              ref={askSectionRef}
              className={hasSettledTurn ? 'decision-card code-step4-card' : 'code-ask-wrap'}
              aria-label={hasSettledTurn ? 'Step 4: Adjust the question and re-run' : 'Ask a question'}
            >
              {hasSettledTurn && (
                <div className="code-step4-head">
                  <div className="code-step-head">
                    <span className="code-step-badge is-next">Step 4</span>
                    <h2>Your turn — adjust the question</h2>
                  </div>
                  <p className="code-step-caption">
                    Change the query or try a prompt below to prove nothing is pre-cooked: Model call 1 writes fresh TypeScript, our server runs it on all {dataset.rowCount} rows, and Model call 2 writes new commentary.
                  </p>
                </div>
              )}

              {hasSettledTurn && remainingFollowUps.length > 0 && (
                <div className="code-followups" role="group" aria-label="Try changing the question">
                  {remainingFollowUps.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="code-followup-chip"
                      disabled={loading}
                      onClick={() => ask(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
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
                    placeholder={hasSettledTurn ? 'Ask for a different filter, metric, or comparison…' : undefined}
                    maxLength={2000}
                    disabled={loading}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                        event.preventDefault();
                        ask();
                      }
                    }}
                  />
                </label>
                <div className="code-ask-actions">
                  <button
                    type="submit"
                    className="decision-run-button glass-chip"
                    disabled={loading || !draft.trim()}
                  >
                    {askLabel(lastTurn, loading)}
                  </button>
                  {loading && (
                    <button
                      type="button"
                      className="code-stop-button glass-chip"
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
          )}

          {error && (
            <p className="decision-error" role="alert">{error}</p>
          )}
        </div>
      )}
    </div>
  );
});

export default CodeWorkbench;
