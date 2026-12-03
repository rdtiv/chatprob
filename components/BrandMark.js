// The ChatProb mark: three bars in ink, cobalt, and warm amber. Colours come
// from the design tokens (styles/tokens.css) through the .brand-mark rules in
// styles/shell.css, so the mark follows light and dark without a second asset.
export default function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      <rect className="brand-mark-ink" x="1" y="12" width="5" height="9" rx="1.5" />
      <rect className="brand-mark-accent" x="8.5" y="5" width="5" height="16" rx="1.5" />
      <rect className="brand-mark-accent-2" x="16" y="9" width="5" height="12" rx="1.5" />
    </svg>
  );
}
