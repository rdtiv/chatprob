import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCodeEvent, readCodeStream, reduceCodeEvents, visibleTypeScript } from './codeStream.js';

const blank = {
  typescript: '',
  markdown: '',
  error: '',
  output: null,
  live: true,
  livePhase: 'code',
};

test('visible TypeScript grows inside an open fence and settles when it closes', () => {
  assert.equal(visibleTypeScript('```ts\nfunction analyze() {'), 'function analyze() {');
  assert.equal(
    visibleTypeScript('Here is the function:\n```ts\nfunction analyze() {'),
    'function analyze() {',
  );
  assert.equal(
    visibleTypeScript('```ts\nfunction analyze() {\n  return { tickets: 200 };\n}\n```'),
    'function analyze() {\n  return { tickets: 200 };\n}',
  );
  assert.equal(
    visibleTypeScript('```json\n{"a":1}\n```\n```tsx\nfunction analyze() { return { a: 1 }; }\n```'),
    'function analyze() { return { a: 1 }; }',
  );
});

test('sandbox errors and api errors keep distinct errorKind and done metadata is retained', () => {
  const sandboxTurn = applyCodeEvent(blank, {
    type: 'result',
    ok: false,
    error: 'That code ran too long.',
    elapsedMs: 1001,
    rowCount: 48,
  });
  assert.equal(sandboxTurn.errorKind, 'sandbox');
  assert.equal(sandboxTurn.sandboxMs, 1001);
  assert.equal(sandboxTurn.rowCount, 48);

  const apiTurn = applyCodeEvent(blank, {
    type: 'error',
    message: 'The model did not answer. Try again.',
  });
  assert.equal(apiTurn.errorKind, 'api');
  assert.equal(apiTurn.live, false);

  const doneTurn = applyCodeEvent(blank, {
    type: 'done',
    markdownSource: 'run',
    ungrounded: ['999'],
    model: 'gpt-4o-mini',
    usage: { prompt_tokens: 100, completion_tokens: 20 },
    timing: { codeMs: 500, sandboxMs: 2, narrativeMs: 400, totalMs: 902 },
    requests: { code: [{ role: 'user', content: 'q' }] },
  });
  assert.deepEqual(doneTurn.ungrounded, ['999']);
  assert.equal(doneTurn.model, 'gpt-4o-mini');
  assert.equal(doneTurn.timing.sandboxMs, 2);
  assert.equal(doneTurn.requests.code.length, 1);
});

test('the client applies code, running, result, markdown, then done', () => {
  const turn = reduceCodeEvents(blank, [
    { type: 'code', text: '```ts\nfunction ' },
    { type: 'code', text: 'analyze() {}\n```' },
    { type: 'running' },
    { type: 'result', ok: true, output: { tickets: 200 } },
    { type: 'markdown', text: 'There were 99999' },
    { type: 'markdown', text: '| Tickets | 200 |', replace: true },
    { type: 'done', markdownSource: 'run' },
  ]);
  assert.equal(turn.typescript.includes('function analyze'), true);
  assert.equal(turn.output.tickets, 200);
  assert.equal(turn.markdown.includes('99999'), false);
  assert.match(turn.markdown, /200/);
  assert.equal(turn.live, false);
  assert.equal(turn.livePhase, 'done');
  assert.equal(turn.markdownSource, 'run');
});

test('an error event ends the live turn and clears unverified partial markdown', () => {
  const partial = applyCodeEvent(blank, { type: 'markdown', text: 'There were 9999 tickets' });
  const turn = applyCodeEvent(partial, { type: 'error', message: 'The model did not answer. Try again.' });
  assert.equal(turn.live, false);
  assert.equal(turn.markdown, '');
  assert.equal(turn.error, 'The model did not answer. Try again.');
});

function ndjson(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

test('a split NDJSON line is still one event, in order', async () => {
  const events = [];
  await readCodeStream(ndjson([
    '{"type":"code","text":"fun',
    'ction"}\n{"type":"running"}\n{"type":"result","ok":true,"output":{"tickets":200}}\n',
    '{"type":"markdown","text":"200"}\n{"type":"done","markdownSource":"model"}',
  ]), (event) => events.push(event));
  assert.deepEqual(events.map((event) => event.type), ['code', 'running', 'result', 'markdown', 'done']);
  assert.equal(events[0].text, 'function');
  assert.equal(events[2].output.tickets, 200);
  const turn = reduceCodeEvents(blank, events);
  assert.equal(turn.markdown, '200');
  assert.equal(turn.markdownSource, 'model');
});

test('abort stops the reader before later events', async () => {
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(stream) {
      stream.enqueue(encoder.encode('{"type":"code","text":"a"}\n'));
    },
  });
  const events = [];
  await readCodeStream(body, (event) => {
    events.push(event);
    controller.abort();
  }, controller.signal);
  assert.deepEqual(events.map((event) => event.type), ['code']);
});
