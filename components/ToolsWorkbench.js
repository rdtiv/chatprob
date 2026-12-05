import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import { SamplingProvider } from './SamplingContext';
import Message from './Message';
import { ToolCallCard, ToolResultCard } from './ToolCards';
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
import { readCodeStream } from '../lib/codeStream';
import { RUN_LABELS } from '../lib/coachCopy';
import { readApiError } from '../lib/rateLimit';
import {
  NO_TOOL_LINE,
  SKIPPED_LINE,
  STOPPED_LINE,
  TOOLS_EXAMPLES,
  TOOLS_QUESTION_MAX,
  TOOL_FACTS,
  TOOL_OFF_LINE,
  TOOL_ON_LINE,
  applyToolsEvent,
  closeRun,
  failRun,
  getToolsExample,
  STANDING_INSTRUCTION_LINE,
  toldCaption,
  lookupBadge,
  lookupCaption,
  requestLineParts,
  sameRequestLine,
  firstRequestIndex,
  lookupDurationMs,
  lookupNotes,
  lookupStatus,
  answeringCaption,
  shownExample,
  REQUEST_1_LABEL,
  REQUEST_2_LABEL,
  modelAsked,
  replyMessage,
  runReceipt,
  runVerdict,
  samplesLine,
  stageStates,
  startRun,
  stopRun,
  toolsChanges,
} from '../lib/toolsLab';

const EXAMPLE_CARDS = TOOLS_EXAMPLES.map(({ id, title, blurb }) => ({ id, title, blurb }));

const STAGE_TITLES = {
  told: 'What the model was told',
  asks: 'The model asks',
  runs: 'Our server runs it',
  answers: 'The model answers',
};

function Stage({ number, id, state, children, card = false }) {
  const title = STAGE_TITLES[id];
  return (
    <section
      className={`tools-stage${card ? ' decision-card' : ''}${state === 'skipped' ? ' is-skipped' : ''}`}
      data-follow-stage=""
      data-stage={id}
      data-state={state}
      aria-label={`Stage ${number}: ${title}`}
    >
      <div className="code-step-head">
        <span className="code-step-badge">Stage {number}</span>
        <h3>{title}</h3>
        {state === 'skipped' && <span className="tools-stage-flag">Skipped</span>}
      </div>
      {children}
    </section>
  );
}

// The tool, as the model is told about it: its name, the description it
// reads, and the one thing it has to supply.
function ToolFacts() {
  return (
    <dl className="tools-facts">
      <div>
        <dt>Name</dt>
        <dd><code>{TOOL_FACTS.name}</code></dd>
      </div>
      <div>
        <dt>What it says it does</dt>
        <dd>{TOOL_FACTS.description}</dd>
      </div>
      <div>
        <dt>What the model must supply</dt>
        <dd>
          {TOOL_FACTS.needs.map((name, index) => (
            <span key={name}>{index > 0 && ', '}<code>{name}</code></span>
          ))}
          , as text
        </dd>
      </div>
    </dl>
  );
}

const ToolsWorkbench = forwardRef(function ToolsWorkbench({ hidden = false, onDirtyChange, onOpenLab, onHome }, ref) {
  const [exampleId, setExampleId] = useState(null);
  const [question, setQuestion] = useState('');
  const [tool, setTool] = useState(false);
  const [run, setRun] = useState(null);
  const [activeReply, setActiveReply] = useState(0);
  const abortRef = useRef(null);
  const runIdRef = useRef(0);

  // The word-odds card on a reply has what-if sliders. Here they belong to
  // this lab alone: every request goes out with the route's own defaults, and
  // moving a slider must not change the settings in Generate.
  const [whatIf, setWhatIf] = useState({ temperature: 1, topP: 1 });
  const samplingValue = useMemo(() => ({
    ...whatIf,
    boring: false,
    setTemperature: (temperature) => setWhatIf((value) => ({ ...value, temperature })),
    setTopP: (topP) => setWhatIf((value) => ({ ...value, topP })),
  }), [whatIf]);

  useEffect(() => () => {
    abortRef.current?.abort();
    runIdRef.current += 1;
  }, []);

  const example = exampleId ? getToolsExample(exampleId) : null;
  // The heading follows what is on screen: after "Give it the tool" on the
  // first example the reader is looking at the second one.
  const shown = shownExample(example, tool);
  const exampleIndex = shown ? TOOLS_EXAMPLES.findIndex((item) => item.id === shown.id) : null;
  const loading = run?.status === 'running';

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current += 1;
    setExampleId(null);
    setQuestion('');
    setTool(false);
    setRun(null);
    setActiveReply(0);
  }, []);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  useEffect(() => {
    onDirtyChange?.(exampleId != null);
  }, [exampleId, onDirtyChange]);

  const pick = (id) => {
    const next = getToolsExample(id);
    if (!next || loading) return;
    setExampleId(next.id);
    setQuestion(next.question);
    setTool(next.tool);
    setRun(null);
    setActiveReply(0);
  };

  // `next` carries what a chip has just changed: the state update has not
  // landed yet, so the chip hands the new question and tool setting over.
  const [allowStart] = useState(() => createStartGuard());
  const ask = async (next = null) => {
    const sending = (next?.question ?? question).trim();
    const withTool = next?.tool ?? tool;
    if (!example || !sending || loading) return;
    if (!allowStart()) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const current = () => runId === runIdRef.current;
    const update = (change) => {
      if (current()) setRun((value) => change(value));
    };

    setActiveReply(0);
    setRun(startRun({
      question: sending,
      tool: withTool,
      // Only an unedited question is still the example's own.
      exampleId: (() => {
        const own = shownExample(example, withTool);
        return sending === own.question && withTool === own.tool ? own.id : null;
      })(),
    }));

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: sending }],
          tools: withTool,
          stages: true,
        }),
        signal: controller.signal,
      });
      if (!current()) return;
      if (!response.ok || !response.body) {
        const message = await readApiError(response, 'The request failed. Try again.');
        if (!current()) return;
        update((value) => failRun(value, message));
        return;
      }
      await readCodeStream(response.body, (event) => {
        update((value) => applyToolsEvent(value, event));
      }, controller.signal);
      // A stream that closed without saying it was done did not finish.
      update((value) => closeRun(value));
    } catch (error) {
      if (!current() || error?.name === 'AbortError') return;
      update((value) => failRun(value, 'The request did not complete. Try again.'));
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current += 1;
    setRun((value) => stopRun(value));
  };

  const applyChange = (change) => {
    if (loading) return;
    setQuestion(change.question);
    setTool(change.tool);
    ask({ question: change.question, tool: change.tool });
  };

  // Ask (or a chip) brings the button and the first stage under the header
  // once; each later stage is one hop to its heading (lib/scrollFollow.js).
  const rootRef = useRef(null);
  const follow = useStreamFollow(rootRef, { live: loading });

  const stages = stageStates(run);
  const asked = modelAsked(run);
  const finished = run?.status === 'done';
  const message = finished ? replyMessage(run, activeReply) : null;
  const replyText = message?.content ?? '';
  const verdict = finished
    ? runVerdict(run, replyText, run.exampleId ? getToolsExample(run.exampleId) : null)
    : null;
  const receipt = finished ? runReceipt(run) : null;
  const requests = finished && Array.isArray(run.done.requests) ? run.done.requests : [];
  const edited = example && (question.trim() !== (run?.question ?? example.question) || tool !== (run?.tool ?? example.tool));

  return (
    <div
      ref={rootRef}
      className="decision-workbench tools-workbench"
      id="mode-panel-tools"
      role="tabpanel"
      aria-labelledby="mode-tab-tools"
      hidden={hidden}
      aria-busy={loading}
    >
      <FollowProvider value={follow.api}>
      {!example ? (
        <>
          <LabIntro labId="tools" />
          <ExampleCards examples={EXAMPLE_CARDS} onPick={pick} />
        </>
      ) : (
        // For the "New below" pill: a finished run ends at its last chip,
        // not at the next-lab card under it.
        <div className="decision-expand" key={example.id} data-follow-end={run && !loading ? '' : undefined}>
          <LabIntro labId="tools" compact />
          <LabCrumb onBack={reset} index={exampleIndex} total={TOOLS_EXAMPLES.length} />
          <ExampleHead title={shown.title} blurb={shown.blurb} />

          <section className="decision-card tools-ask" aria-label="Your question">
            <header className="decision-card-head">
              <h3>Your question</h3>
              <span className="decision-type">Edit it before you ask</span>
            </header>
            <div className="decision-ticket-fields">
              <label htmlFor="tools-question">
                Question for the model
                <textarea
                  id="tools-question"
                  value={question}
                  maxLength={TOOLS_QUESTION_MAX}
                  rows={2}
                  disabled={loading}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      ask();
                    }
                  }}
                />
              </label>
            </div>
            <p className={`tools-setup${tool ? ' is-on' : ''}`}>
              <span className="tools-setup-dot" aria-hidden="true" />
              {tool ? TOOL_ON_LINE : TOOL_OFF_LINE}
            </p>
          </section>

          <div className="lab-actions decision-run" data-follow-anchor="">
            <RunButton
              labels={RUN_LABELS.tools}
              state={loading ? 'busy' : run ? 'again' : 'idle'}
              onClick={() => ask()}
              disabled={loading || !question.trim()}
            />
            {loading && (
              <button type="button" className="lab-run-button is-stop" onClick={stop}>
                Stop
              </button>
            )}
          </div>

          {run && (
            <div className="tools-run" data-follow-edge="">
              {stages.told !== 'waiting' && (
                <Stage number={1} id="told" state={stages.told} card>
                  <p className="code-step-caption">
                    {toldCaption(stages.told, run.tool)}
                  </p>
                  <p className="tools-quote">{run.question}</p>
                  {run.tool && <ToolFacts />}
                  <p className="code-step-caption">
                    {run.tool
                      ? 'The description is only text. The model cannot run the tool, and it cannot reach the weather API. '
                      : ''}
                    {STANDING_INSTRUCTION_LINE}
                  </p>
                </Stage>
              )}

              {stages.asks === 'active' && (
                <Stage number={2} id="asks" state="active">
                  <p className="code-running">
                    {run.tool ? 'Waiting to see whether the model asks for the tool…' : 'Waiting for the model…'}
                  </p>
                </Stage>
              )}
              {stages.asks === 'done' && (
                <Stage number={2} id="asks" state="done" card>
                  <p className="code-step-caption">
                    The model wrote this request. It is text, and at this point nothing has been run.
                  </p>
                  <div className="tool-round">
                    {run.toolCalls.map((call, index) => (
                      <ToolCallCard
                        key={call.id ?? index}
                        call={call}
                        badge="written by the model, not yet run"
                        samples={index === 0 ? samplesLine(run.samples, run.toolCalls.length) : null}
                      />
                    ))}
                  </div>
                  <p className="code-step-caption">
                    It wrote a tool name and a JSON argument one token at a time, the same way it writes words. The API returns no odds for these tokens, so there is nothing to color here.
                  </p>
                </Stage>
              )}
              {stages.asks === 'skipped' && (
                <Stage number={2} id="asks" state="skipped">
                  <p className="code-step-caption">{run.tool ? SKIPPED_LINE : NO_TOOL_LINE}</p>
                </Stage>
              )}

              {stages.runs === 'active' && (
                <Stage number={3} id="runs" state="active">
                  <p className="code-running">Our server is making the API call the model asked for…</p>
                </Stage>
              )}
              {stages.runs === 'done' && (
                <Stage number={3} id="runs" state="done" card>
                  <p className="code-step-caption">
                    {lookupCaption(run.toolResults)}
                  </p>
                  <div className="tool-round">
                    {run.toolResults.map((result, index) => (
                      <ToolResultCard
                        key={run.toolCalls[index]?.id ?? index}
                        result={{ ...result, durationMs: lookupDurationMs(result) }}
                        badge={lookupBadge(result)}
                        status={lookupStatus(result)}
                        request={result.request ?? null}
                        requestParts={requestLineParts(result.request)}
                        requestNote={index === firstRequestIndex(run.toolResults) ? sameRequestLine(result) : null}
                        note={lookupNotes(run.toolResults)[index]}
                      />
                    ))}
                  </div>
                </Stage>
              )}
              {stages.runs === 'skipped' && (
                <Stage number={3} id="runs" state="skipped">
                  <p className="code-step-caption">No API call was made, so no data came back.</p>
                </Stage>
              )}

              {stages.answers === 'active' && (
                <Stage number={4} id="answers" state="active">
                  <p className="code-running">
                    {answeringCaption(run)}
                  </p>
                </Stage>
              )}
              {stages.answers === 'done' && message && (
                <Stage number={4} id="answers" state="done" card>
                  <p className="code-step-caption">
                    {asked
                      ? 'A second request went to the model: your question, its own request, and what came back. This is what it wrote. Colors show how likely each word was; tap one to see what else it considered.'
                      : 'This is what the model wrote, from the first and only request. Colors show how likely each word was; tap one to see what else it considered.'}
                  </p>
                  <SamplingProvider value={samplingValue}>
                    <Message
                      message={message}
                      messageIndex={0}
                      onSelect={(_, index) => setActiveReply(index)}
                      bare
                    />
                  </SamplingProvider>
                </Stage>
              )}

              {/* What happened, the receipt and the request: all of it lands
                  under the last stage, so nothing above moves. */}
              {verdict && (
                <div className={`tools-verdict is-${verdict.kind}`} role="status">
                  <p className="tools-verdict-title">{verdict.title}</p>
                  <p className="tools-verdict-text">{verdict.text}</p>
                </div>
              )}
              {run.status === 'error' && (
                <p className="decision-error" role="alert">{run.error}</p>
              )}
              {run.status === 'stopped' && (
                <p className="code-stopped-note" role="status">
                  {STOPPED_LINE}
                  {stages.runs === 'done' || stages.runs === 'halted'
                    ? ' The model’s request had already been written; no reply came back for it.'
                    : ' No reply came back.'}
                </p>
              )}
              {receipt && <Receipt {...receipt} />}
              {requests.length > 0 && (
                <ExactRequest
                  note={requests.length > 1
                    ? 'These are the two requests our server sent to the model. The second repeats the first and adds the model’s own request and what came back for it. Keys and headers are added by our server and are never shown.'
                    : 'This is the whole request our server sent to the model. Keys and headers are added by our server and are never shown.'}
                >
                  {requests.map((body, index) => (
                    <div className="lab-exact-block" key={index}>
                      {requests.length > 1 && (
                        <p className="lab-exact-role">
                          {index === 0 ? REQUEST_1_LABEL : REQUEST_2_LABEL}
                        </p>
                      )}
                      <pre className="request-echo-message is-new">{JSON.stringify(body, null, 2)}</pre>
                    </div>
                  ))}
                </ExactRequest>
              )}
            </div>
          )}

          {/* A failed run has nothing to change one thing about: "Ask again"
              is the way on. Chips re-ask, so they need a question too. */}
          {run && !loading && run.status !== 'error' && (
            <ChangeSomething
              chips={toolsChanges({ question: run.question, tool: run.tool }).map((change) => ({
                id: change.id,
                label: change.label,
                onClick: () => applyChange(change),
              }))}
              disabled={loading || !question.trim()}
              note={edited
                ? 'Each chip changes one thing about the last question you asked, and asks again.'
                : 'Each chip changes one thing and asks again. Or edit the question above.'}
            />
          )}
        </div>
      )}
      <NextLab labId="tools" onOpenLab={onOpenLab} onHome={onHome} />
      <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
});

export default ToolsWorkbench;
