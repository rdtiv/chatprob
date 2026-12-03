// Plain-English summaries and structured display formatters for Agent tool
// calls and loop steps. Keeps the default trace approachable for learners
// while letting them click any step to inspect formatted inputs, structured
// server outputs, and (optionally) the raw JSON wire payload.

import { dataRows } from './callLab.js';
import { placeMismatch } from './place.js';

const POLICY_LABELS = {
  refund: 'Refund policy',
  replacement: 'Replacement policy',
  duplicate_charge: 'Duplicate charge policy',
  shipping_delay: 'Shipping delay policy',
};

export function describeToolAction(name, parsedArgs) {
  const args = parsedArgs && typeof parsedArgs === 'object' ? parsedArgs : {};
  switch (name) {
    case 'lookup_account':
      return args.query ? `Look up account "${args.query}"` : 'Look up customer account';
    case 'lookup_order':
      return args.order_id ? `Inspect order ${args.order_id}` : 'Inspect order details';
    case 'check_rma_log':
      return args.part_id ? `Check returns log for ${args.part_id}` : 'Check the returns log';
    case 'lookup_policy':
      return args.topic
        ? `Read ${POLICY_LABELS[args.topic] || `${args.topic} policy`}`
        : 'Read company policy';
    case 'calculate':
      return args.expression ? `Calculate ${args.expression}` : 'Run calculator';
    case 'get_weather':
      return args.location ? `Check weather in ${args.location}` : 'Check live weather';
    default:
      return name ? `Call ${name}` : 'Call tool';
  }
}

const NO_WEATHER_KEY = /WEATHER_API_KEY is not set/;
const BAD_WEATHER_KEY = /Weather API returned (?:401|403)\b|API key (?:is invalid|has been disabled|not provided)|rejected (?:this|our) server/i;

export function describeToolOutcome(name, result, ok) {
  if (!result || typeof result !== 'object') {
    return ok ? 'Returned data' : 'Tool returned an error';
  }
  if (!ok || result.error) {
    // The name of a setting means nothing to a learner. The card below still
    // shows the error as the model was handed it (with provider auth errors
    // translated to plain words).
    const rawError = String(result.error ?? '');
    if (NO_WEATHER_KEY.test(rawError)) {
      return 'Our server has no key for the weather API, so it made no API call';
    }
    if (name === 'get_weather' && BAD_WEATHER_KEY.test(rawError)) {
      return 'The weather service rejected our server’s API key';
    }
    return result.error || 'Tool did not succeed';
  }

  switch (name) {
    case 'lookup_account': {
      const orders = Array.isArray(result.recentOrderIds) ? result.recentOrderIds : [];
      const orderText = orders.length
        ? `${orders.length === 1 ? 'order' : 'orders'} ${orders.join(', ')}`
        : 'no recent orders';
      return `Found ${result.name || result.accountId} (${result.accountId}, ${result.plan || 'standard'} plan) · ${orderText}`;
    }
    case 'lookup_order': {
      const items = Array.isArray(result.items) ? result.items : [];
      const parts = items.map((i) => `${i.partId} ×${i.qty}`).join(', ');
      const status = String(result.status || '').replace(/_/g, ' ');
      return `${result.orderId || 'Order'} · ${status}${parts ? ` · ${parts}` : ''}`;
    }
    case 'check_rma_log': {
      const defect = result.knownDefectBatch
        ? `Known defect batch ${result.knownDefectBatch}`
        : 'No active defect batch';
      const stock = result.replacementInStock
        ? `in stock (${result.remakeLeadDays}d lead)`
        : `out of stock (${result.remakeLeadDays}d remake)`;
      return `${defect} · ${result.recentReturnsLast30Days ?? 0} returns/30d · ${stock}`;
    }
    case 'lookup_policy': {
      const count = Array.isArray(result.rules) ? result.rules.length : 0;
      return `${result.title || 'Company policy'} · ${count} ${count === 1 ? 'rule' : 'rules'}`;
    }
    case 'calculate': {
      const val = result.rounded ?? result.result;
      return `${result.expression} = ${val}`;
    }
    case 'get_weather': {
      const temp = result.temp_f ?? result.tempF ?? result.temperature;
      if (temp != null) {
        const unit = result.temp_f != null || result.tempF != null ? '°F' : '°';
        const cond = result.condition || result.description || '';
        return `${result.location || 'Location'}: ${temp}${unit}${cond ? ` · ${cond}` : ''}`;
      }
      if (result.note || result.summary) return result.note || result.summary;
      return `Weather data returned for ${result.location || 'location'}`;
    }
    default:
      return 'Our server returned data';
  }
}

export function describeStepHeadline(step) {
  if (!step) return '';
  if (step.forcedWrapUp) {
    return step.status === 'thinking'
      ? 'Wrapping up at the step limit'
      : 'Step limit reached. Summed up the facts so far';
  }
  if (step.status === 'thinking') {
    return step.step === 1
      ? 'Reading your goal and choosing first tools…'
      : 'Reading new tool results and deciding next step…';
  }
  if (step.decision === 'answer') {
    return 'Had enough facts and wrote the final answer';
  }
  const calls = Array.isArray(step.toolCalls) ? step.toolCalls : [];
  if (calls.length === 1) {
    return describeToolAction(calls[0].name, calls[0].parsedArgs);
  }
  if (calls.length > 1) {
    const first = describeToolAction(calls[0].name, calls[0].parsedArgs);
    return `${first} + ${calls.length - 1} more ${calls.length - 1 === 1 ? 'tool' : 'tools'}`;
  }
  return `Step ${step.step}`;
}

export function describeStepSubline(step) {
  if (!step) return '';
  if (step.status === 'thinking') {
    return step.forcedWrapUp
      ? 'Our server turned tools off (tool_choice: "none") so the loop stops cleanly.'
      : `Sent ${step.messageCount} messages to the model.`;
  }
  if (step.decision === 'answer') {
    return step.forcedWrapUp
      ? 'Our server asked for a final answer at the step limit.'
      : 'The model replied in plain text with no tool calls, which ends the loop.';
  }
  const calls = Array.isArray(step.toolCalls) ? step.toolCalls : [];
  const running = calls.filter((c) => c.status === 'running');
  if (running.length > 0) {
    return `Running ${running.map((c) => c.name).join(', ')} on our server…`;
  }
  if (calls.length === 1) {
    return describeToolOutcome(calls[0].name, calls[0].result, calls[0].ok);
  }
  if (calls.length > 1) {
    const okCount = calls.filter((c) => c.ok).length;
    const errCount = calls.length - okCount;
    const parts = [`Our server ran ${calls.length} tools at once`];
    if (errCount > 0) parts.push(`${errCount} returned an error`);
    else parts.push('all returned data');
    return parts.join(' · ');
  }
  return '';
}

export function describeStepBarLabel(step) {
  if (!step) return '';
  if (step.forcedWrapUp) return 'Limit reached';
  if (step.decision === 'answer') return `Step ${step.step} · Answer`;
  const calls = Array.isArray(step.toolCalls) ? step.toolCalls : [];
  if (calls.length === 1) {
    const shortMap = {
      lookup_account: 'Account',
      lookup_order: 'Order',
      check_rma_log: 'Returns log',
      lookup_policy: 'Policy',
      calculate: 'Calculate',
      get_weather: 'Weather',
    };
    return `Step ${step.step} · ${shortMap[calls[0].name] || calls[0].name}`;
  }
  if (calls.length > 1) return `Step ${step.step} · ${calls.length} tools`;
  return `Step ${step.step}`;
}

function formatMoney(value) {
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : String(value ?? '—');
}

// Convert a tool result object into readable structured sections for the
// expanded trace inspector, avoiding raw JSON walls unless requested.
// The weather tool is the one tool that leaves our server, so it is the one
// that can fail for reasons a learner did not cause. The error is shown as
// the model was handed it; this line says in plain words what it means.
export function weatherErrorNote(name, error) {
  if (name !== 'get_weather') return null;
  const raw = String(error ?? '');
  if (NO_WEATHER_KEY.test(raw)) {
    return 'Our server has no key for the weather API, so it made no API call. This is a setup problem on our side. The model was handed this error, unedited, and has to answer from that.';
  }
  if (BAD_WEATHER_KEY.test(raw)) {
    return 'The weather service rejected our server’s API key. This is a setup problem on our side. The model was told the lookup failed and has to answer from that.';
  }
  return 'The weather lookup did not succeed. The model was handed this error, unedited, and has to answer from that.';
}

export function formatToolResultView(name, result, ok) {
  if (!result || typeof result !== 'object') {
    return {
      fields: [{ label: 'Result', value: String(result ?? 'Empty') }],
      lists: [],
      note: null,
    };
  }

  if (!ok || result.error) {
    const rawError = String(result.error || 'Tool execution failed');
    const displayError = name === 'get_weather' && BAD_WEATHER_KEY.test(rawError)
      ? 'The weather service rejected our server’s API key.'
      : rawError;
    const fields = [{ label: 'Error', value: displayError }];
    const hints = result.knownAccountsHint || result.knownOrdersHint || result.knownPartsHint || result.validTopics;
    if (Array.isArray(hints) && hints.length > 0) {
      fields.push({ label: 'Available on server', value: hints.join(', ') });
    }
    return { fields, lists: [], note: weatherErrorNote(name, result.error) };
  }

  if (name === 'lookup_account') {
    const fields = [
      { label: 'Account', value: `${result.name} (${result.accountId})` },
      { label: 'Plan & status', value: `${result.plan} · ${result.status} · ${result.tenureMonths} mo` },
      { label: 'Recent orders', value: Array.isArray(result.recentOrderIds) && result.recentOrderIds.length ? result.recentOrderIds.join(', ') : 'None' },
      { label: 'Open tickets', value: String(result.openTicketCount ?? 0) },
    ];
    const billing = Array.isArray(result.lastBillingEvents)
      ? result.lastBillingEvents.map((ev) => `${ev.date} · ${formatMoney(ev.amountUsd)} (${ev.type}) — ${ev.note}`)
      : [];
    return {
      fields,
      lists: billing.length ? [{ title: 'Recent billing events', items: billing }] : [],
      note: null,
    };
  }

  if (name === 'lookup_order') {
    const fields = [
      { label: 'Order ID', value: result.orderId },
      { label: 'Status', value: String(result.status || '').replace(/_/g, ' ') },
      { label: 'Carrier & destination', value: `${result.carrier || '—'} → ${result.destinationCity || '—'}` },
      { label: 'Dates', value: `Ordered ${result.orderDate} · ${result.deliveredDate ? `Delivered ${result.deliveredDate}` : 'Not yet delivered'}` },
    ];
    const items = Array.isArray(result.items)
      ? result.items.map((item) => `${item.partId} — ${item.partName} · qty ${item.qty} @ ${formatMoney(item.unitPriceUsd)}`)
      : [];
    return {
      fields,
      lists: items.length ? [{ title: 'Items in order', items }] : [],
      note: result.trackingNote || null,
    };
  }

  if (name === 'check_rma_log') {
    return {
      fields: [
        { label: 'Part', value: `${result.partId} — ${result.partName}` },
        { label: '30-day returns', value: String(result.recentReturnsLast30Days ?? 0) },
        { label: 'Defect batch', value: result.knownDefectBatch || 'None detected' },
        {
          label: 'Replacement & lead time',
          value: `${result.replacementInStock ? 'In stock' : 'Out of stock'} · ${result.remakeLeadDays} business days`,
        },
      ],
      lists: [],
      note: [result.defectSummary, result.recommendedAction].filter(Boolean).join(' '),
    };
  }

  if (name === 'lookup_policy') {
    return {
      fields: [{ label: 'Policy', value: result.title || result.topic }],
      lists: Array.isArray(result.rules) && result.rules.length
        ? [{ title: 'Official rules', items: result.rules }]
        : [],
      note: null,
    };
  }

  if (name === 'calculate') {
    return {
      fields: [
        { label: 'Expression', value: result.expression },
        { label: 'Exact result', value: String(result.result) },
        ...(result.rounded !== result.result ? [{ label: 'Rounded (2 dec)', value: String(result.rounded) }] : []),
      ],
      lists: [],
      note: null,
    };
  }

  // The weather reads the way it does in the Call lab: the same labels for
  // the same fields, so the learner meets one thing twice, not two things.
  if (name === 'get_weather') {
    const rows = dataRows('weather', result);
    if (rows.length > 0) {
      // The model picked the place. When the weather service answered for a
      // different one, the card says which was asked for and which answered.
      const matched = placeMismatch(result.requested_location, result);
      const real = 'Real weather, read just now. Every other record in this lab is made up.';
      return {
        fields: matched ? [{ label: 'Asked for', value: String(result.requested_location).trim() }, ...rows] : rows,
        lists: [],
        note: matched
          ? `The model asked for “${String(result.requested_location).trim()}”. The weather service matched that to ${matched}, so this is that place’s weather. ${real}`
          : real,
      };
    }
  }

  // Generic clean key-value fallback (works for any future tool).
  const fields = Object.entries(result)
    .filter(([, val]) => val != null && typeof val !== 'object')
    .slice(0, 8)
    .map(([key, val]) => ({
      label: key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' '),
      value: String(val),
    }));
  return { fields, lists: [], note: null };
}

export function formatArgsPairs(parsedArgs, rawArgs) {
  if (parsedArgs && typeof parsedArgs === 'object') {
    const entries = Object.entries(parsedArgs);
    if (entries.length > 0) {
      return entries.map(([key, val]) => ({
        key,
        value: typeof val === 'string' ? val : JSON.stringify(val),
      }));
    }
  }
  if (rawArgs && rawArgs !== '{}') {
    return [{ key: 'input', value: String(rawArgs) }];
  }
  return [];
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line) {
  if (!line || !line.includes('|')) return false;
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function nextNonBlankIndex(lines, fromIndex) {
  for (let i = fromIndex; i < lines.length; i += 1) {
    if (lines[i].trim() !== '') return i;
  }
  return -1;
}

/**
 * Parse a safe subset of inline Markdown into structured tokens:
 * code (`...`), links ([label](https://...)), bold (**...**),
 * italic (*...*), and plain text.
 */
export function parseInlineMarkdown(input) {
  const text = String(input ?? '');
  if (!text) return [];
  if (text.length > 4000) return [{ type: 'text', value: text }];

  const tokens = [];
  const pattern =
    /(`[^`\n]+`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+?)\*\*|(?<![\w*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\w*]))/g;

  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (match[2] != null && match[3] != null) {
      tokens.push({ type: 'link', label: match[2], href: match[3] });
    } else if (match[4] != null) {
      tokens.push({ type: 'strong', value: match[4] });
    } else if (match[5] != null) {
      tokens.push({ type: 'em', value: match[5] });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Parse Markdown returned in an Agent final answer into renderable blocks:
 * headings, ordered/unordered lists (including loose lists separated by blank lines),
 * tables, fenced code blocks, blockquotes, horizontal rules, and paragraphs.
 */
export function parseAnswerMarkdown(markdown) {
  const normalized = String(markdown ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (/^```/.test(trimmed)) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, text: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(trimmed);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n') });
      continue;
    }

    // Ordered list (handles loose blank lines between items and continuation lines)
    const olStart = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
    if (olStart) {
      const start = Number(olStart[1]) || 1;
      const items = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        const itemMatch = cur.match(/^(\d+)[.)]\s+(.*)$/);
        if (itemMatch) {
          let itemText = itemMatch[2];
          i += 1;
          while (i < lines.length) {
            const nextRaw = lines[i];
            const nextTrim = nextRaw.trim();
            if (!nextTrim) break;
            if (
              /^(\d+)[.)]\s+/.test(nextTrim) ||
              /^[-*•]\s+/.test(nextTrim) ||
              /^#{1,6}\s+/.test(nextTrim) ||
              /^```/.test(nextTrim) ||
              /^>\s?/.test(nextTrim)
            ) {
              break;
            }
            itemText += `\n${nextTrim}`;
            i += 1;
          }
          items.push(itemText);
          // Stay in the same <ol> across tight lines or blank lines if the next non-blank line continues the list
          if (i < lines.length && lines[i].trim() === '') {
            const peek = nextNonBlankIndex(lines, i + 1);
            if (peek !== -1 && /^(\d+)[.)]\s+/.test(lines[peek].trim())) {
              i = peek;
              continue;
            }
            break;
          }
          continue;
        }
        break;
      }
      blocks.push({ type: 'ol', start, items });
      continue;
    }

    // Unordered list (handles tight and loose blank lines between items)
    const ulStart = trimmed.match(/^[-*•]\s+(.*)$/);
    if (ulStart) {
      const items = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        const itemMatch = cur.match(/^[-*•]\s+(.*)$/);
        if (itemMatch) {
          let itemText = itemMatch[1];
          i += 1;
          while (i < lines.length) {
            const nextTrim = lines[i].trim();
            if (!nextTrim) break;
            if (
              /^[-*•]\s+/.test(nextTrim) ||
              /^(\d+)[.)]\s+/.test(nextTrim) ||
              /^#{1,6}\s+/.test(nextTrim) ||
              /^```/.test(nextTrim) ||
              /^>\s?/.test(nextTrim)
            ) {
              break;
            }
            itemText += `\n${nextTrim}`;
            i += 1;
          }
          items.push(itemText);
          if (i < lines.length && lines[i].trim() === '') {
            const peek = nextNonBlankIndex(lines, i + 1);
            if (peek !== -1 && /^[-*•]\s+/.test(lines[peek].trim())) {
              i = peek;
              continue;
            }
            break;
          }
          continue;
        }
        break;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Paragraph: collect contiguous normal lines
    const paraLines = [];
    while (i < lines.length) {
      const curTrim = lines[i].trim();
      if (!curTrim) break;
      if (
        paraLines.length > 0 &&
        (/^#{1,6}\s+/.test(curTrim) ||
          /^```/.test(curTrim) ||
          /^(?:-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
          /^>\s?/.test(curTrim) ||
          /^(\d+)[.)]\s+/.test(curTrim) ||
          /^[-*•]\s+/.test(curTrim) ||
          (curTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}
