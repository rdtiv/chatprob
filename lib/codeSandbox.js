// Runs model-written TypeScript against one saved table.
//
// The table is parsed inside the vm context. Host objects are not passed
// in. Building code from strings and Wasm are off. require, fetch, fs,
// and process are not bindings of that context. The only value that
// comes back is the JSON text of analyze().

import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const TIMEOUT_MS = 1000;
const MAX_SOURCE = 12000;
const MAX_RESULT = 20000;

const FORBIDDEN = /\b(process|require|fetch|XMLHttpRequest|WebSocket|Function|eval|WebAssembly|globalThis|global|module|exports|Buffer|setTimeout|setInterval|setImmediate|queueMicrotask|child_process|fs|import|Deno|Bun)\b/;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function extractTypeScript(text) {
  const source = String(text ?? '');
  const fence = source.match(/```(?:ts|typescript|js|javascript)?\s*([\s\S]*?)```/i);
  const code = (fence ? fence[1] : source).trim();
  if (!code.includes('function analyze') && !code.includes('analyze =')) return null;
  return code;
}

// Removes // and /* */ comments outside string literals so ordinary English
// words in comments (like "// process each row") do not trigger FORBIDDEN,
// while string literals stay intact for the check.
export function stripCommentsForGate(source) {
  let out = '';
  let i = 0;
  let state = 'code';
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
      if (c === '"' || c === "'" || c === '`') {
        state = c;
        out += c;
        i += 1;
        continue;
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
    if (c === '\\') {
      out += c + (next ?? '');
      i += 2;
      continue;
    }
    if (c === state) {
      state = 'code';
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

function teachingError(error) {
  const message = String(error?.message || error || 'The code did not finish.');
  const first = message.split('\n')[0].replace(/\s+/g, ' ').slice(0, 220);
  if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /Script execution timed out/i.test(first)) {
    return 'That code ran too long (over 1 second). Ask for a smaller count.';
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
  return `The code did not finish. ${first}`;
}

function gateSource(source) {
  const code = String(source ?? '').trim();
  if (!code) return { ok: false, error: 'The model did not write a function named analyze.' };
  if (code.length > MAX_SOURCE) return { ok: false, error: 'That code is too long. Ask for a smaller count.' };
  if (FORBIDDEN.test(stripCommentsForGate(code))) {
    return { ok: false, error: 'That code asks for the network or the disk. Our server only runs it on the saved table.' };
  }
  return { ok: true, code };
}

export function runInSandbox(source, { constantName, rows, timeoutMs = TIMEOUT_MS } = {}) {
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

  const wrapped = `'use strict';
const console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
const ${constantName} = JSON.parse(${dataLiteral});
${after.code}
if (typeof analyze !== 'function') throw new Error('Write a function named analyze.');
const __result = JSON.stringify(analyze());
if (typeof __result !== 'string' || __result.length > ${MAX_RESULT}) throw new Error('The result was too large.');
__result`;

  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });
  const startedAt = performance.now();
  try {
    const script = new vm.Script(wrapped, { filename: 'analyze.js' });
    const raw = script.runInContext(context, { timeout: timeoutMs, displayErrors: false });
    const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt));
    const value = JSON.parse(raw);
    if (value === undefined) return { ok: false, error: 'The code did not return a count.', elapsedMs };
    return { ok: true, value, elapsedMs };
  } catch (error) {
    const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt));
    return { ok: false, error: teachingError(error), elapsedMs };
  }
}
