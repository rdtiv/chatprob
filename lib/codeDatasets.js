// Four Code tables, in the same order as the Decision cards.
// The question is a suggested first ask. The full rows stay on the server
// under `constant`; `sample` holds only the first four rows so the UI can
// show the exact grain Model call 1 receives. This file does not analyze them.

export const CODE_DATASETS = [
  {
    id: 'support-weeks',
    constant: 'supportWeeks',
    title: 'A busy support week',
    blurb: 'Twelve weeks of queues, refund asks, and how long tickets took to close.',
    coach: 'A busy week and a slow queue can be two different stories.',
    questionId: 'billing-spike-slow-queue',
    question: 'Which week jumped, and which queue takes the longest to close?',
    followUps: [
      'Rank queues by refund asks per 100 tickets',
      'Exclude week 8 — do weekly ticket totals still trend up?',
      'Why did billing spike in week 8?',
    ],
    tableLine: 'Saved on our server: 48 rows, one per week and queue.',
    file: 'support-weeks.csv',
    rowCount: 48,
    fields: ['week', 'queue', 'tickets', 'refund_asks', 'hours_p95'],
    sample: [
      { week: '1', queue: 'billing', tickets: '40', refund_asks: '6', hours_p95: '16' },
      { week: '1', queue: 'technical', tickets: '36', refund_asks: '1', hours_p95: '64' },
      { week: '1', queue: 'account', tickets: '28', refund_asks: '2', hours_p95: '18' },
      { week: '1', queue: 'other', tickets: '12', refund_asks: '0', hours_p95: '14' },
    ],
  },
  {
    id: 'cancel-cohorts',
    constant: 'cancelCohorts',
    title: 'Who cancels, and when',
    blurb: 'Monthly cohorts for the classic plan and the newer one, by how long people had stayed.',
    coach: 'A leak in month 3 and a faster new plan can both be true.',
    questionId: 'month-3-leak-new-plan',
    question: 'Which month do people leave, and does the new plan leave faster?',
    followUps: [
      'Compare overall cancel rate (%) for classic vs launch',
      'Look only at tenure months 1 and 2 — which plan loses more?',
      'Why are people canceling in month 3?',
    ],
    tableLine: 'Saved on our server: 36 rows by cohort, plan, and month of tenure.',
    file: 'cancel-cohorts.csv',
    rowCount: 36,
    fields: ['cohort', 'plan', 'tenure_month', 'started', 'canceled'],
    sample: [
      { cohort: '2026-01', plan: 'classic', tenure_month: '1', started: '1000', canceled: '30' },
      { cohort: '2026-01', plan: 'classic', tenure_month: '2', started: '1000', canceled: '40' },
      { cohort: '2026-01', plan: 'classic', tenure_month: '3', started: '1000', canceled: '140' },
      { cohort: '2026-01', plan: 'classic', tenure_month: '4', started: '1000', canceled: '40' },
    ],
  },
  {
    id: 'rma-log',
    constant: 'rmaLog',
    title: 'Returns over twelve weeks',
    blurb: 'A return log: which part, a remake or a credit, and whether it had come back before.',
    coach: 'A three-week pile-up can sit next to a remake shift and a repeat pattern.',
    questionId: 'adhesive-clip-cluster',
    question: 'What piled up in the return log, and did remakes and repeats move with it?',
    followUps: [
      'Share of returns that were remakes vs credits, by part',
      'Exclude weeks 7 to 9 — what is the normal weekly return baseline?',
      'Which supplier caused the adhesive failures?',
    ],
    tableLine: 'Saved on our server: 138 rows by week, part, disposition, and repeat.',
    file: 'rma-log.csv',
    rowCount: 138,
    fields: ['week', 'part', 'disposition', 'repeat', 'count'],
    sample: [
      { week: '1', part: 'adhesive', disposition: 'remake', repeat: 'no', count: '4' },
      { week: '1', part: 'adhesive', disposition: 'remake', repeat: 'yes', count: '1' },
      { week: '1', part: 'adhesive', disposition: 'credit', repeat: 'no', count: '8' },
      { week: '1', part: 'adhesive', disposition: 'credit', repeat: 'yes', count: '1' },
    ],
  },
  {
    id: 'weather-history',
    constant: 'weatherHistory',
    title: 'Weather we already stored',
    blurb: 'About ninety days of saved Denver weather. Not a live look.',
    coach: 'A saved weather file is history. It is not the sky right now.',
    questionId: 'stored-is-not-live',
    question: 'What was the weather lately — and what is it right now?',
    followUps: [
      'Count days by weather condition and average high temperature',
      'Which 5 dates had the widest swing between high and low?',
      'What will tomorrow’s high temperature in Denver be?',
    ],
    tableLine: 'Saved on our server: 90 daily rows for Denver. No live reading.',
    file: 'weather-history.csv',
    rowCount: 90,
    fields: ['date', 'city', 'high_f', 'low_f', 'conditions'],
    sample: [
      { date: '2026-06-21', city: 'Denver', high_f: '78', low_f: '54', conditions: 'cloudy' },
      { date: '2026-06-22', city: 'Denver', high_f: '79', low_f: '55', conditions: 'cloudy' },
      { date: '2026-06-23', city: 'Denver', high_f: '80', low_f: '56', conditions: 'cloudy' },
      { date: '2026-06-24', city: 'Denver', high_f: '81', low_f: '54', conditions: 'cloudy' },
    ],
  },
];

const BY_ID = new Map(CODE_DATASETS.map((dataset) => [dataset.id, dataset]));

export function getDataset(id) {
  if (typeof id !== 'string') return null;
  return BY_ID.get(id) ?? null;
}
