import test from 'node:test';
import assert from 'node:assert/strict';
import { readAgentStream } from './agentStream.js';

test('readAgentStream parses NDJSON across arbitrary chunk boundaries', async () => {
  const encoder = new TextEncoder();
  const chunks = [
    encoder.encode('{"type":"start","model":"gpt-4o-mini"}\n{"type":"step_st'),
    encoder.encode('art","step":1}\n\n{"type":"done","totalSteps":1}'),
  ];

  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

  const events = [];
  await readAgentStream(stream, (evt) => events.push(evt));
  assert.deepEqual(events.map((e) => e.type), ['start', 'step_start', 'done']);
});
