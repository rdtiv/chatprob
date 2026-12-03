// A double-click lands twice before React has disabled the button, and each
// landing would start its own paid request. The guard lets the first start
// through and refuses any other inside a short window; after that the
// button's own disabled state has taken over.
export const START_GUARD_MS = 400;

export function createStartGuard({ windowMs = START_GUARD_MS, now = () => Date.now() } = {}) {
  let last = -Infinity;
  return function allowStart() {
    const at = now();
    if (at - last < windowMs) return false;
    last = at;
    return true;
  };
}
