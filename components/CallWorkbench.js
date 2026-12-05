import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useFollow, useStreamFollow } from './useStreamFollow';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import RunButton from './lab/RunButton';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';
import { createStartGuard } from '../lib/startGuard';
import { RUN_LABELS, queryForMode } from '../lib/coachCopy';
import { rateLimitMessage } from '../lib/rateLimit';
import {
  CALL_APIS,
  CALL_EXAMPLES,
  CALL_VALUE_MAX,
  JSON_NOTE,
  LIVE_WEATHER_NOTE,
  MADE_UP_NOTE,
  WAITING_LINE,
  addResponse,
  blankWidth,
  callChanges,
  compareResponses,
  dataRows,
  exactRequestLine,
  exactRequestNote,
  failureText,
  formatMs,
  getCallExample,
  matchedNote,
  noResponse,
  prettyRaw,
  rawLabels,
  readResponse,
  requestParts,
  responseKind,
  responseNote,
  runFailed,
  runReceipt,
  staleNote,
  startRun,
  statusLine,
  takeaways,
} from '../lib/callLab';

const EXAMPLE_CARDS = CALL_EXAMPLES.map(({ id, title, blurb }) => ({ id, title, blurb }));

const TWICE_LABELS = { idle: 'Send it twice', busy: RUN_LABELS.call.busy, again: 'Send it twice again' };

// The response, exactly as it arrived, behind one toggle. The word JSON is
// explained where the learner first meets the thing itself.
function RawData({ response }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef(null);
  const { reveal } = useFollow();
  const labels = rawLabels(response);

  useEffect(() => {
    if (open) reveal(rootRef.current, 'nearest');
  }, [open, reveal]);

  return (
    <div ref={rootRef} className="call-raw">
      <button
        type="button"
        className="request-echo-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? labels.hide : labels.show}
      </button>
      {open && (
        <div id={panelId} className="call-raw-panel">
          <pre className="call-code">{prettyRaw(response)}</pre>
          <p className="call-raw-note">{JSON_NOTE}</p>
        </div>
      )}
    </div>
  );
}

// One response: the status as a sentence with its code, the data as a
// labeled table, and the raw form one tap away.
function ResponsePane({ api, value, response, title, waiting, sending, paired = false }) {
  const status = response ? statusLine(response) : null;
  const kind = status?.kind ?? null;
  const rows = kind === 'found' ? dataRows(api, response.body.data) : [];
  const matched = response ? matchedNote(api, value, response) : null;
  // Sent twice, the line under the pair says what the two have in common.
  const note = response && !paired ? responseNote(api, response) : null;

  return (
    <section className={`call-pane call-response${kind ? ` is-${kind}` : ''}`} aria-label={title}>
      <header className="call-pane-head">
        <h3>{title}</h3>
        {status ? (
          <p className="call-status" role="status">
            <span className="call-status-words">{status.words}</span>
            <span className="call-status-code"> · {status.code} · {formatMs(response.ms)}</span>
          </p>
        ) : (
          <span className="call-pane-kind">The response</span>
        )}
      </header>

      {!response && (
        <p className="call-waiting">{sending ? 'Waiting for the response…' : waiting}</p>
      )}

      {kind === 'found' && (
        <>
          <dl className="call-table">
            {rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          {matched && <p className="call-aside">{matched}</p>}
          {api === 'weather' && <p className="call-aside">{LIVE_WEATHER_NOTE}</p>}
          {api === 'order' && <p className="call-aside">{MADE_UP_NOTE}</p>}
        </>
      )}

      {(kind === 'not-found' || kind === 'rejected' || kind === 'limited') && (
        <div className="call-said">
          <p className="call-said-label">The API said</p>
          <p className="call-said-text">
            {response.body?.error?.message || rateLimitMessage({ retryAfter: response.retryAfter })}
          </p>
        </div>
      )}

      {kind === 'failed' && (
        <p className="decision-error call-failed" role="alert">{failureText(response)}</p>
      )}

      {response?.body && <RawData response={response} />}
      {note && <p className="call-pane-note">{note}</p>}
    </section>
  );
}

// One real request, timed from send to the last byte. `no-store` keeps the
// browser from answering a repeat out of its own cache. Returns null when the
// request was called off.
async function sendOnce(url, signal) {
  const startedAt = performance.now();
  try {
    const reply = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    const raw = await reply.text();
    return readResponse({
      status: reply.status,
      raw,
      ms: performance.now() - startedAt,
      retryAfter: reply.headers?.get?.('retry-after'),
    });
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') return null;
    return noResponse(performance.now() - startedAt);
  }
}

const CallWorkbench = forwardRef(function CallWorkbench({ hidden = false, onDirtyChange, onOpenLab, onHome }, ref) {
  const [exampleId, setExampleId] = useState(null);
  const [value, setValue] = useState('');
  const [run, setRun] = useState(null);
  const abortRef = useRef(null);
  const runIdRef = useRef(0);

  useEffect(() => () => {
    abortRef.current?.abort();
    runIdRef.current += 1;
  }, []);

  const example = exampleId ? getCallExample(exampleId) : null;
  const api = example?.api ?? 'weather';
  const exampleIndex = example ? CALL_EXAMPLES.findIndex((item) => item.id === example.id) : null;
  const loading = run?.status === 'running';
  const blank = CALL_APIS[api];
  const twice = example?.times === 2;

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current += 1;
    setExampleId(null);
    setValue('');
    setRun(null);
  }, []);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  useEffect(() => {
    onDirtyChange?.(exampleId != null);
  }, [exampleId, onDirtyChange]);

  const pick = (id) => {
    const next = getCallExample(id);
    if (!next || loading) return;
    setExampleId(next.id);
    setValue(next.value);
    setRun(null);
  };

  // `next` carries what a chip wants in the blank. The blank only changes
  // if the request really starts: a press the guard turns away leaves the
  // blank and the response on screen saying the same thing.
  const [allowStart] = useState(() => createStartGuard());
  const send = async (next = null) => {
    if (!example || loading) return;
    if (!allowStart()) return;
    const sending = next?.value ?? value;
    if (next) setValue(sending);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const current = () => runId === runIdRef.current;

    const started = startRun({
      api: example.api,
      value: sending,
      times: example.times,
      // Only an unedited blank is still the example's own.
      exampleId: sending === example.value ? example.id : null,
    });
    setRun(started);

    // The real thing: the browser asks our API, once or twice, and the lab
    // shows whatever comes back. Nothing here checks the blank first; saying
    // no is the API's job.
    for (let index = 0; index < started.times; index += 1) {
      const response = await sendOnce(started.url, controller.signal);
      if (!response || !current()) return;
      setRun((existing) => addResponse(existing, response));
    }
  };

  const applyChange = (change) => {
    if (loading) return;
    if (change.lab) {
      onOpenLab(change.lab);
      return;
    }
    send({ value: change.value });
  };

  // Send (or a chip) brings the request and the place its response lands
  // under the header once (lib/scrollFollow.js). While a request is out, the
  // newest content is the request itself, so a first response landing ahead
  // of a second one moves nothing; once the run is over it is the response,
  // and anything left below the fold gets the "New below" pill.
  const rootRef = useRef(null);
  const follow = useStreamFollow(rootRef, { live: loading });

  const finished = run?.status === 'done';
  // The blank was changed after the last send: the response on screen is
  // for the old value, and says so.
  const stale = staleNote(run, value);
  const staleId = useId();
  const failed = runFailed(run);
  const compared = compareResponses(run);
  const learned = takeaways(run);
  const receipt = runReceipt(run);
  const parts = requestParts(api, value);
  const panes = twice ? ['First response', 'Second response'] : ['Comes back'];

  return (
    <div
      ref={rootRef}
      className="decision-workbench call-workbench"
      id="mode-panel-call"
      role="tabpanel"
      aria-labelledby="mode-tab-call"
      hidden={hidden}
      aria-busy={loading}
    >
      <FollowProvider value={follow.api}>
      {!example ? (
        <>
          <LabIntro labId="call" />
          <ExampleCards examples={EXAMPLE_CARDS} onPick={pick} />
        </>
      ) : (
        // For the "New below" pill: a finished run ends at its last chip,
        // not at the next-lab card under it.
        <div className="decision-expand" key={example.id} data-follow-end={run && !loading ? '' : undefined}>
          <LabIntro labId="call" compact />
          <LabCrumb onBack={reset} index={exampleIndex} total={CALL_EXAMPLES.length} />
          <ExampleHead title={example.title} blurb={example.blurb} />

          <div className={`call-panes${twice ? ' is-twice' : ''}`} data-follow-anchor="">
            <div className="call-send" data-follow-edge={loading ? '' : undefined}>
              <section className="call-pane call-request" aria-label="You send">
                <header className="call-pane-head">
                  <h3>You send</h3>
                  <span className="call-pane-kind">The request</span>
                </header>
                <p className="call-line">
                  <span className="call-method">GET</span>
                  <span className="call-address">
                    <span className="call-part is-where">{parts[0].code}</span>
                    <span className="call-part is-what">{parts[1].code}</span>
                    ?{blank.param}=
                  </span>
                  <input
                    className="call-blank request-blank"
                    type="text"
                    value={value}
                    maxLength={CALL_VALUE_MAX}
                    // Read-only, not disabled, while the request is out: a
                    // disabled field would drop the keyboard's focus.
                    readOnly={loading}
                    aria-label={`${blank.blankLabel}: the blank in this request`}
                    aria-describedby={stale ? staleId : undefined}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="send"
                    style={{ width: `calc(${blankWidth(value)}ch + 14px)` }}
                    onChange={(event) => setValue(event.target.value)}
                    onKeyDown={(event) => {
                      // Enter that picks a word from an input method's list
                      // is still typing, not sending.
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                        event.preventDefault();
                        send();
                      }
                    }}
                  />
                </p>
                <dl className="call-parts">
                  {parts.map((part) => (
                    <div key={part.id} className={`is-${part.id}`}>
                      <dt>{part.label}</dt>
                      <dd>
                        <code className={part.id === 'blank' ? 'request-blank' : undefined}>{part.code}</code>
                        {part.text && <span>{part.text}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="call-pane-note">
                  An address, plus the one blank this API accepts. Type over the highlighted blank to change it. There is no message box for a question, only this one blank.
                </p>
              </section>

              <div className="lab-actions decision-run call-actions">
                <RunButton
                  labels={twice ? TWICE_LABELS : RUN_LABELS.call}
                  state={loading ? 'busy' : run && !stale ? 'again' : 'idle'}
                  onClick={() => send()}
                  disabled={loading}
                />
                {receipt && <Receipt {...receipt} />}
              </div>

              {finished && (
                <ExactRequest note={exactRequestNote(run)}>
                  {/* Only ever drawn after a run in this browser, so the
                      page's own address is there to read. */}
                  <pre className="request-echo-message is-new">{exactRequestLine(run, window.location.origin)}</pre>
                </ExactRequest>
              )}
            </div>

            <div className={`call-back${stale ? ' is-stale' : ''}`} data-follow-edge={loading ? undefined : ''}>
              {stale && <p id={staleId} className="call-stale">{stale}</p>}
              {panes.map((title, index) => (
                <ResponsePane
                  key={title}
                  api={run?.api ?? api}
                  value={run?.value ?? value}
                  title={title}
                  response={run?.responses[index] ?? null}
                  sending={loading}
                  waiting={WAITING_LINE}
                  paired={twice}
                />
              ))}
            </div>
          </div>

          {/* What the run showed. A failed lookup shows none of it: there is
              no answer to draw a lesson from. */}
          {compared && (
            <div className={`tools-verdict call-compare${compared.same ? ' is-same' : ' is-different'}`} role="status">
              <p className="tools-verdict-title">{compared.title}</p>
              <p className="tools-verdict-text">{compared.text}</p>
            </div>
          )}
          {finished && !failed && learned.length > 0 && (
            <ol className="call-learn" aria-label="What just happened">
              {learned.map((item) => (
                <li key={item.id}>
                  <span><strong>{item.lead}</strong> {item.text}</span>
                </li>
              ))}
            </ol>
          )}

          {/* No chips after a failed lookup either: the thing to do is send
              it again, and the button above says so. A chip that opens
              another lab is a real link (components/lab/ChangeSomething.js). */}
          {finished && !failed && (
            <ChangeSomething
              chips={callChanges(example, run).map((change) => ({
                id: change.id,
                label: change.label,
                href: change.lab ? `/?mode=${queryForMode(change.lab)}` : null,
                onClick: () => applyChange(change),
              }))}
              disabled={loading}
              note="Each chip changes the blank and sends the request again. Or type over the blank yourself."
            />
          )}
        </div>
      )}
      <NextLab labId="call" onOpenLab={onOpenLab} onHome={onHome} />
      <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
});

export default CallWorkbench;
