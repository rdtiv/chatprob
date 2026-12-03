// A left click with no modifier key: the kind our own handlers take over.
// Anything else (middle click, Ctrl or Cmd click) is left to the browser, so
// a link still opens in a new tab.
export function isPlainClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
