// Server-side multi-step agent loop for the Agent tab.
// Direct OpenAI Chat Completions with tools — no AI Gateway, no Jev.
// Pure loop orchestration accepts injected completion and tool runners so
// unit tests cover every branch without making network calls.

import { AGENT_TOOL_SCHEMAS, executeAgentTool, parseToolArguments } from './agentTools.js';
import { clampMaxSteps } from './agentScenarios.js';
import { buildUsage } from './usage.js';

export const AGENT_MAX_TASK_LENGTH = 2000;
export const AGENT_MAX_CALLS_PER_STEP = 4;

export const FOREIGN_TOOLS_ERROR =
  'Tools stay on the server. Send the task, not a tool list.';

export const AGENT_SYSTEM_PROMPT = [
  'You are demonstrating how an AI agent loop works inside ChatProb.',
  'Use the provided tools to gather facts step by step before answering. Do not guess account numbers, order items, prices, defect history, cities, locations, or policies when a tool can check them.',
  'When a tool needs a value that only an earlier tool can supply (an order number from an account, a city from an order), wait for that earlier result first. Do not call the two tools in the same step, and do not fill in the value with a guess.',
  'Live weather is the conditions right now only. It says nothing about any earlier day. When a record says something happened earlier because of weather, give the cause in the record’s own words, and report today’s weather separately, as today’s. Never write that an earlier event was caused by today’s specific conditions (snow, fog, rain, heat) unless the record itself names them. You may say today’s weather is consistent with what the record says; do not state today’s weather as the cause, in the body of the answer or in a summary.',
  'If a tool result says it matched a different place or record than the one you asked for, do not use it as if it were the one you asked for.',
  'Use the calculate tool for arithmetic totals so numbers stay exact.',
  'You only have the tools in the schema — you cannot issue refunds, modify records, or send emails. If the user asks for an action you have no tool for, gather the relevant facts with your read tools, then clearly state what you verified and what you could not execute.',
  'Keep the final answer concise, plain-English, and grounded strictly in the tool results you received.',
].join(' ');

export function validateAgentBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'A task is required.' };
  }
  if ('tools' in body) {
    return { ok: false, status: 400, error: FOREIGN_TOOLS_ERROR };
  }
  const rawTask = typeof body.task === 'string' ? body.task.trim() : '';
  if (!rawTask) {
    return { ok: false, status: 400, error: 'Write a task for the agent to work on.' };
  }
  if (rawTask.length > AGENT_MAX_TASK_LENGTH) {
    return { ok: false, status: 400, error: `Keep the task under ${AGENT_MAX_TASK_LENGTH} characters.` };
  }
  const maxSteps = clampMaxSteps(body.maxSteps);
  return { ok: true, task: rawTask, maxSteps };
}

function summarizeArgs(raw) {
  const parsed = parseToolArguments(raw);
  return parsed.ok ? parsed.value : null;
}

export async function streamAgentRun(body, {
  createCompletion,
  executeTool = executeAgentTool,
  emit = () => {},
  signal,
  model = 'gpt-4o-mini',
} = {}) {
  const checked = validateAgentBody(body);
  if (!checked.ok) {
    return { ok: false, status: checked.status, error: checked.error };
  }
  if (typeof createCompletion !== 'function') {
    return { ok: false, status: 500, error: 'Agent runner is missing a completion provider.' };
  }

  const { task, maxSteps } = checked;
  const startedAt = Date.now();
  const messages = [
    { role: 'system', content: AGENT_SYSTEM_PROMPT },
    { role: 'user', content: task },
  ];

  const rawUsages = [];
  let servedModel = model;
  let totalSteps = 0;
  let totalToolCalls = 0;
  let finalAnswer = '';
  let stopReason = 'completed';
  let finalToolChoice = 'auto';

  emit({
    type: 'start',
    model,
    maxSteps,
    tools: AGENT_TOOL_SCHEMAS,
  });

  try {
    for (let step = 1; step <= maxSteps; step += 1) {
      if (signal?.aborted) return { ok: false, status: 499, aborted: true };
      totalSteps = step;

      emit({
        type: 'step_start',
        step,
        maxSteps,
        messageCount: messages.length,
      });

      const callStartedAt = Date.now();
      const response = await createCompletion({
        model,
        messages: messages.slice(),
        tools: AGENT_TOOL_SCHEMAS,
        tool_choice: 'auto',
        temperature: 0.2,
        max_tokens: 550,
      }, { signal });

      if (signal?.aborted) return { ok: false, status: 499, aborted: true };

      const durationMs = Date.now() - callStartedAt;
      if (response?.model) servedModel = response.model;
      if (response?.usage) rawUsages.push(response.usage);

      const choice = response?.choices?.[0];
      const assistantMessage = choice?.message;
      if (!assistantMessage) {
        emit({ type: 'error', message: 'The model returned an empty response.' });
        return { ok: false, status: 502, error: 'The model returned an empty response.' };
      }

      const rawCalls = Array.isArray(assistantMessage.tool_calls)
        ? assistantMessage.tool_calls
        : [];
      const assistantNote = typeof assistantMessage.content === 'string'
        ? assistantMessage.content.trim()
        : '';

      if (rawCalls.length === 0) {
        finalAnswer = assistantNote || 'The model finished without writing a final answer.';
        emit({
          type: 'step_model',
          step,
          durationMs,
          usage: response?.usage ?? null,
          decision: 'answer',
          assistantNote: '',
          toolCalls: [],
        });
        emit({
          type: 'answer',
          step,
          text: finalAnswer,
          truncatedByCap: false,
        });
        stopReason = 'completed';
        finalToolChoice = 'auto';
        break;
      }

      const calls = rawCalls.map((tc, idx) => ({
        id: tc.id || `call_${step}_${idx + 1}`,
        name: tc.function?.name ?? '',
        arguments: tc.function?.arguments ?? '{}',
        parsedArgs: summarizeArgs(tc.function?.arguments ?? '{}'),
      }));

      emit({
        type: 'step_model',
        step,
        durationMs,
        usage: response?.usage ?? null,
        decision: 'tools',
        assistantNote,
        toolCalls: calls,
      });

      // Record the assistant's tool-call turn in the running transcript.
      messages.push({
        role: 'assistant',
        content: assistantNote || null,
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: c.arguments },
        })),
      });

      // Execute tool calls on our server, enforcing the per-step structural cap.
      for (let idx = 0; idx < calls.length; idx += 1) {
        if (signal?.aborted) return { ok: false, status: 499, aborted: true };
        const call = calls[idx];
        let outcome;
        if (idx >= AGENT_MAX_CALLS_PER_STEP) {
          outcome = {
            ok: false,
            durationMs: 0,
            result: {
              error: `Skipped — this server runs at most ${AGENT_MAX_CALLS_PER_STEP} tool calls per loop step.`,
            },
          };
        } else {
          // The signal lets a live lookup stop when the visitor has gone.
          outcome = await executeTool(call.name, call.arguments, { signal });
          totalToolCalls += 1;
        }

        emit({
          type: 'tool_result',
          step,
          callId: call.id,
          name: call.name,
          ok: Boolean(outcome.ok),
          durationMs: outcome.durationMs ?? 0,
          result: outcome.result,
        });

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(outcome.result ?? null) ?? 'null',
        });
      }

      // If this was the last allowed loop step, force one final wrap-up call
      // with tool_choice: 'none' so the visitor sees the structural cap in action.
      if (step === maxSteps) {
        if (signal?.aborted) return { ok: false, status: 499, aborted: true };
        stopReason = 'step_cap';
        finalToolChoice = 'none';
        const wrapStep = maxSteps + 1;
        emit({
          type: 'step_start',
          step: wrapStep,
          maxSteps,
          messageCount: messages.length,
          forcedWrapUp: true,
        });

        const wrapMessages = [
          ...messages,
          {
            role: 'system',
            content: `The server stopped the tool loop after ${maxSteps} step${maxSteps === 1 ? '' : 's'} (tool_choice is now "none"). Write your best concise answer using only the tool results already gathered, and note anything you did not get to check.`,
          },
        ];

        const wrapStarted = Date.now();
        const wrapResp = await createCompletion({
          model,
          messages: wrapMessages,
          tools: AGENT_TOOL_SCHEMAS,
          tool_choice: 'none',
          temperature: 0.2,
          max_tokens: 450,
        }, { signal });

        if (signal?.aborted) return { ok: false, status: 499, aborted: true };

        if (wrapResp?.model) servedModel = wrapResp.model;
        if (wrapResp?.usage) rawUsages.push(wrapResp.usage);

        finalAnswer = (wrapResp?.choices?.[0]?.message?.content || '').trim()
          || 'Reached the step limit before producing a final answer.';

        emit({
          type: 'step_model',
          step: wrapStep,
          durationMs: Date.now() - wrapStarted,
          usage: wrapResp?.usage ?? null,
          decision: 'answer',
          forcedWrapUp: true,
          assistantNote: '',
          toolCalls: [],
        });
        emit({
          type: 'answer',
          step: wrapStep,
          text: finalAnswer,
          truncatedByCap: true,
        });

        // Replace messages snapshot for echo with wrapMessages so RequestEcho is exact.
        messages.splice(0, messages.length, ...wrapMessages);
      }
    }

    const totalMs = Date.now() - startedAt;
    const usage = buildUsage(rawUsages, servedModel, null, true);

    emit({
      type: 'done',
      model: servedModel,
      stopReason,
      totalSteps,
      totalToolCalls,
      totalMs,
      usage,
      echoedMessages: messages,
      echoedTools: AGENT_TOOL_SCHEMAS,
      echoedToolChoice: finalToolChoice,
    });

    return { ok: true, status: 200, stopReason, totalSteps, totalToolCalls };
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') {
      return { ok: false, status: 499, aborted: true };
    }
    const message = 'The agent loop did not finish. Try again.';
    emit({ type: 'error', message });
    return { ok: false, status: 500, error: message };
  }
}
