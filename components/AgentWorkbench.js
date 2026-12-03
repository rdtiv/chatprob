import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_SCENARIOS, AGENT_STEP_OPTIONS } from '../lib/agentScenarios';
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
import { AGENT_COACH, AGENT_HONESTY } from '../lib/coachCopy';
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
          Available server tools ({AGENT_TOOL_DOCS.length})
        </span>
        <span className="agent-tools-toggle-meta">
          Read &amp; compute only · no write tools
        </span>
        <span className="agent-tools-chevron" aria-hidden="true">
          {open ? 'Hide' : 'Inspect'}
        </span>
      </button>

      {open && (
        <div className="agent-tools-body">
          <p className="agent-tools-intro">
            Our server sends these {AGENT_TOOL_DOCS.length} function schemas alongside every round of the loop.
            The model never touches a database or calculator directly — it can only request a tool by name and read what our server sends back.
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
                <span className="agent-tool-doc-params">Params: {tool.params}</span>
              </div>
            ))}
          </div>
          <p className="agent-tools-boundary">
            <strong>No write tools exist here:</strong> there is no <code>issue_refund</code>, <code>send_email</code>, or <code>update_order</code> tool. Ask the agent to take one of those actions and watch it hit the boundary of its tools.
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
            ? 'Running on server…'
            : tc.status === 'stopped'
              ? 'Stopped'
              : tc.ok
                ? `Server returned · ${tc.durationMs} ms`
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
              Server returned · appended as <code>role: &quot;tool&quot;</code>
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

function AgentRequestInspector({ messages, tools, toolChoice }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(messages) || messages.length === 0) return null;

  return (
    <div className="request-echo agent-request-echo">
      <button
        type="button"
        className="request-echo-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open
          ? 'Hide the exact final request'
          : `View the exact final request (${messages.length} messages + ${tools?.length ?? 0} tools)`}
      </button>
      {open && (
        <div className="request-echo-body">
          <p className="request-echo-note">
            Every round of an agent loop re-sends the growing <code>messages</code> array from scratch.
            This is the literal payload our server sent on the final round (<code>tool_choice: &quot;{toolChoice || 'auto'}&quot;</code>).
          </p>
          <div className="request-echo-list">
            {messages.map((msg, idx) => (
              <div key={idx} className="request-echo-row">
                <span className={`request-echo-role request-echo-role-${msg.role}`}>
                  {msg.role}
                </span>
                <pre className="request-echo-content agent-echo-pre">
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
              </div>
            ))}
          </div>
          {Array.isArray(tools) && tools.length > 0 && (
            <div className="request-echo-tools">
              <div className="request-echo-tools-label">
                tools ({tools.length} server-owned schemas)
              </div>
              <pre className="request-echo-tools-code">{JSON.stringify(tools, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AgentWorkbench({ resetSignal = 0, onDirtyChange }) {
  const [session, setSession] = useState(initialAgentSession);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [coachDismissed, setCoachDismissed] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState({});
  const abortRef = useRef(null);
  const runIdRef = useRef(0);
  const prevResetSignal = useRef(resetSignal);
  const stepRefs = useRef({});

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

  const executeRun = useCallback(async (taskText, maxStepsValue) => {
    const trimmed = taskText.trim();
    if (!trimmed) return;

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
          if (data?.error) message = data.error;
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
          setSession((prev) => applyAgentEvent(prev, event));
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
  }, [abortActive]);

  // Open the chosen task ready for reading/editing — wait for explicit Run click.
  const handlePickScenario = (scenario) => {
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
    const node = stepRefs.current[stepNum];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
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

  const activeScenario = AGENT_SCENARIOS.find((s) => s.id === session.scenarioId) || null;
  const maxMessageCount = session.steps.reduce((acc, s) => Math.max(acc, s.messageCount || 0), 2);
  const loopStepsTaken = session.steps.filter((s) => !s.forcedWrapUp).length;
  const liveStep = session.status === 'running' ? session.steps[session.steps.length - 1] : null;
  const totalToolCount = session.steps.reduce((n, s) => n + s.toolCalls.length, 0);

  return (
    <div className="agent-workbench" aria-label="Agent loop workbench">
      {!coachDismissed && (
        <div className="agent-coach-banner" role="note">
          <div className="agent-coach-lines">
            <p className="agent-coach-lead">{AGENT_COACH[0]}</p>
            <p className="agent-coach-sub">{AGENT_COACH[1]}</p>
          </div>
          <button
            type="button"
            className="agent-coach-dismiss"
            onClick={() => setCoachDismissed(true)}
            aria-label="Dismiss agent explainer"
          >
            Got it
          </button>
        </div>
      )}

      {session.view === 'picker' ? (
        <section className="agent-picker-section">
          <header className="agent-picker-head">
            <h1 className="agent-picker-title">Watch an agent loop, step by step.</h1>
            <p className="agent-picker-lead">
              Each task below needs facts the model does not have in its prompt. Pick one to review
              the goal, choose a step cap, and run the agent when you are ready.
            </p>
          </header>

          <ToolsDrawer open={toolsOpen} onToggle={() => setToolsOpen((v) => !v)} />

          <div className="agent-scenario-grid" role="group" aria-label="Starter agent tasks">
            {AGENT_SCENARIOS.map((scenario, idx) => (
              <button
                key={scenario.id}
                type="button"
                className="agent-scenario-card"
                onClick={() => handlePickScenario(scenario)}
              >
                <span className="agent-scenario-top">
                  <span className="agent-scenario-index">Task {idx + 1}</span>
                  <span className="agent-scenario-run">Open task →</span>
                </span>
                <span className="agent-scenario-title">{scenario.title}</span>
                <span className="agent-scenario-blurb">{scenario.blurb}</span>
                <span className="agent-scenario-coach">{scenario.coach}</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="agent-task-section">
          <div className="agent-task-nav">
            <button
              type="button"
              className="workbench-back-btn"
              onClick={handleBackToPicker}
            >
              ← All tasks
            </button>
            <button
              type="button"
              className="agent-tools-chip"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((v) => !v)}
            >
              {toolsOpen ? 'Hide tools' : `Available tools (${AGENT_TOOL_DOCS.length})`}
            </button>
          </div>

          {toolsOpen && (
            <ToolsDrawer open={toolsOpen} onToggle={() => setToolsOpen((v) => !v)} />
          )}

          <form className="agent-task-card" onSubmit={handleFormSubmit}>
            <div className="agent-task-card-head">
              <label htmlFor="agent-task-input" className="agent-task-label">
                Goal sent to the agent
              </label>
              {activeScenario && (
                <span className="agent-task-scenario-pill">{activeScenario.title}</span>
              )}
            </div>

            <textarea
              id="agent-task-input"
              className="agent-task-textarea"
              rows={3}
              value={session.task}
              onChange={(e) => setSession((prev) => setAgentTask(prev, e.target.value))}
              onKeyDown={handleTaskKeyDown}
              disabled={session.status === 'running'}
              placeholder="Ask the agent to investigate an account, order, defect log, or policy..."
            />

            <div className="agent-task-controls">
              <div className="agent-step-cap" role="group" aria-label="Maximum loop steps">
                <span className="agent-step-cap-label">Step cap</span>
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
                  Lower to 2 to watch the server stop the loop early
                </span>
              </div>

              {session.status === 'running' ? (
                <button type="submit" className="agent-run-btn agent-run-btn-stop">
                  Stop loop
                </button>
              ) : (
                <button
                  type="submit"
                  className="agent-run-btn"
                  disabled={!session.task.trim()}
                >
                  {session.steps.length > 0 ? 'Run the Agent again' : 'Run the Agent'}
                </button>
              )}
            </div>
          </form>

          {session.status === 'idle' && session.steps.length === 0 && (
            <div className="agent-ready-hint" role="note">
              <strong>Ready when you are.</strong> Edit the goal or step cap if you want, then click{' '}
              <strong>Run the Agent</strong> to watch each turn and tool call appear step by step.
            </div>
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
                          ? `Paused at the ${session.maxSteps}-step cap after ${totalToolCount} ${totalToolCount === 1 ? 'tool call' : 'tool calls'}`
                          : `Finished in ${loopStepsTaken} ${loopStepsTaken === 1 ? 'step' : 'steps'} using ${totalToolCount} ${totalToolCount === 1 ? 'tool call' : 'tool calls'}`
                        : session.status === 'stopped'
                          ? 'Loop stopped early'
                          : 'Agent loop did not finish'}
                  </span>
                </div>
                <div className="agent-loop-meter-stats">
                  <span className="agent-meter-stat">
                    <strong>Steps:</strong> {loopStepsTaken}/{session.maxSteps}
                  </span>
                  <span className="agent-meter-stat">
                    <strong>Context:</strong> 2 → {maxMessageCount} msgs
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
                        title={`Inspect Step ${step.step}`}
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
            <section className="agent-trace-card" aria-label="Agent execution trace">
              <header className="agent-trace-head">
                <div>
                  <h2 className="agent-trace-title">Trace of what happened</h2>
                  <p className="agent-trace-hint">
                    Click any step to open what the model asked for and what our server returned.
                  </p>
                </div>
                <button
                  type="button"
                  className="agent-trace-expand-all"
                  onClick={toggleExpandAll}
                >
                  {allExpanded ? 'Collapse all' : 'Expand all'}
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
                            {step.forcedWrapUp ? 'Cap wrap-up' : `Step ${step.step}`}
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
                              {isOpen ? 'Hide ▴' : 'Inspect ▾'}
                            </span>
                          </span>
                        </button>

                        {isOpen && (
                          <div className="agent-trace-detail">
                            <div className="agent-detail-meta-strip">
                              <span>
                                <strong>Context sent:</strong> {step.messageCount}{' '}
                                {step.messageCount === 1 ? 'message' : 'messages'}
                              </span>
                              {typeof promptTokens === 'number' && (
                                <span>
                                  <strong>Tokens:</strong> {promptTokens} in · {completionTokens ?? 0} out
                                </span>
                              )}
                              {step.durationMs != null && (
                                <span>
                                  <strong>Model round:</strong> {step.durationMs} ms
                                </span>
                              )}
                            </div>

                            {step.status === 'thinking' && (
                              <div className="agent-step-live-row">
                                <span className="agent-pulse-dot" aria-hidden="true" />
                                <span>
                                  {step.forcedWrapUp
                                    ? 'Step cap reached — server set tool_choice: "none" and asked the model to wrap up…'
                                    : 'Model is reading the conversation and choosing between tool calls or a final answer…'}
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
                                  {step.forcedWrapUp ? 'Server forced stop' : 'Model ended the loop'}
                                </span>
                                <span>
                                  {step.forcedWrapUp
                                    ? 'No more tools were allowed (tool_choice: "none"), so the model summarized only what it had already retrieved.'
                                    : 'The model returned plain text with zero tool calls, which tells our server to exit the loop and show the Final Answer below.'}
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
                            ↺ Fed tool results back to the model
                            {nextStep?.messageCount ? ` · context grew to ${nextStep.messageCount} messages` : ''}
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
            <section className="agent-answer-card" aria-label="Final agent answer">
              <header className="agent-answer-head">
                <h2 className="agent-answer-title">Final answer</h2>
                <span className={`agent-answer-pill ${session.answer.truncatedByCap ? 'is-capped' : ''}`}>
                  {session.answer.truncatedByCap
                    ? `Stopped by ${session.maxSteps}-step cap`
                    : `Finished in ${session.totalSteps || loopStepsTaken} ${
                        (session.totalSteps || loopStepsTaken) === 1 ? 'step' : 'steps'
                      }`}
                </span>
              </header>

              {session.answer.truncatedByCap && (
                <p className="agent-cap-notice">
                  <strong>Structural cap hit:</strong> our server stopped tool calls after {session.maxSteps}{' '}
                  {session.maxSteps === 1 ? 'step' : 'steps'} and sent one final call with{' '}
                  <code>tool_choice: &quot;none&quot;</code>. Raise the step cap above and run again to see the complete chain.
                </p>
              )}

              <div className="agent-answer-body">
                <AgentMarkdown text={session.answer.text} />
              </div>
            </section>
          )}

          {session.status === 'stopped' && (
            <div className="agent-status-banner agent-status-stopped" role="status">
              Loop stopped before the model finished. Edit the goal or step cap and click <strong>Run the Agent again</strong> whenever you are ready.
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
              <div className="agent-receipts-row">
                {session.model && <span>{session.model}</span>}
                <span>
                  {session.totalSteps} {session.totalSteps === 1 ? 'loop step' : 'loop steps'}
                </span>
                <span>
                  {session.totalToolCalls} {session.totalToolCalls === 1 ? 'tool call' : 'tool calls'}
                </span>
                {session.totalMs > 0 && (
                  <span>{(session.totalMs / 1000).toFixed(1)}s total</span>
                )}
                {session.usage && formatTokenSummary(session.usage) && (
                  <span>{formatTokenSummary(session.usage)}</span>
                )}
                {session.usage && Number.isFinite(session.usage.prompt_tokens) && (
                  <span>
                    {formatUsd(turnCost(session.usage, rateFor(session.model)).total)}
                  </span>
                )}
              </div>

              <AgentRequestInspector
                messages={session.echoedMessages}
                tools={session.echoedTools}
                toolChoice={session.echoedToolChoice}
              />
            </footer>
          )}
        </section>
      )}

      <p className="agent-honesty-foot">
        <strong>{AGENT_HONESTY}</strong> — our server executes tools deterministically, while the model still chooses which tools to call and how to read their results.
      </p>
    </div>
  );
}
