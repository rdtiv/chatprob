// Draws the link-preview card and the site icons into public/, and writes the
// web app manifest beside them.
//
//   public/og-image.png          1200 × 630, a screenshot of scripts/share-card.html
//   public/favicon.ico           16 and 32 px, from public/favicon.svg (16 px redrawn below)
//   public/favicon-32.png        32 px
//   public/apple-touch-icon.png  180 px, solid paper background
//   public/icon-192.png          192 px
//   public/icon-512.png          512 px
//   public/site.webmanifest      from webManifest() in lib/siteMeta.js
//
// Run it by hand after changing the card, the brand mark, or the lab names.
// It is not part of the build or the tests, and it needs two things the app
// does not: Playwright with its Chromium, and a network connection for the
// headline font. From the repo root:
//
//   npm install --no-save playwright
//   npx playwright install chromium
//   node scripts/render-share-assets.mjs
//
// Then open the new files and look at them before committing.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { SHARE_IMAGE, THEME_COLOR_LIGHT, webManifest } from '../lib/siteMeta.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const out = (name) => path.join(publicDir, name);

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

const browser = await chromium.launch();

// --- The card -------------------------------------------------------------
{
  const page = await browser.newPage({
    viewport: { width: SHARE_IMAGE.width, height: SHARE_IMAGE.height },
    deviceScaleFactor: 1,
  });
  await page.goto(pathToFileURL(path.join(here, 'share-card.html')).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  // A card drawn in a fallback font looks plausible, so check instead of trusting it.
  const missing = await page.evaluate(() => ['104px "Newsreader"', '32px "Geist"', '19px "Geist Mono"']
    .filter((font) => !document.fonts.check(font)));
  if (missing.length) {
    await browser.close();
    console.error(`These fonts did not load, so the card was not written: ${missing.join(', ')}`);
    process.exit(1);
  }
  await page.screenshot({ path: out(SHARE_IMAGE.path.slice(1)) });
  await page.close();
}

// --- The icons --------------------------------------------------------------
// One drawing, public/favicon.svg, at each size. Its bars sit on whole pixels
// at 32px. `solid` fills the corners with paper: iOS draws its own rounded
// corners and shows transparency as black.
const mark = await readFile(out('favicon.svg'), 'utf8');

// At 16px the same drawing would land between pixels and blur, so the
// smallest icon is redrawn on a 16-pixel grid: three bars, each 3 wide.
const mark16 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <rect width="16" height="16" rx="3.5" fill="#F5F3EC"/>
  <rect x="3" y="8" width="3" height="5" rx="0.75" fill="#B4532E"/>
  <rect x="7" y="3" width="3" height="10" rx="0.75" fill="#1F1E1B"/>
  <rect x="11" y="6" width="3" height="7" rx="0.75" fill="#1F1E1B" opacity=".45"/>
</svg>`;

async function icon(size, { solid = false, drawing = mark } = {}) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><style>
    html, body { margin: 0; width: ${size}px; height: ${size}px; background: ${solid ? THEME_COLOR_LIGHT : 'transparent'}; }
    svg { display: block; width: ${size}px; height: ${size}px; }
  </style>${drawing}`);
  const png = await page.screenshot({ omitBackground: !solid });
  await page.close();
  return png;
}

// An .ico file is a short index followed by the images themselves; every
// current browser accepts PNG images inside it.
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0); // width
    entry.writeUInt8(size, 1); // height
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

const png16 = await icon(16, { drawing: mark16 });
const png32 = await icon(32);
await writeFile(out('favicon.ico'), ico([{ size: 16, png: png16 }, { size: 32, png: png32 }]));
await writeFile(out('favicon-32.png'), png32);
await writeFile(out('apple-touch-icon.png'), await icon(180, { solid: true }));
await writeFile(out('icon-192.png'), await icon(192));
await writeFile(out('icon-512.png'), await icon(512));

await browser.close();

// --- The manifest -----------------------------------------------------------
await writeFile(out('site.webmanifest'), `${JSON.stringify(webManifest(), null, 2)}\n`);

console.log('Wrote the share card, the icons and the manifest to public/. Look at them before committing.');
