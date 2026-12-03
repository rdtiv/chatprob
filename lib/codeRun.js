// One Code-tab turn. The browser may send a dataset id, a question, and
// earlier turns. It may not send rows. The model writes TypeScript. The
// sandbox runs it on the saved table. The markdown is allowed to use
// only numbers that run returned.

import { getDataset } from './codeDatasets.js';
import { loadTable } from './codeAnalysis/loadTables.js';
import { extractTypeScript, runInSandbox } from './codeSandbox.js';
import { buildNarrativeMessages, markdownFromRun } from './codeMarkdown.js';
import { buildUsage } from './usage.js';

export const UNKNOWN_DATASET_ERROR = 'That table is not on this page.';

export const ROWS_REJECTED_ERROR = 'The table stays on the server. Send the question, not the rows.';

export const QUESTION_ERROR = 'Ask about this table in a sentence or two.';

const ALLOWED_KEYS = new Set(['datasetId', 'message', 'history']);
const MAX_MESSAGE = 2000;
const MAX_HISTORY = 8;
const MAX_HISTORY_TEXT = 4000;

export const CODE_SYSTEM = [
  'You write one TypeScript function for a teaching page.',
  'A constant array is already in scope. Do not import it, fetch, read files, or use the network.',
  'Do not use export or import.',
  'Do not mention process, require, fetch, or fs, even in a comment.',
  'Each object is one row. Cells are strings, so convert with Number before you add or compare.',
  'Neighboring rows are not a time series. Group by the fields the question needs, then compare those groups.',
  'Group dynamically by the actual column values in the data, or filter using exact strings from the listed category values — never guess a label like "new" that is not listed.',
  'When a table has a count or quantity column, sum that column instead of counting rows.',
  'When a cohort starting-size column (such as started) repeats on every tenure row of the same cohort, compute monthly rates per tenure month or count each cohort’s started total once — never sum repeated cohort sizes across multiple tenure months as total people started.',
  'For rates, shares, or per-100 metrics across groups, sum the numerator and denominator first before dividing, and round decimals to 1 or 2 places.',
  'For trends over time, compute real summary stats (first and last values, net change, early-half vs late-half average, and linear slope per period) — never test strict step-by-step monotonicity where one dip marks an upward trend as false.',
  'Return concrete numbers (totals, averages, rates, changes, min/max) alongside the grouped rows rather than bare true/false verdict flags.',
  'If the question asks for something not in the listed fields (such as a root cause, a supplier, or a live/future date beyond the last row), return the closest facts the table has plus a short note stating what the table does not contain.',
  'A follow-up is still those same rows. Use only the listed fields. Earlier JSON is a previous count, not a new column.',
  'Count from that constant. Do not paste totals you did not count.',
  'Return the groups you counted, not only a single winner.',
  'Write lightly commented TypeScript in one fenced ts block:',
  'function analyze(): Record<string, unknown> {',
  '  return { /* numbers, strings, arrays, and plain objects */ };',
  '}',
  'The return value is plain JSON data. No functions and no class instances.',
].join('\n');

function distinctCategories(rows, fields) {
  const categories = {};
  for (const field of fields) {
    const seen = new Set();
    let allNumeric = true;
    for (const row of rows) {
      const raw = String(row?.[field] ?? '').trim();
      if (!raw) continue;
      seen.add(raw);
      if (seen.size > 12) break;
      if (!Number.isFinite(Number(raw))) allNumeric = false;
    }
    if (!allNumeric && seen.size >= 1 && seen.size <= 12) {
      categories[field] = [...seen];
    }
  }
  return categories;
}

function shapeOf(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const first = list[0] && typeof list[0] === 'object' ? list[0] : null;
  const fields = first ? Object.keys(first) : [];
  return {
    rowCount: list.length,
    fields,
    categories: distinctCategories(list, fields),
    sample: list.slice(0, 4),
  };
}

export function normalizeHistory(history) {
  if (history == null) return { ok: true, history: [] };
  if (!Array.isArray(history)) return { ok: false, error: ROWS_REJECTED_ERROR };
  if (history.length > MAX_HISTORY) return { ok: false, error: 'That thread is too long. Reset and start again.' };
  const next = [];
  for (const item of history) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, error: ROWS_REJECTED_ERROR };
    if (item.role !== 'user' && item.role !== 'assistant') return { ok: false, error: ROWS_REJECTED_ERROR };
    if (typeof item.content !== 'string') return { ok: false, error: ROWS_REJECTED_ERROR };
    next.push({ role: item.role, content: item.content.slice(0, MAX_HISTORY_TEXT) });
  }
  return { ok: true, history: next };
}

export function resolveCodeTable(datasetId, { readTable = loadTable } = {}) {
  const dataset = getDataset(datasetId);
  if (!dataset) return { ok: false, status: 400, error: UNKNOWN_DATASET_ERROR };
  const table = readTable(dataset.id);
  if (!table || !Array.isArray(table.rows)) {
    return { ok: false, status: 404, error: UNKNOWN_DATASET_ERROR };
  }
  const fields = table.rows[0] ? Object.keys(table.rows[0]) : dataset.fields;
  return {
    ok: true,
    status: 200,
    datasetId: dataset.id,
    constant: dataset.constant,
    file: dataset.file,
    fields,
    rowCount: table.rows.length,
    sampleSize: Array.isArray(dataset.sample) ? dataset.sample.length : 4,
    rows: table.rows,
  };
}

export function resolveCodeRequest(body) {
  if (typeof body !== 'object' || body == null || Array.isArray(body)) {
    return { ok: false, error: ROWS_REJECTED_ERROR };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_KEYS.has(key)) return { ok: false, error: ROWS_REJECTED_ERROR };
  }
  const dataset = getDataset(body.datasetId);
  if (!dataset) return { ok: false, error: UNKNOWN_DATASET_ERROR };
  if (typeof body.message !== 'string') return { ok: false, error: QUESTION_ERROR };
  const message = body.message.trim();
  if (!message || message.length > MAX_MESSAGE) return { ok: false, error: QUESTION_ERROR };
  const history = normalizeHistory(body.history);
  if (!history.ok) return history;
  return {
    ok: true,
    datasetId: dataset.id,
    constant: dataset.constant,
    message,
    history: history.history,
  };
}

export function buildCodeMessages({ constant, rows, message, history }) {
  const shape = shapeOf(rows);
  const categoryLine = Object.keys(shape.categories).length
    ? `Category values: ${JSON.stringify(shape.categories)}`
    : null;
  const brief = [
    `The constant \`${constant}\` is already in scope. It has ${shape.rowCount} objects.`,
    `Fields: ${shape.fields.join(', ') || 'unknown'}.`,
    ...(categoryLine ? [categoryLine] : []),
    `First rows, so you can see the grain: ${JSON.stringify(shape.sample)}`,
    `Question: ${message}`,
  ].join('\n');
  return [
    { role: 'system', content: `${CODE_SYSTEM}\nThe constant name is ${constant}.` },
    ...history,
    { role: 'user', content: brief },
  ];
}

function aborted(signal) {
  return Boolean(signal?.aborted);
}

// Streams one turn. `streamText` yields pieces of one model reply.
// Order: code deltas, running, result, markdown deltas, done.
// An abort stops the generator and sends nothing further.
export async function streamCodeTurn(body, { emit, streamText, readTable = loadTable, signal, model: defaultModel = null } = {}) {
  const resolved = resolveCodeRequest(body);
  if (!resolved.ok) return { status: 400, error: resolved.error };
  if (typeof streamText !== 'function' || typeof emit !== 'function') {
    return { status: 500, error: 'OPENAI_API_KEY is not set' };
  }

  const table = readTable(resolved.datasetId);
  if (!table?.rows) return { status: 400, error: UNKNOWN_DATASET_ERROR };

  const send = (event) => {
    if (aborted(signal)) return;
    emit(event);
  };

  const turnStart = performance.now();
  const rawUsages = [];
  let reportedModel = defaultModel || null;
  const onMeta = (meta) => {
    if (!meta || typeof meta !== 'object') return;
    if (meta.model) reportedModel = meta.model;
    if (meta.usage) rawUsages.push(meta.usage);
  };

  const codeMessages = buildCodeMessages({
    constant: resolved.constant,
    rows: table.rows,
    message: resolved.message,
    history: resolved.history,
  });

  const buildDoneMeta = ({ codeMs, sandboxMs = null, narrativeMs = null, narrativeMessages = null, markdownSource = null, ungrounded = [] }) => {
    const totalMs = Math.max(0, Math.round(performance.now() - turnStart));
    const usage = rawUsages.length
      ? buildUsage(rawUsages, reportedModel, { temperature: 0.2 }, false)
      : null;
    const requests = narrativeMessages
      ? { code: codeMessages, narrative: narrativeMessages }
      : { code: codeMessages };
    return {
      ...(markdownSource ? { markdownSource } : {}),
      ...(ungrounded.length ? { ungrounded } : {}),
      ...(reportedModel ? { model: reportedModel } : {}),
      ...(usage ? { usage } : {}),
      timing: { codeMs, sandboxMs, narrativeMs, totalMs },
      requests,
    };
  };

  const codeStart = performance.now();
  let codeRaw = '';
  try {
    for await (const piece of streamText(codeMessages, 1400, signal, onMeta)) {
      if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
      if (!piece) continue;
      codeRaw += piece;
      send({ type: 'code', text: piece });
    }
  } catch (error) {
    if (aborted(signal) || error?.name === 'AbortError') {
      return { status: 200, aborted: true, ...resolved };
    }
    send({ type: 'error', message: 'The model did not answer. Try again.' });
    return { status: 200, ...resolved };
  }
  if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
  const codeMs = Math.max(0, Math.round(performance.now() - codeStart));

  const typescript = extractTypeScript(codeRaw);
  if (!typescript) {
    send({
      type: 'result',
      ok: false,
      error: 'The model did not write a function named analyze.',
      rowCount: table.rows.length,
    });
    send({ type: 'done', ...buildDoneMeta({ codeMs }) });
    return { status: 200, ...resolved };
  }

  send({ type: 'running', rowCount: table.rows.length, codeMs });
  if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
  const sandbox = await runInSandbox(typescript, {
    constantName: resolved.constant,
    rows: table.rows,
  });
  if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
  const sandboxMs = typeof sandbox.elapsedMs === 'number' ? sandbox.elapsedMs : 0;
  if (!sandbox.ok) {
    send({
      type: 'result',
      ok: false,
      error: sandbox.error,
      elapsedMs: sandboxMs,
      rowCount: table.rows.length,
    });
    send({ type: 'done', ...buildDoneMeta({ codeMs, sandboxMs }) });
    return { status: 200, ...resolved };
  }
  send({
    type: 'result',
    ok: true,
    output: sandbox.value,
    elapsedMs: sandboxMs,
    rowCount: table.rows.length,
  });
  if (aborted(signal)) return { status: 200, aborted: true, ...resolved };

  const priorQuestions = resolved.history
    .filter((item) => item.role === 'user')
    .map((item) => item.content);
  const narrativeMessages = buildNarrativeMessages({
    question: resolved.message,
    output: sandbox.value,
    priorQuestions,
  });

  const narrativeStart = performance.now();
  let draft = '';
  try {
    for await (const piece of streamText(narrativeMessages, 800, signal, onMeta)) {
      if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
      if (!piece) continue;
      draft += piece;
      send({ type: 'markdown', text: piece });
    }
  } catch (error) {
    if (aborted(signal) || error?.name === 'AbortError') {
      return { status: 200, aborted: true, ...resolved };
    }
    send({ type: 'error', message: 'The model did not answer. Try again.' });
    return { status: 200, ...resolved };
  }
  if (aborted(signal)) return { status: 200, aborted: true, ...resolved };
  const narrativeMs = Math.max(0, Math.round(performance.now() - narrativeStart));

  const grounded = markdownFromRun(draft, sandbox.value, {
    question: resolved.message,
    priorQuestions,
  });
  if (grounded.source === 'run') {
    send({
      type: 'markdown',
      text: grounded.markdown,
      replace: true,
      ungrounded: grounded.ungrounded,
    });
  }
  send({
    type: 'done',
    ...buildDoneMeta({
      codeMs,
      sandboxMs,
      narrativeMs,
      narrativeMessages,
      markdownSource: grounded.source,
      ungrounded: grounded.ungrounded,
    }),
  });
  return { status: 200, ...resolved };
}

function foldCodeEvents(events) {
  let raw = '';
  let markdown = '';
  let sawMarkdown = false;
  let sandbox = null;
  let markdownSource = null;
  let ungrounded = null;
  let model = null;
  let usage = null;
  let timing = null;
  let requests = null;
  let failed = null;
  for (const event of events) {
    if (event.type === 'code') raw += event.text || '';
    else if (event.type === 'result') {
      sandbox = event.ok
        ? { ok: true, output: event.output, ...(event.elapsedMs != null ? { elapsedMs: event.elapsedMs } : {}) }
        : { ok: false, error: event.error, ...(event.elapsedMs != null ? { elapsedMs: event.elapsedMs } : {}) };
    } else if (event.type === 'markdown') {
      sawMarkdown = true;
      markdown = event.replace ? String(event.text || '') : markdown + (event.text || '');
      if (Array.isArray(event.ungrounded)) ungrounded = event.ungrounded;
    } else if (event.type === 'done') {
      markdownSource = event.markdownSource || null;
      if (Array.isArray(event.ungrounded)) ungrounded = event.ungrounded;
      if (event.model) model = event.model;
      if (event.usage) usage = event.usage;
      if (event.timing) timing = event.timing;
      if (event.requests) requests = event.requests;
    } else if (event.type === 'error') failed = event.message;
  }
  if (failed && !sandbox) {
    return {
      typescript: extractTypeScript(raw),
      sandbox: { ok: false, error: failed },
      markdown: null,
    };
  }
  return {
    typescript: extractTypeScript(raw),
    sandbox: sandbox || { ok: false, error: 'The code did not finish.' },
    markdown: sawMarkdown ? markdown : null,
    ...(markdownSource ? { markdownSource } : {}),
    ...(ungrounded?.length ? { ungrounded } : {}),
    ...(model ? { model } : {}),
    ...(usage ? { usage } : {}),
    ...(timing ? { timing } : {}),
    ...(requests ? { requests } : {}),
  };
}

export async function runCodeTurn(body, options = {}) {
  const { complete, readTable, signal, model } = options;
  let streamText = options.streamText;
  if (typeof streamText !== 'function') {
    if (typeof complete !== 'function') {
      return { status: 500, body: { error: 'OPENAI_API_KEY is not set' } };
    }
    streamText = async function* streamFromComplete(messages, maxTokens, turnSignal) {
      const text = await complete(messages, maxTokens, turnSignal);
      if (text) yield String(text);
    };
  }
  const events = [];
  const outcome = await streamCodeTurn(body, {
    readTable,
    signal,
    model,
    streamText,
    emit: (event) => events.push(event),
  });
  if (outcome.status !== 200) return { status: outcome.status, body: { error: outcome.error } };
  if (outcome.aborted) return { status: 200, body: { aborted: true } };
  return {
    status: 200,
    body: {
      datasetId: outcome.datasetId,
      constant: outcome.constant,
      ...foldCodeEvents(events),
    },
  };
}
