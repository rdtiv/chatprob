import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CODE_DATASETS, getDataset } from './codeAnalysis/datasets.js';
import { loadTable, TABLE_FILES } from './codeAnalysis/loadTables.js';
import {
  rejectVisitorBody,
  runCannedAnalysis,
  runCannedFromRequest,
  UNKNOWN_DATASET_ERROR,
  VISITOR_CODE_ERROR,
} from './codeAnalysis/runCanned.js';
import { CODE_HONESTY, labFor } from './coachCopy.js';

const PLANTED = {
  'support-weeks': {
    questionId: 'billing-spike-slow-queue',
    question: 'Which week jumped, and which queue takes the most work time per ticket?',
    punchline: 'Week 8 is a billing jump: 164 tickets, against 37–48 in other weeks, and 51 refund asks against 5–8. Technical tickets take the most active work every week — 52 minutes or more per ticket, while every other queue stays at 26 minutes or less. The busy week and the time-heavy queue are not the same story.',
    facts: {
      spikeWeek: 8,
      spikeQueue: 'billing',
      spikeTickets: 164,
      otherBillingTicketsMin: 37,
      otherBillingTicketsMax: 48,
      spikeRefundAsks: 51,
      otherBillingRefundAsksMin: 5,
      otherBillingRefundAsksMax: 8,
      technicalWorkMinutesMin: 52,
      otherQueuesWorkMinutesMax: 26,
      technicalHeaviestEveryWeek: true,
      weekCount: 12,
    },
  },
  'cancel-cohorts': {
    questionId: 'month-3-leak-new-plan',
    question: 'Which month do people leave, and does the new plan leave faster?',
    punchline: 'Month 3 is the leak. The classic plan loses 14.1% that month and 4% in the months beside it. The new plan loses 32% in month 3 — and it loses people faster in every month we can see, not only in that leak.',
    facts: {
      classicLeakMonth: 3,
      launchLeakMonth: 3,
      classicMonth3Percent: 14.1,
      classicBesidePercent: 4,
      launchMonth3Percent: 32,
      launchFasterEveryTenure: true,
      sharedTenureCount: 6,
    },
  },
  'rma-log': {
    questionId: 'adhesive-clip-cluster',
    question: 'What piled up in the return log, and did remakes and repeats move with it?',
    punchline: 'Weeks 7–9 pile up on adhesive and clip: 155 of 183 returns those weeks. Remake’s share climbs from 84 of 330 returns in the first six weeks to 178 of 336 in the last six. Inside that adhesive-and-clip pile, 109 of 155 had come back before. In the rest of the log, 19 of 511 had.',
    facts: {
      clusterStart: 7,
      clusterEnd: 9,
      clusterCount: 155,
      clusterWindowTotal: 183,
      remakeFirstSix: 84,
      totalFirstSix: 330,
      remakeLastSix: 178,
      totalLastSix: 336,
      remakeShareRises: true,
      clusterRepeats: 109,
      clusterTotal: 155,
      restRepeats: 19,
      restTotal: 511,
      repeatsOverIndex: true,
    },
  },
  'weather-history': {
    questionId: 'stored-is-not-live',
    question: 'What was the weather lately — and what is it right now?',
    punchline: 'This file is 90 stored days for Denver, through 18 Sep. It remembers a hot stretch from 20 Aug to 26 Aug, highs at 97°–101°, and a mild last day at 71°. It does not know right now. A stored table and a live look are different questions.',
    facts: {
      days: 90,
      city: 'Denver',
      firstDate: '2026-06-21',
      lastDate: '2026-09-18',
      hotStart: '2026-08-20',
      hotEnd: '2026-08-26',
      hotDays: 7,
      hotHighMin: 97,
      hotHighMax: 101,
      lastHigh: 71,
      lastConditions: 'mild',
      askedAsOf: '2026-09-22',
      staleDays: 4,
      answersRightNow: false,
    },
  },
};

test('code cards follow the decision domains and stay off choice, score, and boolean', () => {
  assert.deepEqual(CODE_DATASETS.map((dataset) => dataset.id), [
    'support-weeks',
    'cancel-cohorts',
    'rma-log',
    'weather-history',
  ]);
  assert.deepEqual(CODE_DATASETS.map((dataset) => dataset.title), [
    'A busy support week',
    'Who cancels, and when',
    'Returns over twelve weeks',
    'Weather we already stored',
  ]);
  assert.equal(CODE_DATASETS[0].blurb, 'Twelve weeks of queues, refund asks, and average active work minutes per ticket.');
  // The cards carry a title and one line only, like every other lab.
  for (const dataset of CODE_DATASETS) assert.equal('coach' in dataset, false);
  assert.equal(CODE_DATASETS[2].blurb.includes('remake'), true);
  assert.equal(CODE_DATASETS[3].blurb.includes('Not a live look'), true);
  assert.equal(getDataset('nope'), null);
  assert.equal(CODE_HONESTY, labFor('analyze').catch);
  assert.equal(labFor('analyze').lesson.includes('full table'), true);
  assert.deepEqual(CODE_DATASETS.map((dataset) => dataset.constant), [
    'supportWeeks',
    'cancelCohorts',
    'returnsLog',
    'weatherHistory',
  ]);
  for (const dataset of CODE_DATASETS) {
    const blob = `${dataset.question} ${dataset.blurb}`;
    assert.equal(/choice|score|boolean|noul/i.test(dataset.questionId), false);
    assert.equal(blob.includes('P(true)'), false);
    assert.equal(TABLE_FILES[dataset.id], dataset.file);
  }
});

test('planted punchlines come from the saved csv files', () => {
  for (const dataset of CODE_DATASETS) {
    const planted = PLANTED[dataset.id];
    const table = loadTable(dataset.id);
    assert.equal(/jamak/i.test(table.text), false);
    assert.equal(table.text.includes('@'), false);
    assert.equal(/customer/i.test(table.text), false);
    const outcome = runCannedAnalysis(dataset.id, table.rows);
    assert.equal(outcome.ok, true);
    assert.equal(outcome.body.questionId, planted.questionId);
    assert.equal(outcome.body.question, planted.question);
    assert.equal(outcome.body.punchline, planted.punchline);
    assert.deepEqual(outcome.body.facts, planted.facts);
    assert.equal(outcome.body.model, null);
    assert.equal(outcome.body.lines.length > 0, true);
  }
});

test('a request may name a table and may not send code', () => {
  const ok = runCannedFromRequest({ datasetId: 'support-weeks' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.facts.spikeWeek, 8);
  assert.equal(ok.body.punchline, PLANTED['support-weeks'].punchline);

  assert.equal(runCannedFromRequest({ datasetId: 'missing' }).status, 400);
  assert.equal(runCannedFromRequest({ datasetId: 'missing' }).body.error, UNKNOWN_DATASET_ERROR);
  assert.equal(runCannedFromRequest({}).body.error, VISITOR_CODE_ERROR);
  assert.equal(runCannedFromRequest({ datasetId: 'support-weeks', code: '1+1' }).body.error, VISITOR_CODE_ERROR);
  assert.equal(runCannedFromRequest({ datasetId: 'support-weeks', questions: [] }).body.error, VISITOR_CODE_ERROR);
  assert.equal(rejectVisitorBody(null).ok, false);
  assert.equal(rejectVisitorBody(['support-weeks']).ok, false);
});

test('the canned runner does not evaluate visitor strings', () => {
  const source = [
    'lib/codeAnalysis/runCanned.js',
    'lib/codeAnalysis/supportWeeks.js',
    'lib/codeAnalysis/cancelCohorts.js',
    'lib/codeAnalysis/rmaLog.js',
    'lib/codeAnalysis/weatherHistory.js',
    'pages/api/code.js',
  ].map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.equal(source.includes('eval('), false);
  assert.equal(source.includes('new Function'), false);
  assert.equal(source.includes('experimental_evaluate'), false);
});

test('saved datasets have realistic variation outside their planted anomalies', () => {
  // Support weeks: non-spike weekly totals vary instead of repeating a flat constant
  const sw = loadTable('support-weeks').rows;
  const swTotals = new Map();
  for (const r of sw) {
    const w = Number(r.week);
    if (w !== 8) swTotals.set(w, (swTotals.get(w) || 0) + Number(r.tickets));
  }
  assert.equal(new Set(swTotals.values()).size >= 8, true);

  // Cancel cohorts: cohorts have distinct starting sizes rather than identical clones
  const cc = loadTable('cancel-cohorts').rows;
  const classicStarts = new Set(cc.filter((r) => r.plan === 'classic').map((r) => Number(r.started)));
  const launchStarts = new Set(cc.filter((r) => r.plan === 'launch').map((r) => Number(r.started)));
  assert.equal(classicStarts.size, 4);
  assert.equal(launchStarts.size, 4);

  // RMA log: non-cluster weeks vary rather than repeating identical totals
  const rl = loadTable('rma-log').rows;
  const rlTotals = new Map();
  for (const r of rl) {
    const w = Number(r.week);
    if (w < 7 || w > 9) rlTotals.set(w, (rlTotals.get(w) || 0) + Number(r.count));
  }
  assert.equal(new Set(rlTotals.values()).size >= 6, true);

  // Weather history: rich condition mix and non-tied top-5 diurnal swings
  const wh = loadTable('weather-history').rows;
  const conditions = new Set(wh.map((r) => r.conditions));
  assert.equal(conditions.size >= 5, true);
  const topSwings = wh.map((r) => Number(r.high_f) - Number(r.low_f)).sort((a, b) => b - a);
  assert.equal(topSwings[4] > topSwings[5], true);
});
