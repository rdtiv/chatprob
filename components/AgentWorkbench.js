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
import { AGENT_COACH, AGENT_HONESTY } from '../lib/coachCopy';
import { formatTokenSummary } from '../lib/usage';
import { formatUsd, rateFor, turnCost } from '../lib/openaiRates';

function formatArgsInline(tc) {
  if (tc.parsedArgs && typeof tc.parsedArgs === 'object') {
    const entries = Object.entries(tc.parsedArgs);
    if (entries.length === 0) return '()';
    return `(${entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})`;
  }
  return `(${tc.arguments || ''})`;
}

function formatJsonPretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value ?? '');
  }
}

function renderAnswerParagraphs(text) {
  if (!text) return null;
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => (
      <p key={index} className="agent-answer-paragraph">
        {block.split('\n').map((line, lineIdx, arr) => (
          <span key={lineIdx}>
            {line}
            {lineIdx < arr.length - 1 && <br />}
          </span>
        ))}
      </p>
    ));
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
            The model never touches a database or calculator directly — it can only request a tool by name and read the JSON our server returns.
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
  const abortRef = useRef(null);
  const runIdRef = useRef(0);
  const prevResetSignal = useRef(resetSignal);

  const abortActive = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => () => abortActive(), [abortActive]);

  // Notify parent header whether Reset should be enabled.
  useEffect(() => {
    onDirtyChange?.(isAgentSessionDirty(session));
  }, [session, onDirtyChange]);

  // Respond to the shared header Reset button.
  useEffect(() => {
    if (resetSignal === prevResetSignal.current) return;
    prevResetSignal.current = resetSignal;
    abortActive();
    runIdRef.current += 1;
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
          // ignore JSON parse failure on non-JSON error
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

  const handlePickScenario = (scenario) => {
    abortActive();
    const nextMaxSteps = session.maxSteps;
    setSession((prev) => selectAgentScenario(prev, scenario));
    executeRun(scenario.task, nextMaxSteps);
  };

  const handleBackToPicker = () => {
    abortActive();
    runIdRef.current += 1;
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

  const activeScenario = AGENT_SCENARIOS.find((s) => s.id === session.scenarioId) || null;
  const maxMessageCount = session.steps.reduce((acc, s) => Math.max(acc, s.messageCount || 0), 2);
  const loopStepsTaken = session.steps.filter((s) => !s.forcedWrapUp).length;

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
              Each task below needs facts the model does not have in its prompt. Pick one to watch
              the model call server tools, read what comes back, and loop until it has enough evidence to answer.
            </p>
          </header>

          <ToolsDrawer open={toolsOpen} onToggle={() => setToolsOpen((v) => !v)} />

          <div className="agent-scenario-grid" role="list" aria-label="Starter agent tasks">
            {AGENT_SCENARIOS.map((scenario, idx) => (
              <button
                key={scenario.id}
                type="button"
                className="agent-scenario-card"
                onClick={() => handlePickScenario(scenario)}
              >
                <div className="agent-scenario-top">
                  <span className="agent-scenario-index">Task {idx + 1}</span>
                  <span className="agent-scenario-run">Run loop →</span>
                </div>
                <h2 className="agent-scenario-title">{scenario.title}</h2>
                <p className="agent-scenario-blurb">{scenario.blurb}</p>
                <p className="agent-scenario-coach">{scenario.coach}</p>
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
                  Lower to 2 to watch the server cut the loop off early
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
                  {session.steps.length > 0 ? 'Run again' : 'Run agent loop'}
                </button>
              )}
            </div>
          </form>

          {session.steps.length > 0 && (
            <div className="agent-loop-meter" aria-live="polite">
              <div className="agent-loop-meter-stats">
                <span className="agent-meter-stat">
                  <strong>Loop steps:</strong> {loopStepsTaken} / {session.maxSteps}
                </span>
                <span className="agent-meter-stat">
                  <strong>Tool calls:</strong> {session.steps.reduce((n, s) => n + s.toolCalls.length, 0)}
                </span>
                <span className="agent-meter-stat">
                  <strong>Context growth:</strong> 2 → {maxMessageCount} messages
                </span>
              </div>
              <div className="agent-loop-pills" aria-label="Loop progress">
                {session.steps.map((step) => (
                  <span
                    key={step.step}
                    className={`agent-step-pill ${
                      step.forcedWrapUp
                        ? 'is-capped'
                        : step.status === 'complete'
                          ? 'is-complete'
                          : step.status === 'stopped'
                            ? 'is-stopped'
                            : 'is-active'
                    }`}
                  >
                    {step.forcedWrapUp
                      ? 'Cap wrap-up'
                      : step.decision === 'answer'
                        ? `Step ${step.step} · Answer`
                        : `Step ${step.step}${step.toolCalls.length ? ` · ${step.toolCalls.length} tool${step.toolCalls.length === 1 ? '' : 's'}` : ''}`}
                  </span>
                ))}
              </div>
            </div>
          )}

          {session.steps.length > 0 && (
            <ol className="agent-timeline" aria-label="Agent execution steps">
              {session.steps.map((step, index) => {
                const isLast = index === session.steps.length - 1;
                const loopsAgain = step.decision === 'tools' && (!isLast || session.status === 'running');
                const promptTokens = step.usage?.prompt_tokens;
                const completionTokens = step.usage?.completion_tokens;

                return (
                  <li key={step.step} className="agent-step-item">
                    <article
                      className={`agent-step-card ${step.forcedWrapUp ? 'is-wrap-up' : ''} ${
                        step.status === 'thinking' || step.status === 'running_tools' ? 'is-live' : ''
                      }`}
                    >
                      <header className="agent-step-header">
                        <div className="agent-step-title-group">
                          <span className="agent-step-badge">
                            {step.forcedWrapUp ? 'Step cap wrap-up' : `Step ${step.step}`}
                          </span>
                          <span className="agent-step-context">
                            Sent {step.messageCount} {step.messageCount === 1 ? 'message' : 'messages'} to model
                          </span>
                        </div>
                        <div className="agent-step-meta">
                          {step.durationMs != null && (
                            <span>{step.durationMs} ms</span>
                          )}
                          {typeof promptTokens === 'number' && (
                            <span>{promptTokens} in / {completionTokens ?? 0} out tok</span>
                          )}
                        </div>
                      </header>

                      <div className="agent-step-body">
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
                            <div className="agent-phase-label">
                              <span className="agent-phase-tag agent-phase-model">Model requested</span>
                              <span>
                                {step.toolCalls.length === 1
                                  ? '1 tool call'
                                  : `${step.toolCalls.length} tool calls in parallel`}
                              </span>
                            </div>

                            {step.assistantNote && (
                              <p className="agent-assistant-note">{step.assistantNote}</p>
                            )}

                            <div className="agent-call-list">
                              {step.toolCalls.map((tc) => (
                                <div key={tc.id} className="agent-call-card">
                                  <div className="agent-call-request">
                                    <code className="agent-call-signature">
                                      {tc.name}
                                      <span className="agent-call-args">{formatArgsInline(tc)}</span>
                                    </code>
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

                                  {tc.status === 'done' && (
                                    <div className="agent-call-result">
                                      <div className="agent-phase-label agent-phase-label-sub">
                                        <span className="agent-phase-tag agent-phase-server">
                                          Server result → appended as role: &quot;tool&quot;
                                        </span>
                                      </div>
                                      <pre className="agent-result-json">
                                        {formatJsonPretty(tc.result)}
                                      </pre>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {step.decision === 'answer' && (
                          <div className="agent-phase-label">
                            <span className="agent-phase-tag agent-phase-answer">
                              {step.forcedWrapUp ? 'Server forced stop' : 'Model stopped looping'}
                            </span>
                            <span>
                              {step.forcedWrapUp
                                ? 'No more tools allowed — model summarized what it gathered so far.'
                                : 'Returned plain text with zero tool calls, ending the loop.'}
                            </span>
                          </div>
                        )}
                      </div>
                    </article>

                    {loopsAgain && (
                      <div className="agent-loop-connector" aria-hidden="true">
                        <span className="agent-loop-connector-line" />
                        <span className="agent-loop-connector-label">
                          Appended tool results to messages — looping back to model
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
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
                {renderAnswerParagraphs(session.answer.text)}
              </div>
            </section>
          )}

          {session.status === 'stopped' && (
            <div className="agent-status-banner agent-status-stopped" role="status">
              Loop stopped before the model finished. Edit the goal or step cap and click <strong>Run again</strong> whenever you are ready.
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
