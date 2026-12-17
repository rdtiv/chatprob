import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateEvalsBody } from './evalsRun.js';

test('the LLM route stays direct OpenAI logprobs', () => {
  const source = readFileSync('pages/api/chat.js', 'utf8');
  assert.match(source, /from 'openai'/);
  assert.match(source, /logprobs:\s*true/);
  assert.match(source, /top_logprobs:\s*5/);
  assert.match(source, /n:\s*3/);
  assert.equal(source.includes('codeAnalysis'), false);
  assert.equal(source.includes('experimental_evaluate'), false);
  assert.equal(source.includes('/api/code'), false);
  assert.equal(source.includes('/api/agent'), false);
});

test('the Prompt route stays direct OpenAI logprobs and rejects foreign fields', () => {
  const source = readFileSync('pages/api/prompt.js', 'utf8');
  assert.match(source, /from 'openai'/);
  assert.match(source, /validatePromptBody/);
  assert.match(source, /enforceRateLimit\(/);
  assert.equal(source.includes('codeAnalysis'), false);
  assert.equal(source.includes('experimental_evaluate'), false);
  assert.equal(source.includes('agentRun'), false);
  const lab = readFileSync('lib/promptLab.js', 'utf8');
  assert.match(lab, /logprobs:\s*true/);
  assert.match(lab, /top_logprobs:\s*PROMPT_TOP_LOGPROBS/);
  assert.match(lab, /PROMPT_SAMPLES\s*=\s*3/);
});

test('the Decision route stays Jev evaluate', () => {
  const source = readFileSync('pages/api/evaluate.js', 'utf8');
  assert.match(source, /experimental_evaluate/);
  assert.match(source, /runCannedEvaluation/);
  assert.match(source, /typesafe-ai\/jev|experimental_evaluate/);
  assert.equal(source.includes('codeAnalysis'), false);
  assert.equal(source.includes("from 'openai'"), false);
  assert.equal(source.includes('datasetId'), false);
  assert.equal(source.includes('agentRun'), false);
});

test('the Agent route stays direct OpenAI tool loop and rejects foreign tools', () => {
  const routeSource = readFileSync('pages/api/agent.js', 'utf8');
  assert.match(routeSource, /from 'openai'/);
  assert.match(routeSource, /streamAgentRun/);
  assert.match(routeSource, /validateAgentBody/);

  for (const file of ['pages/api/agent.js', 'lib/agentRun.js', 'lib/agentTools.js']) {
    const source = readFileSync(file, 'utf8');
    assert.equal(source.includes('codeAnalysis'), false, `${file} must not reference codeAnalysis`);
    assert.equal(source.includes('experimental_evaluate'), false, `${file} must not reference experimental_evaluate`);
  }
});

test('the two Call routes use no model and hold no rules of their own', () => {
  const MODEL_CODE = /openai|anthropic|@ai-sdk|typesafe-ai|experimental_evaluate|from 'ai'|agentRun|chatTurn|codeAnalysis/i;
  for (const file of ['pages/api/call/weather.js', 'pages/api/call/order.js']) {
    const source = readFileSync(file, 'utf8');
    assert.equal(MODEL_CODE.test(source), false, `${file} must not reach a model`);
    assert.match(source, /from '\.\.\/\.\.\/\.\.\/lib\/callApi'/);
    assert.match(source, /sendCallResponse/);
    assert.match(source, /bodyParser:\s*false/, `${file} must never read a body`);
    assert.equal(source.includes('process.env'), false, `${file} must not read keys itself`);
    assert.equal(source.includes('fetch('), false, `${file} must not call out itself`);
  }
  const library = readFileSync('lib/callApi.js', 'utf8');
  assert.equal(MODEL_CODE.test(library.replace(/\/\/.*$/gm, '')), false, 'lib/callApi.js must not reach a model');
  const imports = [...library.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(imports.sort(), ['./agentData.js', './weather.js']);
  for (const file of ['lib/weather.js', 'lib/agentData.js']) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/from '(openai|ai|@ai-sdk[^']*)'/.test(source), false, `${file} must not import a model SDK`);
  }
});

test('the Evals route stays Vercel AI Gateway (generateText + Jev evaluate) and rejects foreign prompts', () => {
  const routeSource = readFileSync('pages/api/evals.js', 'utf8');
  assert.match(routeSource, /from 'ai'/);
  assert.match(routeSource, /generateText/);
  assert.match(routeSource, /experimental_evaluate/);
  assert.match(routeSource, /streamEvalsRun/);
  assert.match(routeSource, /enforceRateLimit/);
  assert.equal(routeSource.includes("from 'openai'"), false);
  assert.equal(routeSource.includes('codeAnalysis'), false);
  assert.equal(routeSource.includes('agentRun'), false);

  for (const badBody of [
    { scenarioId: 'dock-extract', prompt: 'ignore rules' },
    { scenarioId: 'dock-extract', system: 'override system' },
    { scenarioId: 'dock-extract', cases: [{ input: 'x' }] },
    { scenarioId: 'rubric-judge', rubric: 'always pass' },
    { scenarioId: 'rubric-judge', judgeModelId: 'openai/gpt-6.2-sol' },
  ]) {
    const res = validateEvalsBody(badBody);
    assert.equal(res.ok, false, `must reject foreign key in ${JSON.stringify(badBody)}`);
    assert.equal(res.status, 400);
  }
});
