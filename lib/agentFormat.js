// Plain-English summaries and structured display formatters for Agent tool
// calls and loop steps. Keeps the default trace approachable for learners
// while letting them click any step to inspect formatted inputs, structured
// server outputs, and (optionally) the raw JSON wire payload.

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
      return args.part_id ? `Check defect log for ${args.part_id}` : 'Check plant defect log';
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

export function describeToolOutcome(name, result, ok) {
  if (!result || typeof result !== 'object') {
    return ok ? 'Returned data' : 'Tool returned an error';
  }
  if (!ok || result.error) {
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
      if (result.tempF != null || result.temperature != null) {
        const temp = result.tempF ?? result.temperature;
        const cond = result.condition || result.description || '';
        return `${result.location || 'Location'}: ${temp}°${cond ? ` · ${cond}` : ''}`;
      }
      if (result.note || result.summary) return result.note || result.summary;
      return `Weather data returned for ${result.location || 'location'}`;
    }
    default:
      return 'Server returned structured data';
  }
}

export function describeStepHeadline(step) {
  if (!step) return '';
  if (step.forcedWrapUp) {
    return step.status === 'thinking'
      ? 'Wrapping up after step cap'
      : 'Step cap reached — summarized gathered facts';
  }
  if (step.status === 'thinking') {
    return step.step === 1
      ? 'Reading your goal and choosing first tools…'
      : 'Reading new tool results and deciding next step…';
  }
  if (step.decision === 'answer') {
    return 'Had enough facts — wrote the final answer';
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
      ? 'Server disabled tools (tool_choice: "none") so the loop stops cleanly.'
      : `Sent ${step.messageCount} messages to the model.`;
  }
  if (step.decision === 'answer') {
    return step.forcedWrapUp
      ? 'Server forced a final answer at the step cap.'
      : 'Model returned plain text with zero tool calls, ending the loop.';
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
    const parts = [`Server ran ${calls.length} tools in parallel`];
    if (errCount > 0) parts.push(`${errCount} returned an error`);
    else parts.push('all returned data');
    return parts.join(' · ');
  }
  return '';
}

export function describeStepBarLabel(step) {
  if (!step) return '';
  if (step.forcedWrapUp) return 'Cap wrap-up';
  if (step.decision === 'answer') return `Step ${step.step} · Answer`;
  const calls = Array.isArray(step.toolCalls) ? step.toolCalls : [];
  if (calls.length === 1) {
    const shortMap = {
      lookup_account: 'Account',
      lookup_order: 'Order',
      check_rma_log: 'Defect log',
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
export function formatToolResultView(name, result, ok) {
  if (!result || typeof result !== 'object') {
    return {
      fields: [{ label: 'Result', value: String(result ?? 'Empty') }],
      lists: [],
      note: null,
    };
  }

  if (!ok || result.error) {
    const fields = [{ label: 'Error', value: String(result.error || 'Tool execution failed') }];
    const hints = result.knownAccountsHint || result.knownOrdersHint || result.knownPartsHint || result.validTopics;
    if (Array.isArray(hints) && hints.length > 0) {
      fields.push({ label: 'Available on server', value: hints.join(', ') });
    }
    return { fields, lists: [], note: null };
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

  // Generic clean key-value fallback (works for get_weather and any future tool).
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
