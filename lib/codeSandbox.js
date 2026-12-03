// Runs model-written TypeScript against one saved table.
//
// Execution runs inside a disposable child Node process with an empty
// environment (no server secrets), V8 old/semi-space heap caps (64 MB / 8 MB),
// a Linux /proc/<pid>/status VmRSS watchdog (160 MB) with SIGKILL, an OS-level
// SIGKILL wall-clock timer, and a fresh node:vm context with
// microtaskMode: 'afterEvaluate', codeGeneration disabled, native-memory
// buffer/typed-array constructors stripped from the VM global before execution,
// and in-VM error normalization so no inner-realm object is ever inspected by
// the host.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const TIMEOUT_MS = 1000;
const MAX_SOURCE = 12000;
const MAX_RESULT = 20000;
const CHILD_MEMORY_MB = 64;
const CHILD_SEMI_SPACE_MB = 8;
const CHILD_MAX_RSS_KB = 160 * 1024;
const RSS_POLL_MS = 20;
const MAX_STDOUT_BYTES = MAX_RESULT + 4096;

const NATIVE_MEMORY_GLOBALS = [
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
  'Atomics',
  'WebAssembly',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
];

const FORBIDDEN = /\b(process|require|fetch|XMLHttpRequest|WebSocket|Function|eval|WebAssembly|globalThis|global|module|exports|Buffer|setTimeout|setInterval|setImmediate|queueMicrotask|child_process|fs|import|Deno|Bun)\b/;
const FORBIDDEN_NATIVE_MEMORY = new RegExp(`\\b(${NATIVE_MEMORY_GLOBALS.join('|')})\\b`);

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'case', 'throw', 'typeof', 'void', 'delete',
  'in', 'of', 'instanceof', 'new', 'else', 'do', 'yield', 'await',
]);

const CHILD_SCRIPT = `
const fs = require('node:fs');
const vm = require('node:vm');
const { types } = require('node:util');

function safeOwnString(obj, key) {
  if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return '';
  if (types.isProxy(obj)) return '';
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  return desc && 'value' in desc && typeof desc.value === 'string' ? desc.value : '';
}

function writeOut(payload) {
  process.stdout.write(JSON.stringify(payload));
}

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const { code, constantName, dataLiteral, timeoutMs, maxResult } = input;
  const wrapped = [
    "'use strict';",
    'const console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };',
    'const ' + constantName + ' = JSON.parse(' + dataLiteral + ');',
    'const __jsonStringify = JSON.stringify;',
    'const __Error = Error;',
    'const __run = () => {',
    code,
    "  if (typeof analyze !== 'function') {",
    "    return __jsonStringify({ ok: false, error: 'Write a function named analyze.' });",
    '  }',
    '  const __val = analyze();',
    "  if (__val !== null && (typeof __val === 'object' || typeof __val === 'function') && typeof __val.then === 'function') {",
    "    return __jsonStringify({ ok: false, error: 'analyze must be synchronous (remove async or Promise).' });",
    '  }',
    '  if (__val === undefined) {',
    "    return __jsonStringify({ ok: false, error: 'The code did not return a count.' });",
    '  }',
    '  const __serialized = __jsonStringify(__val);',
    "  if (typeof __serialized !== 'string') {",
    "    return __jsonStringify({ ok: false, error: 'The code did not return a count.' });",
    '  }',
    '  if (__serialized.length > ' + Number(maxResult) + ') {',
    "    return __jsonStringify({ ok: false, error: 'The result was too large.' });",
    '  }',
    '  return __jsonStringify({ ok: true, json: __serialized });',
    '};',
    'let __envelope;',
    'try {',
    '  __envelope = __run();',
    '} catch (__e) {',
    "  let __msg = 'The code did not finish.';",
    '  try {',
    "    if (__e instanceof __Error && typeof __e.message === 'string' && __e.message) {",
    '      __msg = __e.message;',
    "    } else if (typeof __e === 'string' && __e) {",
    '      __msg = __e;',
    '    } else {',
    "      __msg = 'The code threw an error.';",
    '    }',
    '  } catch {',
    "    __msg = 'The code threw an error.';",
    '  }',
    "  __envelope = __jsonStringify({ ok: false, error: String(__msg).slice(0, 220) });",
    '}',
    '__envelope',
  ].join('\\n');

  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });
  // Permanently remove native-memory backing-store constructors inside the VM
  // realm before compiling or running model code, blocking computed-property
  // lookups that bypass the static source gate.
  const lockdown = new vm.Script(
    "'use strict';(() => { for (const k of " + JSON.stringify(${JSON.stringify(NATIVE_MEMORY_GLOBALS)}) + ") { if (k in globalThis) { Object.defineProperty(globalThis, k, { value: undefined, writable: false, enumerable: false, configurable: false }); } } })();",
    { filename: 'lockdown.js' },
  );
  lockdown.runInContext(context, { timeout: timeoutMs, displayErrors: false });
  const script = new vm.Script(wrapped, { filename: 'analyze.js' });
  const raw = script.runInContext(context, { timeout: timeoutMs, displayErrors: false });
  if (typeof raw !== 'string') {
    writeOut({ ok: false, error: 'The code did not finish.' });
  } else {
    writeOut({ ok: true, raw });
  }
} catch (err) {
  // Only inspect genuine non-proxy native Error own data properties (never invoke getters).
  const isSafeNativeError = types.isNativeError(err) && !types.isProxy(err);
  const codeVal = isSafeNativeError ? safeOwnString(err, 'code') : '';
  const msgVal = isSafeNativeError
    ? (safeOwnString(err, 'message') || 'The code did not finish.').slice(0, 220)
    : 'The code did not finish.';
  writeOut({ ok: false, code: codeVal, error: msgVal });
}
`;

export function extractTypeScript(text) {
  const source = String(text ?? '');
  for (const match of source.matchAll(/```(?:tsx?|typescript|jsx?|javascript)?\s*([\s\S]*?)```/gi)) {
    const block = match[1].trim();
    if (block.includes('function analyze') || block.includes('analyze =')) {
      return block;
    }
  }
  const trimmed = source.trim();
  if (!trimmed.includes('function analyze') && !trimmed.includes('analyze =')) return null;
  return trimmed;
}

// Removes // and /* */ comments outside string, template, and regex literals
// so ordinary English words in comments (like "// process each row") do not
// trigger FORBIDDEN, while regex literals like /a\// cannot disguise code as
// a comment.
export function stripCommentsForGate(source) {
  let out = '';
  let i = 0;
  let state = 'code';
  let inRegexCharClass = false;
  let canStartRegex = true;

  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];

    if (state === 'code') {
      if (c === '/' && next === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (c === '/' && next === '*') {
        state = 'block';
        out += ' ';
        i += 2;
        continue;
      }
      if (c === '/' && canStartRegex) {
        state = 'regex';
        inRegexCharClass = false;
        out += c;
        i += 1;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        state = c;
        out += c;
        i += 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        let end = i + 1;
        while (end < source.length && /[A-Za-z0-9_$]/.test(source[end])) end += 1;
        const word = source.slice(i, end);
        out += word;
        canStartRegex = REGEX_PRECEDING_KEYWORDS.has(word);
        i = end;
        continue;
      }
      if (/[0-9]/.test(c)) {
        let end = i + 1;
        while (end < source.length && /[0-9._a-fA-FxXoObBn]/.test(source[end])) end += 1;
        out += source.slice(i, end);
        canStartRegex = false;
        i = end;
        continue;
      }
      if (!/\s/.test(c)) {
        if (c === ')' || c === ']') {
          canStartRegex = false;
        } else if ((c === '+' && next === '+') || (c === '-' && next === '-')) {
          out += c + next;
          canStartRegex = false;
          i += 2;
          continue;
        } else {
          canStartRegex = true;
        }
      }
      out += c;
      i += 1;
      continue;
    }

    if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (state === 'block') {
      if (c === '*' && next === '/') {
        state = 'code';
        i += 2;
        continue;
      }
      if (c === '\n') out += '\n';
      i += 1;
      continue;
    }

    if (state === 'regex') {
      if (c === '\\') {
        out += c + (next ?? '');
        i += 2;
        continue;
      }
      if (c === '\n') {
        state = 'code';
        inRegexCharClass = false;
        canStartRegex = true;
        out += c;
        i += 1;
        continue;
      }
      if (c === '[') inRegexCharClass = true;
      else if (c === ']' && inRegexCharClass) inRegexCharClass = false;
      else if (c === '/' && !inRegexCharClass) {
        state = 'code';
        canStartRegex = false;
      }
      out += c;
      i += 1;
      continue;
    }

    // String or template literal state.
    if (c === '\\') {
      out += c + (next ?? '');
      i += 2;
      continue;
    }
    if (c === state) {
      state = 'code';
      canStartRegex = false;
      out += c;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

// vm.Script runs classic scripts, not ES modules. Models often write
// `export function analyze()`, so drop a top-level `export` keyword before
// stripping types and running in the sandbox.
function normalizeAnalyzeExport(source) {
  return source.replace(
    /^(\s*)export\s+(?:default\s+)?(?=(?:async\s+)?function\s+analyze\b|(?:const|let|var)\s+analyze\b)/gm,
    '$1',
  );
}

function teachingError(rawMessage, code = '') {
  const message = String(rawMessage || 'The code did not finish.');
  const first = message.split('\n')[0].replace(/\s+/g, ' ').slice(0, 220);
  if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /Script execution timed out/i.test(first)) {
    return 'That code ran too long (over 1 second). Ask for a smaller count.';
  }
  if (code === 'ERR_SANDBOX_OUT_OF_MEMORY' || /out of memory|allocation failed|heap limit/i.test(first)) {
    return 'That code used too much memory. Ask for a smaller count.';
  }
  if (/Code generation from strings disallowed/i.test(first) || /WebAssembly is undefined/i.test(first)) {
    return 'That code tries to build new code, or to reach outside the table. Our server does not allow that.';
  }
  if (/require is not defined|fetch is not defined|process is not defined|fs is not defined|WebSocket is not defined/i.test(first)) {
    return 'That code asks for the network or the disk. Our server only runs it on the saved table.';
  }
  if (/not defined/i.test(first)) {
    return 'That code asks for something the sandbox does not run. Our server only runs it on the saved table.';
  }
  if (
    first === 'The code did not finish.'
    || first === 'Write a function named analyze.'
    || first === 'The code did not return a count.'
    || first === 'The result was too large.'
    || first === 'analyze must be synchronous (remove async or Promise).'
  ) {
    return first;
  }
  return `The code did not finish. ${first}`;
}

function gateSource(source) {
  const code = String(source ?? '').trim();
  if (!code) return { ok: false, error: 'The model did not write a function named analyze.' };
  if (code.length > MAX_SOURCE) return { ok: false, error: 'That code is too long. Ask for a smaller count.' };
  const stripped = stripCommentsForGate(code);
  if (FORBIDDEN.test(stripped)) {
    return { ok: false, error: 'That code asks for the network or the disk. Our server only runs it on the saved table.' };
  }
  if (FORBIDDEN_NATIVE_MEMORY.test(stripped)) {
    return { ok: false, error: 'That code tries to allocate raw binary buffers. Our server only runs plain table math.' };
  }
  return { ok: true, code };
}

export async function runInSandbox(source, { constantName, rows, timeoutMs = TIMEOUT_MS } = {}) {
  if (!IDENTIFIER.test(constantName || '')) {
    return { ok: false, error: 'That table is not on this page.' };
  }
  const normalized = normalizeAnalyzeExport(String(source ?? ''));
  const gated = gateSource(normalized);
  if (!gated.ok) return gated;

  let javascript = gated.code;
  try {
    javascript = stripTypeScriptTypes(gated.code, { mode: 'transform' });
  } catch {
    return { ok: false, error: 'That TypeScript could not be read. Ask again in different words.' };
  }
  const after = gateSource(javascript);
  if (!after.ok) return after;

  let dataLiteral;
  try {
    dataLiteral = JSON.stringify(JSON.stringify(rows));
  } catch {
    return { ok: false, error: 'The saved table could not be read.' };
  }

  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : TIMEOUT_MS;
  const hardWallMs = Math.max(effectiveTimeoutMs + 350, 450);
  const startedAt = performance.now();

  return new Promise((resolve) => {
    let settled = false;
    let child;
    let rssWatcher = null;
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      if (rssWatcher) clearInterval(rssWatcher);
      resolve({
        ...outcome,
        elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    };

    const killer = setTimeout(() => {
      finish({ ok: false, error: teachingError('', 'ERR_SCRIPT_EXECUTION_TIMEOUT') });
      try { child?.kill('SIGKILL'); } catch { /* ignore */ }
    }, hardWallMs);
    killer.unref?.();

    try {
      child = spawn(
        process.execPath,
        [
          `--max-old-space-size=${CHILD_MEMORY_MB}`,
          `--max-semi-space-size=${CHILD_SEMI_SPACE_MB}`,
          '-e',
          CHILD_SCRIPT,
        ],
        { env: {}, stdio: ['pipe', 'pipe', 'pipe'] },
      );
    } catch {
      finish({ ok: false, error: 'The sandbox could not start.' });
      return;
    }

    if (process.platform === 'linux' && child.pid) {
      const statusPath = `/proc/${child.pid}/status`;
      rssWatcher = setInterval(() => {
        if (settled) return;
        try {
          const statusText = readFileSync(statusPath, 'utf8');
          const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(statusText);
          if (match && Number(match[1]) > CHILD_MAX_RSS_KB) {
            finish({ ok: false, error: teachingError('', 'ERR_SANDBOX_OUT_OF_MEMORY') });
            try { child?.kill('SIGKILL'); } catch { /* ignore */ }
          }
        } catch {
          // Child may have already exited.
        }
      }, RSS_POLL_MS);
      rssWatcher.unref?.();
    }

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        finish({ ok: false, error: 'The result was too large.' });
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        return;
      }
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      if (stderr.length < 1024) {
        stderr += chunk.toString('utf8').slice(0, 1024 - stderr.length);
      }
    });

    child.once('error', () => {
      finish({ ok: false, error: 'The sandbox could not start.' });
    });

    child.once('close', (exitCode, signal) => {
      if (settled) return;
      if (stdout.trim()) {
        try {
          const msg = JSON.parse(stdout);
          if (!msg || typeof msg !== 'object') {
            finish({ ok: false, error: 'The code did not finish.' });
            return;
          }
          if (!msg.ok) {
            finish({ ok: false, error: teachingError(msg.error, msg.code) });
            return;
          }
          const envelope = JSON.parse(msg.raw);
          if (!envelope || typeof envelope !== 'object' || typeof envelope.ok !== 'boolean') {
            finish({ ok: false, error: 'The code did not finish.' });
            return;
          }
          if (!envelope.ok) {
            finish({ ok: false, error: teachingError(envelope.error) });
            return;
          }
          const value = JSON.parse(envelope.json);
          if (value === undefined) {
            finish({ ok: false, error: 'The code did not return a count.' });
            return;
          }
          finish({ ok: true, value });
          return;
        } catch {
          finish({ ok: false, error: 'The code did not finish.' });
          return;
        }
      }
      if (/out of memory|allocation failed|heap limit/i.test(stderr) || signal === 'SIGABRT' || exitCode === 134) {
        finish({ ok: false, error: teachingError('', 'ERR_SANDBOX_OUT_OF_MEMORY') });
        return;
      }
      finish({ ok: false, error: 'The code did not finish.' });
    });

    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({
      code: after.code,
      constantName,
      dataLiteral,
      timeoutMs: effectiveTimeoutMs,
      maxResult: MAX_RESULT,
    }));
  });
}
