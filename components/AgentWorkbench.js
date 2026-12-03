import { useCallback, useEffect, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import { AGENT_SCENARIOS, AGENT_STEP_OPTIONS, agentChangeChips, getAgentScenario } from '../lib/agentScenarios';
import { AGENT_TOOL_DOCS } from '../lib/agentTools';
import {
  applyAgentEvent,
  beginAgentRun,
  failAgentRun,
  initialAgentSession,
  isAgentSessionDirty,
  resetAgentToPicker,
  selectAgentScenario,
  setAgentMaxSteps,
  setAgentTask,
  stopAgentRun,
} from '../lib/agentSession';
import { readAgentStream } from '../lib/agentStream';
import { plainRunError } from '../lib/toolsLab';
import {
  describeStepBarLabel,
  describeStepHeadline,
  describeStepSubline,
  describeToolAction,
  formatArgsPairs,
  formatToolResultView,
  parseAnswerMarkdown,
  parseInlineMarkdown,
} from '../lib/agentFormat';
import { RUN_LABELS } from '../lib/coachCopy';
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
import { formatTokenSummary } from '../lib/usage';
import { formatUsd, rateFor, turnCost } from '../lib/openaiRates';

function formatJsonPretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value ?? '');
  }
}

function InlineMarkdown({ text }) {
  const lines = String(text ?? '').split('\n');
  return lines.map((line, lineIdx) => (
    <span key={lineIdx}>
      {parseInlineMarkdown(line).map((tok, tokIdx) => {
        if (tok.type === 'strong') return <strong key={tokIdx}>{tok.value}</strong>;
        if (tok.type === 'em') return <em key={tokIdx}>{tok.value}</em>;
        if (tok.type === 'code') return <code key={tokIdx} className="agent-md-code">{tok.value}</code>;
        if (tok.type === 'link') {
          return (
            <a
              key={tokIdx}
              href={tok.href}
              target="_blank"
              rel="noopener noreferrer"
              className="agent-md-link"
            >
              {tok.label}
            </a>
          );
        }
        return <span key={tokIdx}>{tok.value}</span>;
      })}
      {lineIdx < lines.length - 1 && <br />}
    </span>
  ));
}

const EXAMPLE_CARDS = AGENT_SCENARIOS.map(({ id, title, blurb }) => ({ id, title, blurb }));

const CALLOUT_HEADING_RE = /^(conclusion|summary|recommendation|bottom line|verdict|takeaway|decision)\b/i;

function renderMarkdownBlock(block, key) {
  if (block.type === 'heading') {
    const Tag = block.level <= 2 ? 'h3' : 'h4';
    return (
      <Tag key={key} className={`agent-md-heading agent-md-h${Math.min(block.level, 4)}`}>
        <InlineMarkdown text={block.text} />
      </Tag>
    );
  }
  if (block.type === 'ol') {
    return (
      <ol
        key={key}
        start={block.start !== 1 ? block.start : undefined}
        className="agent-md-list agent-md-ol"
        style={block.start !== 1 ? { counterReset: `agent-ol ${block.start - 1}` } : undefined}
      >
        {block.items.map((item, itemIdx) => (
          <li key={itemIdx} className="agent-md-ol-item">
            <div className="agent-md-ol-content">
              <InlineMarkdown text={item} />
            </div>
          </li>
        ))}
      </ol>
    );
  }
  if (block.type === 'ul') {
    return (
      <ul key={key} className="agent-md-list agent-md-ul">
        {block.items.map((item, itemIdx) => (
          <li key={itemIdx}>
            <InlineMarkdown text={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (block.type === 'blockquote') {
    return (
      <blockquote key={key} className="agent-md-quote">
        <InlineMarkdown text={block.text} />
      </blockquote>
    );
  }
  if (block.type === 'code') {
    return (
      <pre key={key} className="agent-md-pre">
        <code>{block.text}</code>
      </pre>
    );
  }
  if (block.type === 'table') {
    return (
      <div key={key} className="agent-md-table-wrap">
        <table className="agent-md-table">
          <thead>
            <tr>
              {block.header.map((cell, ci) => (
                <th key={ci}>
                  <InlineMarkdown text={cell} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, ri) => (
              <tr key={ri}>
                {block.header.map((_, ci) => (
                  <td key={ci}>
                    <InlineMarkdown text={row[ci] ?? ''} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'hr') {
    return <hr key={key} className="agent-md-hr" />;
  }
  return (
    <p key={key} className="agent-answer-paragraph">
      <InlineMarkdown text={block.text} />
    </p>
  );
}

function AgentMarkdown({ text }) {
  const blocks = parseAnswerMarkdown(text);
  if (blocks.length === 0) return null;

  const nodes = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    if (block.type === 'heading' && CALLOUT_HEADING_RE.test(block.text.trim())) {
      const group = [block];
      i += 1;
      while (i < blocks.length && blocks[i].type !== 'heading' && blocks[i].type !== 'hr') {
        group.push(blocks[i]);
        i += 1;
      }
      nodes.push(
        <div key={`callout-${i}`} className="agent-md-callout">
          {group.map((gBlock, gIdx) => renderMarkdownBlock(gBlock, `c-${gIdx}`))}
        </div>,
      );
      continue;
    }
    nodes.push(renderMarkdownBlock(block, `b-${i}`));
    i += 1;
  }

  return nodes;
}

function ToolsDrawer({ open, onToggle }) {
  return (
    <div className={`agent-tools-drawer ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="agent-tools-toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="agent-tools-toggle-label">
          The tools on our server ({AGENT_TOOL_DOCS.length})
        </span>
        <span className="agent-tools-toggle-meta">
          They read and calculate. None can change anything.
        </span>
        <span className="agent-tools-chevron" aria-hidden="true">
          {open ? 'Hide' : 'Show'}
        </span>
      </button>

      {open && (
        <div className="agent-tools-body">
          <p className="agent-tools-intro">
            Our server sends the descriptions of these {AGENT_TOOL_DOCS.length} tools with every step of the loop.
            The model never touches a database or a calculator. It can only ask for a tool by name and read what our server sends back.
          </p>
          <div className="agent-tools-grid">
            {AGENT_TOOL_DOCS.map((tool) => (
              <div key={tool.name} className="agent-tool-doc">
                <div className="agent-tool-doc-head">
                  <code className="agent-tool-doc-name">{tool.name}</code>
                  <span className={`agent-tool-kind agent-tool-kind-${tool.kind}`}>
                    {tool.kind}
                  </span>
                </div>
                <p className="agent-tool-doc-summary">{tool.summary}</p>
                <span className="agent-tool-doc-params">Takes: {tool.params}</span>
              </div>
            ))}
          </div>
          <p className="agent-tools-boundary">
            <strong>No tool here can change anything:</strong> there is no <code>issue_refund</code>, <code>send_email</code>, or <code>update_order</code>. Ask the agent to do one of those and watch where it has to stop.
          </p>
        </div>
      )}
    </div>
  );
}

function FormattedToolCall({ tc }) {
  const [showRaw, setShowRaw] = useState(false);
  const argPairs = formatArgsPairs(tc.parsedArgs, tc.arguments);
  const view = tc.status === 'done' ? formatToolResultView(tc.name, tc.result, tc.ok) : null;

  return (
    <div className="agent-call-card">
      <div className="agent-call-header">
        <div className="agent-call-title-group">
          <span className="agent-call-action">{describeToolAction(tc.name, tc.parsedArgs)}</span>
          <code className="agent-call-tool-pill">{tc.name}</code>
        </div>
        <span
          className={`agent-call-status ${
            tc.status === 'running'
              ? 'is-running'
              : tc.status === 'stopped'
                ? 'is-stopped'
                : tc.ok
                  ? 'is-ok'
                  : 'is-err'
          }`}
        >
          {tc.status === 'running'
            ? 'Running on our server…'
            : tc.status === 'stopped'
              ? 'Stopped'
              : tc.ok
                ? `Our server returned · ${tc.durationMs} ms`
                : `Tool error · ${tc.durationMs} ms`}
        </span>
      </div>

      {argPairs.length > 0 && (
        <div className="agent-call-inputs">
          <span className="agent-micro-label">Model passed</span>
          <div className="agent-arg-chips">
            {argPairs.map((pair) => (
              <span key={pair.key} className="agent-arg-chip">
                <span className="agent-arg-key">{pair.key}</span>
                <span className="agent-arg-val">{pair.value}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {view && (
        <div className="agent-call-result">
          <div className="agent-call-result-head">
            <span className="agent-micro-label">
              Our server returned · added as <code>role: &quot;tool&quot;</code>
            </span>
            <button
              type="button"
              className="agent-raw-toggle"
              aria-expanded={showRaw}
              onClick={() => setShowRaw((v) => !v)}
            >
              {showRaw ? 'Formatted view' : 'Raw JSON'}
            </button>
          </div>

          {showRaw ? (
            <pre className="agent-result-json">{formatJsonPretty(tc.result)}</pre>
          ) : (
            <div className={`agent-result-formatted ${tc.ok ? '' : 'is-error'}`}>
              {view.fields.length > 0 && (
                <dl className="agent-result-grid">
                  {view.fields.map((field) => (
                    <div key={field.label} className="agent-result-kv">
                      <dt>{field.label}</dt>
                      <dd>{field.value}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {view.lists.map((list) => (
                <div key={list.title} className="agent-result-list-block">
                  <div className="agent-result-list-title">{list.title}</div>
                  <ul className="agent-result-list">
                    {list.items.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}

              {view.note && <p className="agent-result-note">{view.note}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// The body of "See the exact request": every message our server sent on the
// last step, then the tool descriptions that went with it.
function AgentRequestBody({ messages, tools }) {
  return (
    <>
      <ol className="lab-exact-list" aria-label="Messages sent on the last step">
        {messages.map((msg, idx) => (
          <li key={idx} className="lab-exact-item">
            <span className="lab-exact-role">{msg.role}</span>
            <pre className="lab-exact-body">
              {msg.tool_calls
                ? JSON.stringify(
                    {
                      ...(msg.content ? { content: msg.content } : {}),
                      tool_calls: msg.tool_calls,
                    },
                    null,
                    2
                  )
                : msg.content}
            </pre>
          </li>
        ))}
      </ol>
      {Array.isArray(tools) && tools.length > 0 && (
        <div className="request-echo-tools">
          <p className="request-echo-tools-label">tools ({tools.length} descriptions from our server)</p>
          <pre className="request-echo-message">{JSON.stringify(tools, null, 2)}</pre>
        </div>
      )}
    </>
  );
}

export default function AgentWorkbench({ resetSignal = 0, onDirtyChange, onOpenLab, onHome }) {
  const [session, setSession] = useState(initialAgentSession);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState({});
  const abortRef = useRef(null);
  const runIdRef = useRef(0);
  const prevResetSignal = useRef(resetSignal);
  const stepRefs = useRef({});

  // Scrolling goes through the shared follow (lib/scrollFollow.js): the row
  // with the run button (and Stop) is anchored under the header when a run
  // starts, so the trail has the whole screen; the trail is followed a
  // little at a time once it outgrows the view (steps are short rows, so a
  // hop per step would hide the one before), and the final answer is one hop
  // to its heading.
  const rootRef = useRef(null);
  const follow = useStreamFollow(rootRef, { live: session.status === 'running' });

  const abortActive = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => () => abortActive(), [abortActive]);

  useEffect(() => {
    onDirtyChange?.(isAgentSessionDirty(session));
  }, [session, onDirtyChange]);

  useEffect(() => {
    if (resetSignal === prevResetSignal.current) return;
    prevResetSignal.current = resetSignal;
    abortActive();
    runIdRef.current += 1;
    setExpandedSteps({});
    setSession((prev) => resetAgentToPicker(prev));
  }, [resetSignal, abortActive]);

  const [allowStart] = useState(() => createStartGuard());
  const executeRun = useCallback(async (taskText, maxStepsValue) => {
    const trimmed = taskText.trim();
    if (!trimmed) return;
    if (!allowStart()) return;

    abortActive();
    const controller = new AbortController();
    abortRef.current = controller;
    const myRunId = runIdRef.current + 1;
    runIdRef.current = myRunId;

    setExpandedSteps({});
    setSession((prev) => beginAgentRun({ ...prev, task: trimmed, maxSteps: maxStepsValue }));

    try {
      const response = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: trimmed, maxSteps: maxStepsValue }),
        signal: controller.signal,
      });

      if (runIdRef.current !== myRunId) return;

      if (!response.ok) {
        let message = 'The agent loop did not start. Try again.';
        try {
          const data = await response.json();
          if (data?.error) message = plainRunError(data.error);
        } catch {
          // ignore non-JSON error
        }
        setSession((prev) => failAgentRun(prev, message));
        return;
      }

      await readAgentStream(
        response.body,
        (event) => {
          if (runIdRef.current !== myRunId) return;
          const normalized = event?.type === 'error'
            ? { ...event, message: plainRunError(event.message || 'The agent loop did not finish. Try again.') }
            : event;
          setSession((prev) => applyAgentEvent(prev, normalized));
        },
        { signal: controller.signal }
      );
      if (runIdRef.current === myRunId && !controller.signal.aborted) {
        setSession((prev) =>
          prev.status === 'running'
            ? failAgentRun(prev, 'The agent loop ended before it finished. Try again.')
            : prev
        );
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      if (runIdRef.current !== myRunId) return;
      setSession((prev) =>
        failAgentRun(prev, 'Could not reach the agent endpoint. Check your connection and try again.')
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [abortActive, allowStart]);

  // Open the chosen example ready for reading and editing. Nothing runs
  // until the visitor presses the run button.
  const handlePickScenario = (scenarioId) => {
    const scenario = getAgentScenario(scenarioId);
    if (!scenario) return;
    abortActive();
    runIdRef.current += 1;
    setExpandedSteps({});
    setSession((prev) => selectAgentScenario(prev, scenario));
  };

  const handleBackToPicker = () => {
    abortActive();
    runIdRef.current += 1;
    setExpandedSteps({});
    setSession((prev) => resetAgentToPicker(prev));
  };

  const handleStopLoop = () => {
    abortActive();
    runIdRef.current += 1;
    setSession((prev) => stopAgentRun(prev));
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (session.status === 'running') {
      handleStopLoop();
      return;
    }
    executeRun(session.task, session.maxSteps);
  };

  const handleTaskKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && session.status !== 'running') {
      e.preventDefault();
      executeRun(session.task, session.maxSteps);
    }
  };

  const toggleStep = (stepNum) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNum]: !prev[stepNum] }));
  };

  const focusStepFromBar = (stepNum) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNum]: true }));
    follow.reveal(stepRefs.current[stepNum], 'nearest');
  };

  const allExpanded = session.steps.length > 0 && session.steps.every((s) => Boolean(expandedSteps[s.step]));
  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedSteps({});
    } else {
      const next = {};
      session.steps.forEach((s) => {
        next[s.step] = true;
      });
      setExpandedSteps(next);
    }
  };

  // A goal id that is no longer on the list resolves to the goal it was
  // folded into, or to none; neither is an error.
  const activeScenario = getAgentScenario(session.scenarioId);
  const maxMessageCount = session.steps.reduce((acc, s) => Math.max(acc, s.messageCount || 0), 2);
  const loopStepsTaken = session.steps.filter((s) => !s.forcedWrapUp).length;
  const liveStep = session.status === 'running' ? session.steps[session.steps.length - 1] : null;
  const totalToolCount = session.steps.reduce((n, s) => n + s.toolCalls.length, 0);

  const scenarioIndex = activeScenario ? AGENT_SCENARIOS.indexOf(activeScenario) : null;
  const running = session.status === 'running';
  const hasRun = session.steps.length > 0;
  const hasEcho = Array.isArray(session.echoedMessages) && session.echoedMessages.length > 0;
  const receiptCost = session.usage && Number.isFinite(session.usage.prompt_tokens)
    ? formatUsd(turnCost(session.usage, rateFor(session.model)).total)
    : null;

  return (
    <div ref={rootRef} className="agent-workbench" aria-label="Agent lab" aria-busy={running}>
      <FollowProvider value={follow.api}>
      {session.view === 'picker' ? (
        <>
          <LabIntro labId="agent" />
          <ExampleCards examples={EXAMPLE_CARDS} onPick={handlePickScenario} />
        </>
      ) : (
        <section className="agent-task-section" data-follow-edge="">
          <LabIntro labId="agent" compact />
          <LabCrumb onBack={handleBackToPicker} index={scenarioIndex} total={AGENT_SCENARIOS.length}>
            <button
              type="button"
              className="agent-tools-chip"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((v) => !v)}
            >
              {toolsOpen ? 'Hide tools' : `Tools (${AGENT_TOOL_DOCS.length})`}
            </button>
          </LabCrumb>
          {activeScenario && (
            <ExampleHead title={activeScenario.title} blurb={activeScenario.blurb} />
          )}

          {toolsOpen && (
            <ToolsDrawer open={toolsOpen} onToggle={() => setToolsOpen((v) => !v)} />
          )}

          <form className="agent-task-card" onSubmit={handleFormSubmit}>
            <label htmlFor="agent-task-input" className="agent-task-label">
              The goal
            </label>

            <textarea
              id="agent-task-input"
              className="agent-task-textarea"
              rows={3}
              value={session.task}
              onChange={(e) => setSession((prev) => setAgentTask(prev, e.target.value))}
              onKeyDown={handleTaskKeyDown}
              disabled={session.status === 'running'}
              placeholder="Ask the agent to look into an account, an order, the returns log, or a policy…"
            />

            <div className="agent-task-controls" data-follow-anchor="">
              <div className="agent-step-cap" role="group" aria-label="Step limit">
                <span className="agent-step-cap-label">Step limit</span>
                <div className="agent-step-cap-pills">
                  {AGENT_STEP_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={`agent-cap-pill ${session.maxSteps === opt ? 'active' : ''}`}
                      disabled={session.status === 'running'}
                      aria-pressed={session.maxSteps === opt}
                      onClick={() => setSession((prev) => setAgentMaxSteps(prev, opt))}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <span className="agent-step-cap-hint">
                  Set it to 2 to watch our server stop the loop early
                </span>
              </div>

              <div className="lab-actions agent-run">
                <RunButton
                  type="submit"
                  labels={RUN_LABELS.agent}
                  state={running ? 'busy' : hasRun ? 'again' : 'idle'}
                  disabled={running || !session.task.trim()}
                />
                {running && (
                  <button type="button" className="lab-run-button is-stop" onClick={handleStopLoop}>
                    Stop
                  </button>
                )}
              </div>
            </div>
          </form>

          {session.status === 'idle' && !hasRun && activeScenario?.coach && (
            <p className="agent-ready-hint">
              <strong>Watch for this.</strong> {activeScenario.coach}
            </p>
          )}

          {session.steps.length > 0 && (
            <div className="agent-loop-meter">
              <div className="agent-loop-meter-top">
                <div className="agent-loop-status-line">
                  {session.status === 'running' && (
                    <span className="agent-pulse-dot" aria-hidden="true" />
                  )}
                  <span className="agent-loop-status-text" aria-live="polite" aria-atomic="true">
                    {session.status === 'running' && liveStep
                      ? `Happening now — Step ${liveStep.step}: ${describeStepHeadline(liveStep)}`
                      : session.status === 'done'
                        ? session.stopReason === 'step_cap'
                          ? `Stopped at the limit of ${session.maxSteps} ${session.maxSteps === 1 ? 'step' : 'steps'} after ${totalToolCount} ${totalToolCount === 1 ? 'tool call' : 'tool calls'}`
                          : `Finished in ${loopStepsTaken} ${loopStepsTaken === 1 ? 'step' : 'steps'} using ${totalToolCount} ${totalToolCount === 1 ? 'tool call' : 'tool calls'}`
                        : session.status === 'stopped'
                          ? 'Loop stopped early'
                          : 'The loop did not finish'}
                  </span>
                </div>
                <div className="agent-loop-meter-stats">
                  <span className="agent-meter-stat">
                    <strong>Steps:</strong> {loopStepsTaken}/{session.maxSteps}
                  </span>
                  <span className="agent-meter-stat">
                    Conversation grew from 2 to {maxMessageCount} messages
                  </span>
                </div>
              </div>

              <div className="agent-loop-track" role="navigation" aria-label="Jump to any step in the trace">
                {session.steps.map((step, idx) => {
                  const isOpen = Boolean(expandedSteps[step.step]);
                  return (
                    <div key={step.step} className="agent-track-node">
                      <button
                        type="button"
                        className={`agent-step-pill ${
                          step.forcedWrapUp
                            ? 'is-capped'
                            : step.status === 'complete'
                              ? 'is-complete'
                              : step.status === 'stopped'
                                ? 'is-stopped'
                                : 'is-active'
                        }${isOpen ? ' is-selected' : ''}`}
                        aria-pressed={isOpen}
                        onClick={() => focusStepFromBar(step.step)}
                        title={`Open step ${step.step}`}
                      >
                        {describeStepBarLabel(step)}
                      </button>
                      {idx < session.steps.length - 1 && (
                        <span className="agent-track-arrow" aria-hidden="true">→</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {session.steps.length > 0 && (
            <section className="agent-trace-card" aria-label="The trail of steps">
              <header className="agent-trace-head">
                <div>
                  <h2 className="agent-trace-title">The trail of steps</h2>
                  <p className="agent-trace-hint">
                    Tap any step to see what the model asked for and what our server returned.
                  </p>
                </div>
                <button
                  type="button"
                  className="agent-trace-expand-all"
                  onClick={toggleExpandAll}
                >
                  {allExpanded ? 'Close all' : 'Open all'}
                </button>
              </header>

              <ol className="agent-trace-list">
                {session.steps.map((step, index) => {
                  const isLast = index === session.steps.length - 1;
                  const nextStep = !isLast ? session.steps[index + 1] : null;
                  const loopsAgain = step.decision === 'tools' && (!isLast || session.status === 'running');
                  const isOpen = Boolean(expandedSteps[step.step]);
                  const promptTokens = step.usage?.prompt_tokens;
                  const completionTokens = step.usage?.completion_tokens;

                  return (
                    <li
                      key={step.step}
                      className="agent-trace-item"
                      ref={(el) => { stepRefs.current[step.step] = el; }}
                    >
                      <div
                        className={`agent-trace-row-shell ${isOpen ? 'is-open' : ''} ${
                          step.forcedWrapUp ? 'is-wrap-up' : ''
                        } ${step.status === 'thinking' || step.status === 'running_tools' ? 'is-live' : ''}`}
                      >
                        <button
                          type="button"
                          className="agent-trace-summary"
                          aria-expanded={isOpen}
                          onClick={() => toggleStep(step.step)}
                        >
                          <span className="agent-step-badge">
                            {step.forcedWrapUp ? 'Limit reached' : `Step ${step.step}`}
                          </span>
                          <span className="agent-trace-summary-text">
                            <span className="agent-trace-headline">
                              {(step.status === 'thinking' || step.status === 'running_tools') && (
                                <span className="agent-pulse-dot agent-pulse-dot-sm" aria-hidden="true" />
                              )}
                              {describeStepHeadline(step)}
                            </span>
                            <span className="agent-trace-subline">{describeStepSubline(step)}</span>
                          </span>
                          <span className="agent-trace-right">
                            {step.durationMs != null && (
                              <span className="agent-trace-time">{step.durationMs} ms</span>
                            )}
                            <span className="agent-trace-chevron">
                              {isOpen ? 'Hide ▴' : 'Open ▾'}
                            </span>
                          </span>
                        </button>

                        {isOpen && (
                          <div className="agent-trace-detail">
                            <div className="agent-detail-meta-strip">
                              <span>
                                <strong>Conversation sent:</strong> {step.messageCount}{' '}
                                {step.messageCount === 1 ? 'message' : 'messages'}
                              </span>
                              {typeof promptTokens === 'number' && (
                                <span>
                                  <strong>Tokens:</strong> {promptTokens} in · {completionTokens ?? 0} out
                                </span>
                              )}
                              {step.durationMs != null && (
                                <span>
                                  <strong>Model time:</strong> {step.durationMs} ms
                                </span>
                              )}
                            </div>

                            {step.status === 'thinking' && (
                              <div className="agent-step-live-row">
                                <span className="agent-pulse-dot" aria-hidden="true" />
                                <span>
                                  {step.forcedWrapUp
                                    ? 'Step limit reached. Our server set tool_choice: "none" and asked the model to wrap up…'
                                    : 'The model is reading the conversation and choosing between another tool call and a final answer…'}
                                </span>
                              </div>
                            )}

                            {step.decision === 'tools' && (
                              <div className="agent-step-tools-block">
                                {step.assistantNote && (
                                  <p className="agent-assistant-note">
                                    <InlineMarkdown text={step.assistantNote} />
                                  </p>
                                )}
                                <div className="agent-call-list">
                                  {step.toolCalls.map((tc) => (
                                    <FormattedToolCall key={tc.id} tc={tc} />
                                  ))}
                                </div>
                              </div>
                            )}

                            {step.decision === 'answer' && (
                              <div className="agent-detail-answer-note">
                                <span className="agent-phase-tag agent-phase-answer">
                                  {step.forcedWrapUp ? 'Our server ended the loop' : 'The model ended the loop'}
                                </span>
                                <span>
                                  {step.forcedWrapUp
                                    ? 'No more tools were allowed (tool_choice: "none"), so the model summed up only what it had already looked up.'
                                    : 'The model replied in plain text with no tool calls. That tells our server to leave the loop and show the final answer below.'}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {loopsAgain && (
                        <div className="agent-loop-connector" aria-hidden="true">
                          <span className="agent-loop-connector-line" />
                          <span className="agent-loop-connector-label">
                            ↺ Tool results went back to the model
                            {nextStep?.messageCount ? ` · conversation grew to ${nextStep.messageCount} messages` : ''}
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {session.answer && (
            <section className="agent-answer-card" aria-label="Final answer" data-follow-stage="">
              <header className="agent-answer-head">
                <h2 className="agent-answer-title">Final answer</h2>
                <span className={`agent-answer-pill ${session.answer.truncatedByCap ? 'is-capped' : ''}`}>
                  {session.answer.truncatedByCap
                    ? `Stopped at the ${session.maxSteps}-step limit`
                    : `Finished in ${session.totalSteps || loopStepsTaken} ${
                        (session.totalSteps || loopStepsTaken) === 1 ? 'step' : 'steps'
                      }`}
                </span>
              </header>

              {session.answer.truncatedByCap && (
                <p className="agent-cap-notice">
                  <strong>Step limit reached:</strong> our server stopped the tool calls after {session.maxSteps}{' '}
                  {session.maxSteps === 1 ? 'step' : 'steps'} and sent one last request with{' '}
                  <code>tool_choice: &quot;none&quot;</code>. Raise the step limit above and run it again to see the whole chain.
                </p>
              )}

              <div className="agent-answer-body">
                <AgentMarkdown text={session.answer.text} />
              </div>
            </section>
          )}

          {session.status === 'stopped' && (
            <div className="agent-status-banner agent-status-stopped" role="status">
              The loop stopped before the model finished. Edit the goal or the step limit, then run it again.
            </div>
          )}

          {session.status === 'error' && session.error && (
            <div className="agent-status-banner agent-status-error" role="alert">
              <span>{session.error}</span>
              <button
                type="button"
                className="agent-retry-btn"
                onClick={() => executeRun(session.task, session.maxSteps)}
              >
                Try again
              </button>
            </div>
          )}

          {session.status === 'done' && (
            <footer className="agent-receipts">
              <Receipt
                model={session.model}
                time={session.totalMs > 0 ? `${(session.totalMs / 1000).toFixed(1)} s` : null}
                tokens={session.usage ? formatTokenSummary(session.usage) : null}
                cost={receiptCost}
              />
              {hasEcho && (
                <ExactRequest
                  note={`Every step sends the whole conversation again, from the start. This is what our server sent on the last step: ${session.echoedMessages.length} messages and ${session.echoedTools?.length ?? 0} tools, with tool_choice: "${session.echoedToolChoice || 'auto'}". Keys and headers are added by our server and are never shown.`}
                >
                  <AgentRequestBody messages={session.echoedMessages} tools={session.echoedTools} />
                </ExactRequest>
              )}
            </footer>
          )}

          {(session.status === 'done' || session.status === 'stopped') && hasRun && (
            <ChangeSomething
              chips={agentChangeChips(session.maxSteps).map((chip) => ({
                id: chip.id,
                label: chip.label,
                onClick: () => executeRun(session.task, chip.maxSteps),
              }))}
              // The chips re-run the goal in the box; with the box empty
              // there is nothing to run, the same as the main button.
              disabled={!session.task.trim()}
              note="Each chip changes the step limit and runs the same goal again. You can also edit the goal above."
            />
          )}
        </section>
      )}
      <NextLab labId="agent" onOpenLab={onOpenLab} onHome={onHome} />
      <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
}
