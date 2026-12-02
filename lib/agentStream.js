// NDJSON stream reader for POST /api/agent.
// Handles chunk boundaries cleanly and passes each parsed event object
// to onEvent(event). Mirrors lib/chatStream.js conventions.

export async function readAgentStream(body, onEvent, { signal } = {}) {
  if (!body || typeof body.getReader !== 'function') {
    throw new Error('Agent response did not include a readable stream.');
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushLine = (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (parsed && typeof parsed === 'object') {
      onEvent(parsed);
    }
  };

  try {
    for (;;) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        flushLine(buffer.slice(0, newlineIdx));
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) flushLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released
    }
  }
}
