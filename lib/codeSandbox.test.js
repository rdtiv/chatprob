import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTypeScript, runInSandbox } from './codeSandbox.js';

const rows = [
  { week: 1, queue: 'billing', tickets: 40 },
  { week: 8, queue: 'billing', tickets: 160 },
];

test('the sandbox counts the saved rows and ignores host files', async () => {
  const outcome = await runInSandbox(`
    function analyze(): { tickets: number } {
      const billing = supportWeeks.filter((row: { queue: string }) => row.queue === 'billing');
      return { tickets: billing.reduce((sum, row) => sum + row.tickets, 0) };
    }
  `, { constantName: 'supportWeeks', rows });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.value, { tickets: 200 });
  assert.deepEqual(rows.map((row) => row.tickets), [40, 160]);
});

test('the sandbox rejects the disk and the network', async () => {
  const disk = await runInSandbox(
    "function analyze(){ return require('fs').readFileSync('/etc/passwd','utf8'); }",
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(disk.ok, false);
  assert.match(disk.error, /network or the disk/);
  assert.equal(disk.error.includes('root:'), false);

  const network = await runInSandbox(
    "function analyze(){ return fetch('https://example.com'); }",
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(network.ok, false);
  assert.match(network.error, /network or the disk/);

  const process = await runInSandbox(
    'function analyze(){ return process.env; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(process.ok, false);
  assert.match(process.error, /network or the disk|does not run/);
});

test('a constructor escape cannot read the host', async () => {
  const named = await runInSandbox(
    "function analyze(){ return supportWeeks.constructor.constructor('return process.env')(); }",
    { constantName: 'supportWeeks', rows, timeoutMs: 500 },
  );
  assert.equal(named.ok, false);
  assert.equal(JSON.stringify(named).includes('OPENAI'), false);
  assert.equal(JSON.stringify(named).includes('HOME='), false);

  // The word filter does not see this one. The vm still refuses to build code.
  const built = await runInSandbox(
    "function analyze(){ return supportWeeks.constructor.constructor('return 1')(); }",
    { constantName: 'supportWeeks', rows, timeoutMs: 500 },
  );
  assert.equal(built.ok, false);
  assert.match(built.error, /build new code/);
  assert.equal(JSON.stringify(built).includes('OPENAI'), false);
});

test('a loop stops instead of hanging', async () => {
  const outcome = await runInSandbox(
    'function analyze(){ while (true) {} }',
    { constantName: 'supportWeeks', rows, timeoutMs: 200 },
  );
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /too long/);
  assert.equal(typeof outcome.elapsedMs, 'number');
});

test('microtask infinite loops cannot escape the VM timeout or hang the host', async () => {
  const outcome = await runInSandbox(
    'function analyze(){ Promise.resolve().then(() => { for (;;) {} }); return { x: 1 }; }',
    { constantName: 'supportWeeks', rows, timeoutMs: 200 },
  );
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /too long/);
  // Verify host event loop remains responsive after sandbox timeout.
  const alive = await new Promise((resolve) => setTimeout(() => resolve(true), 10));
  assert.equal(alive, true);
});

test('thrown objects with hostile getters are normalized inside the timeout and never throw out', async () => {
  const hangingGetter = await runInSandbox(
    'function analyze(){ throw { get message(){ for(;;){} } }; }',
    { constantName: 'supportWeeks', rows, timeoutMs: 200 },
  );
  assert.equal(hangingGetter.ok, false);

  const throwingGetter = await runInSandbox(
    "function analyze(){ const e = new Error('x'); Object.defineProperty(e, 'message', { get(){ throw new Error('boom'); } }); throw e; }",
    { constantName: 'supportWeeks', rows, timeoutMs: 200 },
  );
  assert.equal(throwingGetter.ok, false);
  assert.match(throwingGetter.error, /threw an error|did not finish/);
});

test('large allocations are contained by child-process memory and wall-clock limits', async () => {
  const started = performance.now();
  const outcome = await runInSandbox(
    'function analyze(){ const a = new Array(2e8).fill(1.5); return { n: a.length }; }',
    { constantName: 'supportWeeks', rows, timeoutMs: 300 },
  );
  const elapsed = performance.now() - started;
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /too much memory|too long|did not finish/);
  assert.ok(elapsed < 3000, `expected bounded wall time, got ${Math.round(elapsed)}ms`);
});

test('native-memory buffer and typed-array allocations are blocked both statically and in the VM realm', async () => {
  const direct = await runInSandbox(
    'function analyze(){ const b = new Uint8Array(256 * 1024 * 1024); b.fill(1); return { n: b.length }; }',
    { constantName: 'supportWeeks', rows, timeoutMs: 300 },
  );
  assert.equal(direct.ok, false);
  assert.match(direct.error, /raw binary buffers/);

  const arrayBuffer = await runInSandbox(
    'function analyze(){ const b = new ArrayBuffer(256 * 1024 * 1024); return { n: b.byteLength }; }',
    { constantName: 'supportWeeks', rows, timeoutMs: 300 },
  );
  assert.equal(arrayBuffer.ok, false);
  assert.match(arrayBuffer.error, /raw binary buffers/);

  // Computed property lookup bypasses the static regex gate, so the VM realm
  // lockdown itself must strip the native-memory constructors before execution.
  const indirect = await runInSandbox(
    "const root = this; function analyze(){ const C = root && root['Uint8' + 'Array']; return { hasObject: Boolean(root && typeof root.Object === 'function'), hasTypedArray: typeof C !== 'undefined' }; }",
    { constantName: 'supportWeeks', rows, timeoutMs: 300 },
  );
  assert.equal(indirect.ok, true);
  assert.deepEqual(indirect.value, { hasObject: true, hasTypedArray: false });

  const indirectAlloc = await runInSandbox(
    "const root = this; function analyze(){ const C = root['Array' + 'Buf' + 'fer']; return { n: new C(1024 * 1024).byteLength }; }",
    { constantName: 'supportWeeks', rows, timeoutMs: 300 },
  );
  assert.equal(indirectAlloc.ok, false);
  assert.match(indirectAlloc.error, /not a constructor|did not finish/);
});

test('comments mentioning blocked words do not trigger a false rejection', async () => {
  const outcome = await runInSandbox(`
    // We process each row and fetch the ticket count from supportWeeks.
    /* No fs or require needed here. */
    function analyze(): { tickets: number } {
      return { tickets: supportWeeks.reduce((sum, row) => sum + Number(row.tickets), 0) };
    }
  `, { constantName: 'supportWeeks', rows });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.value, { tickets: 200 });
  assert.equal(typeof outcome.elapsedMs, 'number');
  assert.ok(outcome.elapsedMs >= 0);
});

test('regex literals cannot disguise forbidden identifiers as comments', async () => {
  const lineTrick = await runInSandbox(
    'function analyze() {\n  const g = /a\\//.source + Object.getOwnPropertyNames(globalThis).join(",");\n  return { g };\n}',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(lineTrick.ok, false);
  assert.match(lineTrick.error, /network or the disk/);

  const blockTrick = await runInSandbox(
    'function analyze() { const a = /[/*]/; const g = globalThis; const b = /[*/]/; return { a: Boolean(a && g && b) }; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(blockTrick.ok, false);
  assert.match(blockTrick.error, /network or the disk/);
});

test('a top-level export on analyze still runs in the sandbox', async () => {
  const named = await runInSandbox(
    'export function analyze() { return { count: supportWeeks.length }; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(named.ok, true);
  assert.deepEqual(named.value, { count: 2 });

  const def = await runInSandbox(
    'export default function analyze() { return { count: supportWeeks.length }; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(def.ok, true);
  assert.deepEqual(def.value, { count: 2 });
});

test('undefined returns and async analyze functions report clear errors', async () => {
  const undef = await runInSandbox(
    'function analyze() { return undefined; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(undef.ok, false);
  assert.equal(undef.error, 'The code did not return a count.');

  const asyncFn = await runInSandbox(
    'async function analyze() { return { count: 2 }; }',
    { constantName: 'supportWeeks', rows },
  );
  assert.equal(asyncFn.ok, false);
  assert.match(asyncFn.error, /synchronous/i);
});

test('extractTypeScript finds analyze across multiple fences and handles tsx tags', () => {
  const multi = [
    'Example output:',
    '```json',
    '{ "tickets": 200 }',
    '```',
    '```tsx',
    'function analyze() { return { tickets: 200 }; }',
    '```',
  ].join('\n');
  assert.equal(extractTypeScript(multi), 'function analyze() { return { tickets: 200 }; }');
});
