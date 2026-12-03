// Weekly support history. Discovers a billing volume jump and whether
// the technical queue's active work time (avg_work_minutes) stays highest.
// Not a queue choice, a severity score, or a refund yes/no.

const QUEUES = ['billing', 'technical', 'account', 'other'];

function num(row, key) {
  const value = Number(row[key]);
  if (!Number.isFinite(value)) {
    throw new Error(`Support table has a bad ${key}`);
  }
  return value;
}

export function analyzeSupportWeeks(rows) {
  const byWeek = new Map();
  for (const row of rows) {
    const week = num(row, 'week');
    if (!byWeek.has(week)) byWeek.set(week, new Map());
    byWeek.get(week).set(row.queue, {
      tickets: num(row, 'tickets'),
      refundAsks: num(row, 'refund_asks'),
      avgWorkMinutes: num(row, 'avg_work_minutes'),
    });
  }

  const weeks = [...byWeek.keys()].sort((a, b) => a - b);
  for (const week of weeks) {
    for (const queue of QUEUES) {
      if (!byWeek.get(week).has(queue)) {
        throw new Error(`Support table is missing ${queue} in week ${week}`);
      }
    }
  }

  const billingTickets = weeks.map((week) => byWeek.get(week).get('billing').tickets);
  const maxTickets = Math.max(...billingTickets);
  const spikeWeeks = weeks.filter((week) => byWeek.get(week).get('billing').tickets === maxTickets);
  if (spikeWeeks.length !== 1) {
    throw new Error('Support table needs one billing jump');
  }
  const spikeWeek = spikeWeeks[0];
  const otherWeeks = weeks.filter((week) => week !== spikeWeek);
  const otherBillingTickets = otherWeeks.map((week) => byWeek.get(week).get('billing').tickets);
  const otherBillingRefunds = otherWeeks.map((week) => byWeek.get(week).get('billing').refundAsks);
  const otherBillingTicketsMin = Math.min(...otherBillingTickets);
  const otherBillingTicketsMax = Math.max(...otherBillingTickets);
  const otherBillingRefundAsksMin = Math.min(...otherBillingRefunds);
  const otherBillingRefundAsksMax = Math.max(...otherBillingRefunds);
  if (!(maxTickets >= otherBillingTicketsMax * 3)) {
    throw new Error('Support table needs a clear billing spike');
  }

  let technicalMin = Infinity;
  let otherMax = -Infinity;
  let technicalHeaviestEveryWeek = true;
  for (const week of weeks) {
    const queues = byWeek.get(week);
    const technical = queues.get('technical').avgWorkMinutes;
    const restMax = Math.max(
      ...QUEUES.filter((queue) => queue !== 'technical').map((queue) => queues.get(queue).avgWorkMinutes),
    );
    if (!(technical > restMax)) technicalHeaviestEveryWeek = false;
    technicalMin = Math.min(technicalMin, technical);
    otherMax = Math.max(otherMax, restMax);
  }

  const spikeTickets = byWeek.get(spikeWeek).get('billing').tickets;
  const spikeRefundAsks = byWeek.get(spikeWeek).get('billing').refundAsks;

  const facts = {
    spikeWeek,
    spikeQueue: 'billing',
    spikeTickets,
    otherBillingTicketsMin,
    otherBillingTicketsMax,
    spikeRefundAsks,
    otherBillingRefundAsksMin,
    otherBillingRefundAsksMax,
    technicalWorkMinutesMin: technicalMin,
    otherQueuesWorkMinutesMax: otherMax,
    technicalHeaviestEveryWeek,
    weekCount: weeks.length,
  };

  const punchline = `Week ${spikeWeek} is a billing jump: ${spikeTickets} tickets, against ${otherBillingTicketsMin}–${otherBillingTicketsMax} in other weeks, and ${spikeRefundAsks} refund asks against ${otherBillingRefundAsksMin}–${otherBillingRefundAsksMax}. Technical tickets take the most active work every week — ${technicalMin} minutes or more per ticket, while every other queue stays at ${otherMax} minutes or less. The busy week and the time-heavy queue are not the same story.`;

  return {
    facts,
    punchline,
    lines: [
      {
        label: 'Billing jump',
        value: `Week ${spikeWeek}: ${spikeTickets} tickets (other weeks: ${otherBillingTicketsMin}–${otherBillingTicketsMax})`,
      },
      {
        label: 'Refund asks that week',
        value: `${spikeRefundAsks} (other weeks: ${otherBillingRefundAsksMin}–${otherBillingRefundAsksMax})`,
      },
      {
        label: 'Technical work time',
        value: `${technicalMin} minutes or more per ticket, every week`,
      },
      {
        label: 'Other queues work time',
        value: `${otherMax} minutes or less per ticket`,
      },
    ],
  };
}
