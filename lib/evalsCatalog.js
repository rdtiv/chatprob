// Verified Vercel AI Gateway model lineup for Lab 7 (Evals).
// Prices are USD per 1M tokens from https://ai-gateway.vercel.sh/v1/models
// (checked December 10, 2026) and serve as a list-price fallback whenever a
// gateway response omits reported cost metadata.
//
// Pure ES module (no Node-only imports) so both server routes and browser
// workbenches share the same allowlist, labels, and formatting helpers.

export const EVAL_MODELS = Object.freeze([
  Object.freeze({
    id: 'anthropic/claude-opus-5.5',
    label: 'Claude Opus 5.5',
    shortLabel: 'Opus 5.5',
    family: 'Anthropic',
    tier: 'Frontier',
    inputPerMillion: 4.0,
    outputPerMillion: 20.0,
  }),
  Object.freeze({
    id: 'anthropic/claude-sonnet-5.5',
    label: 'Claude Sonnet 5.5',
    shortLabel: 'Sonnet 5.5',
    family: 'Anthropic',
    tier: 'Balanced',
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
  }),
  Object.freeze({
    id: 'anthropic/claude-haiku-5.5',
    label: 'Claude Haiku 5.5',
    shortLabel: 'Haiku 5.5',
    family: 'Anthropic',
    tier: 'Fast',
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
  }),
  Object.freeze({
    id: 'openai/gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    shortLabel: 'GPT-6.2 Sol',
    family: 'OpenAI',
    tier: 'Balanced',
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
  }),
  Object.freeze({
    id: 'spacexai/grok-4.7',
    label: 'Grok 4.7',
    shortLabel: 'Grok 4.7',
    family: 'xAI',
    tier: 'Balanced',
    inputPerMillion: 2.0,
    outputPerMillion: 6.0,
  }),
  Object.freeze({
    id: 'google/gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4 H',
    family: 'Google',
    tier: 'Balanced',
    inputPerMillion: 1.5,
    outputPerMillion: 7.5,
  }),
  Object.freeze({
    id: 'google/gemini-4-neon',
    label: 'Gemini 4 Neon',
    shortLabel: 'Neon',
    family: 'Google',
    tier: 'Fast reasoning',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
  }),
  Object.freeze({
    id: 'meta/llama-4-scout',
    label: 'Llama 4 Scout',
    shortLabel: 'Llama 4',
    family: 'Meta',
    tier: 'Open weights',
    inputPerMillion: 0.17,
    outputPerMillion: 0.66,
  }),
  Object.freeze({
    id: 'openai/gpt-4o',
    label: 'GPT-4o (2024)',
    shortLabel: 'GPT-4o ’24',
    family: 'OpenAI',
    tier: '2024 flagship',
    inputPerMillion: 2.5,
    outputPerMillion: 10.0,
  }),
  Object.freeze({
    id: 'openai/gpt-4o-mini',
    label: 'GPT-4o mini (2024)',
    shortLabel: '4o mini ’24',
    family: 'OpenAI',
    tier: '2024 small',
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
  }),
]);

export const EVAL_MODEL_IDS = Object.freeze(EVAL_MODELS.map((model) => model.id));

const MODEL_BY_ID = new Map(EVAL_MODELS.map((model) => [model.id, model]));

export const EVAL_MODEL_PRESETS = Object.freeze([
  Object.freeze({
    id: 'all',
    label: 'All 10 models',
    modelIds: EVAL_MODEL_IDS,
  }),
  Object.freeze({
    id: 'era',
    label: '2024 vs 2026',
    modelIds: Object.freeze([
      'anthropic/claude-opus-5.5',
      'anthropic/claude-haiku-5.5',
      'openai/gpt-6.2-sol',
      'google/gemini-4-neon',
      'openai/gpt-4o',
      'openai/gpt-4o-mini',
    ]),
  }),
  Object.freeze({
    id: 'anthropic',
    label: 'Anthropic ladder',
    modelIds: Object.freeze([
      'anthropic/claude-opus-5.5',
      'anthropic/claude-sonnet-5.5',
      'anthropic/claude-haiku-5.5',
    ]),
  }),
  Object.freeze({
    id: 'spread',
    label: 'Open & fast vs frontier',
    modelIds: Object.freeze([
      'anthropic/claude-opus-5.5',
      'anthropic/claude-haiku-5.5',
      'openai/gpt-6.2-sol',
      'google/gemini-4-neon',
      'meta/llama-4-scout',
      'openai/gpt-4o-mini',
    ]),
  }),
]);

export const EVAL_JUDGE_MODELS = Object.freeze({
  sonnet: Object.freeze({
    id: 'anthropic/claude-sonnet-5.5',
    label: 'Claude Sonnet 5.5',
    kind: 'llm',
  }),
  jev: Object.freeze({
    id: 'typesafe-ai/jev',
    label: 'Jev (decision model)',
    kind: 'decision',
    inputPerMillion: 0.042,
    outputPerMillion: 0,
  }),
  gpt4oMini: Object.freeze({
    id: 'openai/gpt-4o-mini',
    label: 'GPT-4o mini (2024)',
    kind: 'llm',
  }),
});

const JUDGE_BY_ID = new Map(Object.values(EVAL_JUDGE_MODELS).map((model) => [model.id, model]));

export function getEvalModel(modelId) {
  return typeof modelId === 'string' ? MODEL_BY_ID.get(modelId) ?? null : null;
}

export function defaultEvalModelIds() {
  return [...EVAL_MODEL_IDS];
}

export function estimateModelCostUsd(modelId, inputTokens, outputTokens) {
  const model = getEvalModel(modelId) ?? JUDGE_BY_ID.get(modelId) ?? null;
  if (!model || typeof model.inputPerMillion !== 'number') return null;
  const inTok = typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens >= 0 ? inputTokens : null;
  const outTok = typeof outputTokens === 'number' && Number.isFinite(outputTokens) && outputTokens >= 0 ? outputTokens : null;
  if (inTok == null && outTok == null) return null;
  const usd = ((inTok ?? 0) / 1_000_000) * model.inputPerMillion
    + ((outTok ?? 0) / 1_000_000) * model.outputPerMillion;
  return Math.round(usd * 1e12) / 1e12;
}

export function formatEvalPriceTag(model) {
  if (!model) return '';
  const fmt = (n) => (n < 1 ? `$${n.toFixed(2)}` : `$${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)}`);
  return `${fmt(model.inputPerMillion)}/${fmt(model.outputPerMillion)}`;
}

export function formatEvalCost(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return '—';
  if (usd === 0) return '$0.00';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

export function formatEvalMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}
