// Pure state reducer for the Agent workbench.
// Mirrors lib/decisionSession.js and lib/codeSession.js so picker state,
// live streaming loop steps, stop/abort, and Reset behave deterministically.

import { AGENT_MAX_STEPS_DEFAULT, clampMaxSteps } from './agentScenarios.js';

export function initialAgentSession() {
  return {
    view: 'picker', // 'picker' | 'task'
    scenarioId: null,
    task: '',
    maxSteps: AGENT_MAX_STEPS_DEFAULT,
    status: 'idle', // 'idle' | 'running' | 'done' | 'stopped' | 'error'
    runId: 0,
    model: null,
    steps: [],
    answer: null, // { step, text, truncatedByCap }
    usage: null,
    stopReason: null,
    totalSteps: 0,
    totalToolCalls: 0,
    totalMs: 0,
    echoedMessages: null,
    echoedTools: null,
    echoedToolChoice: null,
    error: null,
  };
}

export function isAgentSessionDirty(session) {
  if (!session) return false;
  return session.view !== 'picker' || session.steps.length > 0 || session.answer != null || session.status === 'running';
}

export function selectAgentScenario(session, scenario) {
  if (!scenario) return session;
  return {
    ...initialAgentSession(),
    view: 'task',
    scenarioId: scenario.id,
    task: scenario.task,
    maxSteps: session?.maxSteps ?? AGENT_MAX_STEPS_DEFAULT,
    runId: (session?.runId ?? 0) + 1,
  };
}

export function setAgentTask(session, task) {
  return { ...session, task };
}

export function setAgentMaxSteps(session, maxSteps) {
  return { ...session, maxSteps: clampMaxSteps(maxSteps) };
}

export function beginAgentRun(session) {
  return {
    ...session,
    view: 'task',
    status: 'running',
    runId: session.runId + 1,
    model: null,
    steps: [],
    answer: null,
    usage: null,
    stopReason: null,
    totalSteps: 0,
    totalToolCalls: 0,
    totalMs: 0,
    echoedMessages: null,
    echoedTools: null,
    echoedToolChoice: null,
    error: null,
  };
}

function upsertStep(steps, stepNum, updater) {
  const idx = steps.findIndex((s) => s.step === stepNum);
  if (idx === -1) {
    return [
      ...steps,
      updater({
        step: stepNum,
        messageCount: 0,
        forcedWrapUp: false,
        status: 'thinking', // 'thinking' | 'running_tools' | 'complete'
        decision: null, // 'tools' | 'answer'
        durationMs: null,
        usage: null,
        assistantNote: '',
        toolCalls: [],
      }),
    ];
  }
  return steps.map((item, i) => (i === idx ? updater(item) : item));
}

function settlePendingSteps(steps, nextStatus) {
  return steps.map((step) => ({
    ...step,
    status: step.status === 'complete' ? 'complete' : nextStatus,
    toolCalls: step.toolCalls.map((tc) =>
      tc.status === 'done' ? tc : { ...tc, status: nextStatus }
    ),
  }));
}

export function applyAgentEvent(session, event) {
  if (!event || typeof event !== 'object') return session;

  switch (event.type) {
    case 'start':
      return {
        ...session,
        model: event.model || session.model,
        maxSteps: clampMaxSteps(event.maxSteps ?? session.maxSteps),
      };

    case 'step_start':
      return {
        ...session,
        steps: upsertStep(session.steps, event.step, (prev) => ({
          ...prev,
          messageCount: event.messageCount ?? prev.messageCount,
          forcedWrapUp: Boolean(event.forcedWrapUp),
          status: 'thinking',
        })),
      };

    case 'step_model':
      return {
        ...session,
        steps: upsertStep(session.steps, event.step, (prev) => ({
          ...prev,
          decision: event.decision || prev.decision,
          durationMs: event.durationMs ?? prev.durationMs,
          usage: event.usage ?? prev.usage,
          forcedWrapUp: Boolean(event.forcedWrapUp || prev.forcedWrapUp),
          assistantNote: event.assistantNote || '',
          status: event.decision === 'tools' ? 'running_tools' : 'complete',
          toolCalls: Array.isArray(event.toolCalls)
            ? event.toolCalls.map((tc) => ({
                id: tc.id,
                name: tc.name,
                arguments: tc.arguments,
                parsedArgs: tc.parsedArgs ?? null,
                status: 'running',
                ok: null,
                durationMs: null,
                result: null,
              }))
            : prev.toolCalls,
        })),
      };

    case 'tool_result':
      return {
        ...session,
        steps: upsertStep(session.steps, event.step, (prev) => {
          const nextCalls = prev.toolCalls.map((tc) =>
            tc.id === event.callId
              ? {
                  ...tc,
                  status: 'done',
                  ok: Boolean(event.ok),
                  durationMs: event.durationMs ?? 0,
                  result: event.result,
                }
              : tc
          );
          const allDone = nextCalls.length > 0 && nextCalls.every((tc) => tc.status === 'done');
          return {
            ...prev,
            status: allDone ? 'complete' : prev.status,
            toolCalls: nextCalls,
          };
        }),
      };

    case 'answer':
      return {
        ...session,
        answer: {
          step: event.step,
          text: event.text || '',
          truncatedByCap: Boolean(event.truncatedByCap),
        },
      };

    case 'done':
      return {
        ...session,
        status: 'done',
        model: event.model || session.model,
        stopReason: event.stopReason || 'completed',
        totalSteps: event.totalSteps ?? session.steps.length,
        totalToolCalls: event.totalToolCalls ?? 0,
        totalMs: event.totalMs ?? 0,
        usage: event.usage ?? null,
        echoedMessages: Array.isArray(event.echoedMessages) ? event.echoedMessages : null,
        echoedTools: Array.isArray(event.echoedTools) ? event.echoedTools : null,
        echoedToolChoice: event.echoedToolChoice || null,
        error: null,
      };

    case 'error':
      return {
        ...session,
        status: 'error',
        error: event.message || 'The agent loop did not finish. Try again.',
        steps: settlePendingSteps(session.steps, 'stopped'),
      };

    default:
      return session;
  }
}

export function stopAgentRun(session) {
  if (session.status !== 'running') return session;
  return {
    ...session,
    status: 'stopped',
    stopReason: 'user_stopped',
    steps: settlePendingSteps(session.steps, 'stopped'),
  };
}

export function failAgentRun(session, message) {
  return {
    ...session,
    status: 'error',
    error: message || 'The agent loop did not finish. Try again.',
    steps: settlePendingSteps(session.steps, 'stopped'),
  };
}

export function resetAgentToPicker(session) {
  return {
    ...initialAgentSession(),
    maxSteps: session?.maxSteps ?? AGENT_MAX_STEPS_DEFAULT,
    runId: (session?.runId ?? 0) + 1,
  };
}
