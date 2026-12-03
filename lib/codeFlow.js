// Pure stage builder for the horizontal Analyze pipeline diagram.
// Maps either a dataset preview (before turn 1) or a live/completed turn
// into four ordered stages plus the data crossing each arrow.

import { formatElapsed } from './decisionPlayground.js';

function formatSandboxDuration(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 1) return '<1 ms';
  return `${Math.round(ms)} ms`;
}

// The stage names, shared by the diagram and the headings in the lab.
export const STAGE_TITLES = {
  code: 'Model writes code',
  run: 'Server runs it',
  explain: 'Model explains',
  yourTurn: 'Your turn',
};

export function buildFlowStages(dataset, turn = null) {
  const rowCount = turn?.rowCount ?? dataset?.rowCount ?? 0;
  const sampleSize = dataset?.sample?.length ?? 4;
  const constant = dataset?.constant || 'table';

  const connectors = [
    `${sampleSize} rows + ask`,
    'TypeScript',
    'JSON only',
  ];

  // Preview mode before any turn runs.
  if (!turn) {
    return {
      mode: 'preview',
      heading: 'How Analyze runs each question',
      connectors,
      stages: [
        {
          id: 'table',
          step: 'Data',
          title: 'Saved CSV',
          detail: `${rowCount} rows on server`,
          meta: constant,
          status: 'idle',
          clickable: true,
        },
        {
          id: 'step-1',
          step: 'Stage 1',
          title: STAGE_TITLES.code,
          detail: 'Writes TypeScript',
          meta: `Sees ${sampleSize} sample rows`,
          status: 'idle',
          clickable: false,
        },
        {
          id: 'step-2',
          step: 'Stage 2',
          title: STAGE_TITLES.run,
          detail: `Runs all ${rowCount} rows`,
          meta: 'No network or disk',
          status: 'idle',
          clickable: false,
        },
        {
          id: 'step-3',
          step: 'Stage 3',
          title: STAGE_TITLES.explain,
          detail: 'Writes the write-up',
          meta: 'Numbers checked vs JSON',
          status: 'idle',
          clickable: false,
        },
      ],
    };
  }

  const hasCode = Boolean(turn.typescript && turn.typescript.trim());
  const hasSandboxOutput = turn.output !== null && turn.output !== undefined;
  const sandboxBlocked = turn.errorKind === 'sandbox' && Boolean(turn.error);
  const apiError = turn.errorKind === 'api' && Boolean(turn.error);
  const hasMarkdown = Boolean(turn.markdown && turn.markdown.trim());

  const codeMs = turn.timing?.codeMs ?? turn.codeMs;
  const sandboxMs = turn.timing?.sandboxMs ?? turn.sandboxMs;
  const narrativeMs = turn.timing?.narrativeMs;
  const rounds = Array.isArray(turn.usage?.rounds) ? turn.usage.rounds : null;
  const call1Tokens = rounds?.[0]?.prompt_tokens ?? (!rounds && !hasSandboxOutput ? turn.usage?.prompt_tokens : null);
  const call2Tokens = rounds?.[1]?.prompt_tokens ?? null;

  // The data the stages work on
  const stageTable = {
    id: 'table',
    step: 'Data',
    title: 'Saved CSV',
    detail: `${rowCount} rows on server`,
    meta: `First ${sampleSize} sampled`,
    status: 'done',
    clickable: true,
  };

  // Stage 1: the model writes code
  let s1Status = 'idle';
  let s1Detail = 'Writes TypeScript';
  let s1Meta = `Sees ${sampleSize} sample rows`;
  if (turn.live && turn.livePhase === 'code') {
    s1Status = 'active';
    s1Detail = hasCode ? 'Streaming code…' : 'Waiting for tokens…';
    s1Meta = `Sees ${sampleSize} rows`;
  } else if (hasSandboxOutput || sandboxBlocked || (turn.live && turn.livePhase !== 'code') || (!turn.live && hasCode && !apiError)) {
    s1Status = turn.stopped && !hasSandboxOutput && !sandboxBlocked ? 'warn' : 'done';
    s1Detail = turn.stopped && !hasSandboxOutput && !sandboxBlocked ? 'Stopped mid-code' : 'Wrote analyze()';
    const metaParts = [];
    if (Number.isFinite(codeMs)) metaParts.push(formatElapsed(codeMs));
    if (Number.isFinite(call1Tokens)) metaParts.push(`${call1Tokens} in`);
    s1Meta = metaParts.join(' · ') || `Saw ${sampleSize} rows`;
  } else if (apiError && !hasSandboxOutput) {
    s1Status = 'warn';
    s1Detail = 'Request did not finish';
    s1Meta = 'No code ran';
  } else if (turn.stopped) {
    s1Status = 'warn';
    s1Detail = 'Stopped early';
    s1Meta = 'Canceled';
  }

  const stageCall1 = {
    id: 'step-1',
    step: 'Stage 1',
    title: STAGE_TITLES.code,
    detail: s1Detail,
    meta: s1Meta,
    status: s1Status,
    clickable: hasCode,
  };

  // Stage 2: our server runs it
  let s2Status = 'idle';
  let s2Detail = `Runs all ${rowCount} rows`;
  let s2Meta = 'Waiting for code';
  if (turn.live && turn.livePhase === 'running') {
    s2Status = 'active';
    s2Detail = `Running ${rowCount} rows…`;
    s2Meta = 'Fresh Node VM';
  } else if (sandboxBlocked) {
    s2Status = 'warn';
    s2Detail = 'Blocked code';
    s2Meta = formatSandboxDuration(sandboxMs) || 'Safety gate';
  } else if (hasSandboxOutput) {
    s2Status = 'done';
    s2Detail = `Ran all ${rowCount} rows`;
    s2Meta = formatSandboxDuration(sandboxMs)
      ? `${formatSandboxDuration(sandboxMs)} · JSON`
      : 'Returned JSON';
  } else if (turn.stopped || apiError) {
    s2Status = 'idle';
    s2Detail = 'Did not run';
    s2Meta = 'Skipped';
  }

  const stageSandbox = {
    id: 'step-2',
    step: 'Stage 2',
    title: STAGE_TITLES.run,
    detail: s2Detail,
    meta: s2Meta,
    status: s2Status,
    clickable: hasSandboxOutput || sandboxBlocked,
  };

  // Stage 3: the model explains, and our server checks the numbers
  let s3Status = 'idle';
  let s3Detail = 'Writes the write-up';
  let s3Meta = 'Waiting for JSON';
  if (turn.live && (turn.livePhase === 'result' || turn.livePhase === 'markdown')) {
    s3Status = 'active';
    s3Detail = hasMarkdown ? 'Writing the write-up…' : 'Reading JSON…';
    s3Meta = 'Never sees CSV';
  } else if (!turn.live && turn.markdownSource === 'model') {
    s3Status = 'done';
    s3Detail = 'Write-up checked';
    const metaParts = [];
    if (Number.isFinite(narrativeMs)) metaParts.push(formatElapsed(narrativeMs));
    if (Number.isFinite(call2Tokens)) metaParts.push(`${call2Tokens} in`);
    s3Meta = metaParts.join(' · ') || 'Numbers matched';
  } else if (!turn.live && turn.markdownSource === 'run') {
    s3Status = 'warn';
    s3Detail = turn.ungrounded?.length
      ? `Caught ${turn.ungrounded.length} extra ${turn.ungrounded.length === 1 ? 'number' : 'numbers'}`
      : 'Built from JSON';
    s3Meta = 'Draft replaced';
  } else if (sandboxBlocked) {
    s3Status = 'idle';
    s3Detail = 'Not called';
    s3Meta = 'Stopped at stage 2';
  } else if (turn.stopped && hasSandboxOutput) {
    s3Status = 'warn';
    s3Detail = 'Stopped mid-note';
    s3Meta = 'Canceled';
  } else if (apiError && hasSandboxOutput) {
    s3Status = 'warn';
    s3Detail = 'Note did not finish';
    s3Meta = 'JSON still kept';
  } else if (turn.stopped || apiError) {
    s3Status = 'idle';
    s3Detail = 'Not called';
    s3Meta = 'Skipped';
  }

  const stageCall2 = {
    id: 'step-3',
    step: 'Stage 3',
    title: STAGE_TITLES.explain,
    detail: s3Detail,
    meta: s3Meta,
    status: s3Status,
    clickable: hasMarkdown,
  };

  return {
    mode: turn.live ? 'live' : 'recap',
    heading: turn.live ? 'Where this run is right now' : 'What ran, and what was handed from stage to stage',
    connectors,
    stages: [stageTable, stageCall1, stageSandbox, stageCall2],
  };
}
