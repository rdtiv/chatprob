// Keeps saved conversations inside localStorage quotas: old turns lose their
// top_logprobs (the card's alternatives) but keep token + logprob, so the
// heatmap, underline channel, stats, and fork detection all survive a reload.
// (Distinct from lib/contextWindow.js, which windows the OUTBOUND REQUEST by
// user-message turns; this prunes STORED data by assistant turns. Neither is
// a substitute for the other.)

export const KEEP_FULL_TURNS = 20;

export function pruneForStorage(messages, keepFullTurns = KEEP_FULL_TURNS) {
  const withCompletions = (messages || []).reduce((indices, message, index) => {
    if (message?.role === 'assistant' && Array.isArray(message.completions) && message.completions.length > 0) {
      indices.push(index);
    }
    return indices;
  }, []);

  // Errored/aborted turns carry completions from partial streams but must not
  // occupy a keep slot: the budget is decided over successful turns only. They
  // are still prunable, but only when genuinely old — anything at or after the
  // oldest kept successful turn stays full, or a seconds-old aborted partial
  // would reload wearing the "old enough" storage-limit copy.
  const countedIndices = withCompletions.filter((index) => (messages[index] || {}).error !== true);

  if (countedIndices.length <= keepFullTurns) return messages;

  const keepFrom = countedIndices.length - keepFullTurns;
  const keptCountedIndices = new Set(countedIndices.slice(keepFrom));
  const keepBoundary = countedIndices[keepFrom];

  const pruneIndices = new Set(
    withCompletions.filter((index) => !keptCountedIndices.has(index) && index < keepBoundary)
  );

  return messages.map((message, index) => {
    if (!pruneIndices.has(index)) return message;
    return {
      ...message,
      completions: message.completions.map((completion) => ({
        ...completion,
        alternativesPruned: true,
        tokenProbabilities: (completion.tokenProbabilities || []).map(({ token, logprob }) => ({
          token,
          logprob,
        })),
      })),
    };
  });
}

// What a reload reads back out of localStorage. `raw` is the saved string.
// Returns the messages, or null when there is nothing usable. A turn that was
// still arriving when the page went away comes back as a stopped turn: its
// partial text stays, its numbers do not. Everything else comes back as it
// was saved, field for field, so a conversation saved by an older version of
// the app (a tool turn from when Generate had the weather tool) still has
// what its cards need.
export function restoreSavedMessages(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  // Text that is not JSON throws, as it always has: the caller logs it and
  // starts with an empty chat.
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return null;
  // A save can be damaged (hand-edited, cut short, written by a broken
  // build). Anything that is not a message object is dropped, not rendered.
  const messages = parsed.filter((message) => message && typeof message === 'object' && !Array.isArray(message));
  return messages.map((message) => {
    if (!message.isStreaming) return message;
    const { isStreaming: _isStreaming, ...rest } = message;
    return { ...rest, error: true, aborted: true, usage: null, timing: null };
  });
}

// The tool round trip a saved reply carries, if any: the requests the model
// wrote and what came back for each. Reads the list form and the older
// single-call form. Generate no longer makes these turns (the Tools lab
// does), but it still shows the ones it saved.
export function toolRoundOf(message) {
  const many = (list, one) => {
    if (Array.isArray(list) && list.length > 0) return list;
    return one ? [one] : [];
  };
  const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const savedCalls = many(message?.toolCalls, message?.toolCall);
  const savedResults = many(message?.toolResults, message?.toolResult);
  // Calls and results pair up by position. A damaged entry drops its pair
  // rather than shifting the rest, and never reaches a card.
  const calls = [];
  const results = [];
  savedCalls.forEach((call, index) => {
    if (!isRecord(call)) return;
    calls.push(call);
    results.push(isRecord(savedResults[index]) ? savedResults[index] : null);
  });
  while (results.length > 0 && results[results.length - 1] == null) results.pop();
  return { calls, results: calls.length > 0 ? results : [], used: calls.length > 0 };
}
