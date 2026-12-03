// The write-up is markdown. Every number in it has to appear in the
// sandbox JSON (allowing standard rounding of decimals and % scaling of
// 0-1 ratios) or already be stated in the user's question (for example
// "Exclude week 8" or "per 100 tickets"). If the model adds a count that
// neither the run nor the question named, our server replaces the draft
// with a table built only from that JSON.

// A leading minus sign only counts when not preceded by a digit or letter,
// so ISO dates ("2026-09-18") and ranges ("weeks 7-9") extract positive
// components instead of negative numbers like -18 or -9.
const NUMBER = /(?<![\dA-Za-z])-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?|\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\d+(?:\.\d+)?%?/g;
const INT_RANGE = /\b(\d+)\s*[-–—]\s*(\d+)\b/g;

export const NARRATIVE_SYSTEM = [
  'You explain a count that already ran.',
  'Answer the question directly in your first sentence using the actual numbers in the JSON — judge trends and comparisons from the counts, averages, and changes themselves, never blindly trusting a boolean flag that contradicts the numbers.',
  'If the JSON indicates the table lacks the requested cause, column, or current/future date, say plainly in the first sentence that the table cannot answer that, then summarize the closest numbers it does have.',
  'Write short markdown: two or three sentences, then one markdown table.',
  'Use only numbers that appear in the JSON result (or numbers already stated in the question). Do not do new arithmetic or invent a count, a week, a percent, or a date.',
  'If the JSON does not say it, leave it out.',
  'Plain words. This is a lesson, not a prize.',
].join(' ');

function parseNumberTokens(text) {
  const tokens = [];
  for (const match of String(text ?? '').matchAll(NUMBER)) {
    const raw = match[0];
    const isPercent = raw.endsWith('%');
    const clean = (isPercent ? raw.slice(0, -1) : raw).replace(/,/g, '');
    const value = Number(clean);
    if (!Number.isFinite(value)) continue;
    const dot = clean.indexOf('.');
    const decimals = dot >= 0 ? clean.length - dot - 1 : 0;
    tokens.push({ raw, value, decimals, isPercent });
  }
  return tokens;
}

export function numberValues(text) {
  return parseNumberTokens(text).map((token) => token.value);
}

function questionNumberSet(context) {
  const set = new Set();
  const texts = [];
  if (typeof context === 'string') {
    texts.push(context);
  } else if (context && typeof context === 'object') {
    if (typeof context.question === 'string') texts.push(context.question);
    if (Array.isArray(context.priorQuestions)) {
      for (const q of context.priorQuestions) {
        if (typeof q === 'string') texts.push(q);
      }
    }
  }
  for (const text of texts) {
    for (const value of numberValues(text)) set.add(value);
    for (const match of text.matchAll(INT_RANGE)) {
      const start = Number(match[1]);
      const end = Number(match[2]);
      const span = end - start;
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && span > 0 && span <= 10) {
        for (let offset = 0; offset <= span; offset += 1) {
          set.add(start + offset);
        }
      }
    }
  }
  return set;
}

function stripOrderedListMarkers(markdown) {
  return String(markdown ?? '').replace(/^(\s*)\d+\.\s+/gm, '$1');
}

function roundsTo(source, target, decimals) {
  const halfStep = 0.5 * 10 ** (-decimals) + 1e-9;
  return Math.abs(source - target) <= halfStep;
}

function matchesAllowed(token, exactSet, allowedValues, questionSet) {
  if (exactSet.has(token.value)) return true;
  if (token.value >= 0 && exactSet.has(-token.value)) return true;
  if (questionSet.has(token.value)) return true;
  for (const allowed of allowedValues) {
    const candidates = token.value >= 0 && allowed < 0 ? [allowed, Math.abs(allowed)] : [allowed];
    for (const candidate of candidates) {
      // Allow standard rounding when the sandbox returned a fractional number.
      if (!Number.isInteger(candidate) && roundsTo(candidate, token.value, token.decimals)) {
        return true;
      }
      // Allow ratio values (e.g., 0.142857 -> 14.3%, -0.25 -> 25%, 1.5 -> 150%) as percents.
      if (token.isPercent && Math.abs(candidate) <= 10) {
        if (roundsTo(candidate * 100, token.value, token.decimals)) return true;
      }
    }
  }
  return false;
}

export function ungroundedNumbers(markdown, output, context = null) {
  const allowedValues = numberValues(JSON.stringify(output));
  const exactSet = new Set(allowedValues);
  const questionSet = questionNumberSet(context);
  const bad = [];
  for (const token of parseNumberTokens(stripOrderedListMarkers(markdown))) {
    if (!matchesAllowed(token, exactSet, allowedValues, questionSet) && !bad.includes(token.raw)) {
      bad.push(token.raw);
    }
  }
  return bad;
}

export function narrativeUsesOnlyRunNumbers(markdown, output, context = null) {
  return ungroundedNumbers(markdown, output, context).length === 0;
}

function labelKey(key) {
  const text = String(key)
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function isPrimitive(value) {
  return value == null || typeof value !== 'object';
}

function escapeCell(value) {
  if (value == null) return '';
  if (Array.isArray(value) && value.every(isPrimitive)) {
    return value.map((item) => escapeCell(item)).join(', ');
  }
  if (typeof value === 'object') {
    return JSON.stringify(value).replace(/\|/g, '/').replace(/\n/g, ' ');
  }
  return String(value).replace(/\|/g, '/').replace(/\n/g, ' ');
}

function tableFromRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  if (!rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) return '';
  const headers = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!headers.includes(key)) headers.push(key);
    }
  }
  if (!headers.length) return '';
  const lines = [
    `| ${headers.map(labelKey).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows.slice(0, 16)) {
    lines.push(`| ${headers.map((key) => escapeCell(row[key] ?? '')).join(' | ')} |`);
  }
  if (rows.length > 16) {
    lines.push('', `Showing 16 of ${rows.length} rows — full JSON is in stage 2.`);
  }
  return lines.join('\n');
}

function tableFromRecord(record) {
  const entries = Object.entries(record);
  if (!entries.length) return '';
  // Map of key -> plain object becomes a multi-column table.
  if (entries.every(([, val]) => val && typeof val === 'object' && !Array.isArray(val))) {
    const rows = entries.map(([key, val]) => ({ item: key, ...val }));
    return tableFromRows(rows);
  }
  // Map of key -> scalar or primitive array becomes a 2-column table.
  const lines = ['| Item | Value |', '| --- | --- |'];
  for (const [key, val] of entries.slice(0, 16)) {
    lines.push(`| ${escapeCell(key)} | ${escapeCell(val)} |`);
  }
  if (entries.length > 16) {
    lines.push('', `Showing 16 of ${entries.length} entries — full JSON is in stage 2.`);
  }
  return lines.join('\n');
}

export function fallbackMarkdown(output) {
  if (Array.isArray(output)) {
    const table = tableFromRows(output);
    return table ? `Counted from the run.\n\n${table}` : `The run returned ${escapeCell(output).slice(0, 2000)}`;
  }
  if (!output || typeof output !== 'object') {
    return `The run returned ${JSON.stringify(output)}`;
  }
  const lines = ['Counted from the run.', ''];
  const scalars = [];
  const tables = [];
  for (const [key, value] of Object.entries(output)) {
    if (Array.isArray(value)) {
      const table = tableFromRows(value);
      if (table) {
        tables.push({ key, table });
      } else {
        scalars.push([key, value]);
      }
    } else if (isPrimitive(value)) {
      scalars.push([key, value]);
    } else {
      const table = tableFromRecord(value);
      if (table) tables.push({ key, table });
    }
  }
  if (scalars.length) {
    lines.push('| What | Count |', '| --- | --- |');
    for (const [key, value] of scalars) lines.push(`| ${labelKey(key)} | ${escapeCell(value)} |`);
    lines.push('');
  }
  for (const table of tables) {
    lines.push(`### ${labelKey(table.key)}`, '', table.table, '');
  }
  if (!scalars.length && !tables.length) {
    lines.push(JSON.stringify(output).slice(0, 4000));
  }
  return lines.join('\n').trim();
}

export function markdownFromRun(draft, output, context = null) {
  const text = String(draft ?? '').trim();
  if (text) {
    const bad = ungroundedNumbers(text, output, context);
    if (bad.length === 0) {
      return { markdown: text, source: 'model', ungrounded: [] };
    }
    return { markdown: fallbackMarkdown(output), source: 'run', ungrounded: bad };
  }
  return { markdown: fallbackMarkdown(output), source: 'run', ungrounded: [] };
}

export function buildNarrativeMessages({ question, output, priorQuestions = [] }) {
  const payload = { question, result: output };
  if (Array.isArray(priorQuestions) && priorQuestions.length > 0) {
    payload.priorQuestions = priorQuestions;
  }
  return [
    { role: 'system', content: NARRATIVE_SYSTEM },
    {
      role: 'user',
      content: JSON.stringify(payload),
    },
  ];
}

export function markdownBlocks(source) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (line.trim().startsWith('|') && lines[index + 1] && /\|\s*-{3,}/.test(lines[index + 1])) {
      const header = splitRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      blocks.push({ type: 'h', text: line.replace(/^#{1,3}\s+/, '') });
      index += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^[-*]\s+/, ''));
        index += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\d+\.\s+/, ''));
        index += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }
    const paragraph = [line.trim()];
    index += 1;
    while (
      index < lines.length
      && lines[index].trim()
      && !lines[index].trim().startsWith('|')
      && !/^#{1,3}\s+/.test(lines[index])
      && !/^[-*]\s+/.test(lines[index])
      && !/^\d+\.\s+/.test(lines[index])
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ type: 'p', text: paragraph.join(' ') });
  }
  return blocks;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}
