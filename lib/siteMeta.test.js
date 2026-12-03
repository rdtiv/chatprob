import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  HOME_DOCUMENT_TITLE,
  HOME_HEADLINE,
  HOME_LEDE,
  MODE_CARDS,
  homeDescription,
} from './coachCopy.js';
import {
  SHARE_IMAGE,
  SITE_NAME,
  SITE_ORIGIN,
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  absoluteUrl,
  labNameList,
  shareImageAlt,
  siteHeadTags,
  webManifest,
} from './siteMeta.js';

const file = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(file(path), 'utf8');
const bytes = (path) => readFileSync(file(path));

// Width, height and colour type from a PNG's first chunk. Colour type 2 is
// plain RGB (no transparency); 6 is RGB with an alpha channel.
function pngInfo(buffer) {
  assert.equal(buffer.subarray(1, 4).toString('latin1'), 'PNG', 'not a PNG file');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), colorType: buffer.readUInt8(25) };
}

const tags = siteHeadTags();
const content = (key) => {
  const found = tags.filter((tag) => tag.property === key || tag.name === key);
  assert.equal(found.length, 1, `${key} should appear exactly once`);
  return found[0].content;
};

test('the site lives at https://chatprob.com and every address in the tags is a full one', () => {
  assert.equal(SITE_ORIGIN, 'https://chatprob.com');
  assert.equal(absoluteUrl('/'), 'https://chatprob.com/');
  assert.equal(absoluteUrl('/og-image.png'), 'https://chatprob.com/og-image.png');
  for (const tag of tags) {
    const value = tag.href ?? tag.content;
    if (/^(\/|https?:)/.test(value)) {
      assert.ok(value.startsWith(`${SITE_ORIGIN}/`), `${value} is not on ${SITE_ORIGIN}`);
    }
  }
});

test('the head tags include an absolute og:image on chatprob.com, with its size and alt text', () => {
  assert.equal(content('og:image'), 'https://chatprob.com/og-image.png');
  assert.equal(content('twitter:image'), 'https://chatprob.com/og-image.png');
  assert.equal(content('og:image:width'), '1200');
  assert.equal(content('og:image:height'), '630');
  assert.equal(content('og:image:type'), 'image/png');
  assert.equal(content('og:image:alt'), shareImageAlt());
  assert.equal(content('twitter:image:alt'), shareImageAlt());
  assert.equal(content('twitter:card'), 'summary_large_image');
});

test('the title, description and address in the tags come from the lab list', () => {
  assert.equal(content('og:type'), 'website');
  assert.equal(content('og:site_name'), SITE_NAME);
  assert.equal(content('og:title'), HOME_DOCUMENT_TITLE);
  assert.equal(content('twitter:title'), HOME_DOCUMENT_TITLE);
  assert.equal(content('description'), homeDescription());
  assert.equal(content('og:description'), homeDescription());
  assert.equal(content('twitter:description'), homeDescription());
  assert.equal(content('og:url'), 'https://chatprob.com/');
  const canonical = tags.filter((tag) => tag.tag === 'link' && tag.rel === 'canonical');
  assert.equal(canonical.length, 1);
  assert.equal(canonical[0].href, 'https://chatprob.com/');
  // One line each, and no tag is written twice.
  for (const tag of tags) assert.equal(/\n/.test(tag.content ?? tag.href), false);
  const keys = tags.map((tag) => tag.property || tag.name || tag.rel);
  assert.equal(new Set(keys).size, keys.length);
});

test('the alt text names every lab in order, and follows a renamed or added lab', () => {
  const names = MODE_CARDS.map((lab) => lab.label);
  assert.equal(labNameList(), `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`);
  assert.ok(shareImageAlt().includes(HOME_HEADLINE));
  assert.ok(shareImageAlt().includes(labNameList()));
  const two = [{ label: 'One' }, { label: 'Two' }];
  assert.equal(labNameList(two), 'One and Two');
  assert.equal(labNameList([{ label: 'One' }]), 'One');
  assert.ok(shareImageAlt(two).includes('Two short labs: One and Two.'));
});

test('the home page writes every tag into the prebuilt page head', () => {
  const page = read('pages/index.js');
  assert.match(page, /import \{ siteHeadTags \} from '\.\.\/lib\/siteMeta'/);
  assert.match(page, /const HEAD_TAGS = siteHeadTags\(\)/);
  assert.match(page, /<Head>[\s\S]*<title>\{HOME_DOCUMENT_TITLE\}<\/title>[\s\S]*HEAD_TAGS\.map\([\s\S]*<\/Head>/);
  // Nothing on the page asks for data at request time, so the page stays a
  // prebuilt file and the tags are in the HTML a preview reader downloads.
  assert.equal(/getServerSideProps|getInitialProps/.test(page), false);
});

function hasTagWithAttributes(source, tagName, required) {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>`, 'g');
  const tags = [...source.matchAll(pattern)].map((match) => match[0]);
  return tags.some((tag) => required.every(([name, value]) => tag.includes(`${name}="${value}"`)));
}

test('the document links the icons and the manifest, and each file is there', () => {
  const doc = read('pages/_document.js');
  for (const [rel, href] of [
    ['icon', '/favicon.ico'],
    ['icon', '/favicon.svg'],
    ['icon', '/favicon-32.png'],
    ['apple-touch-icon', '/apple-touch-icon.png'],
    ['manifest', '/site.webmanifest'],
  ]) {
    assert.ok(hasTagWithAttributes(doc, 'link', [['rel', rel], ['href', href]]), `${rel} ${href} is not linked`);
    assert.ok(existsSync(file(`public${href}`)), `public${href} is missing`);
  }
});

test('the theme colours are the paper colours from the tokens, light and dark', () => {
  const tokens = read('styles/tokens.css');
  const papers = [...tokens.matchAll(/--paper: (#[0-9A-Fa-f]{6});/g)].map((match) => match[1]);
  assert.deepEqual(papers, [THEME_COLOR_LIGHT, THEME_COLOR_DARK]);
  const app = read('pages/_app.js');
  assert.ok(
    hasTagWithAttributes(app, 'meta', [
      ['name', 'theme-color'],
      ['content', THEME_COLOR_DARK],
      ['media', '(prefers-color-scheme: dark)'],
    ]),
    'dark theme-color meta tag is missing',
  );
  assert.ok(
    hasTagWithAttributes(app, 'meta', [
      ['name', 'theme-color'],
      ['content', THEME_COLOR_LIGHT],
    ]),
    'light theme-color meta tag is missing',
  );
});

test('the share card is a 1200 by 630 PNG under 300 KB', () => {
  assert.deepEqual(SHARE_IMAGE, { path: '/og-image.png', width: 1200, height: 630, type: 'image/png' });
  const card = bytes('public/og-image.png');
  const { width, height } = pngInfo(card);
  assert.deepEqual([width, height], [1200, 630]);
  assert.ok(card.length < 300 * 1024, `the card is ${card.length} bytes`);
});

test('the card source says what the lab list says: headline, supporting line, lab names in order, address', () => {
  const html = read('scripts/share-card.html');
  const body = html.slice(html.indexOf('<body>'));
  const text = body.replace(/<br>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(text.includes(HOME_HEADLINE), 'the headline is not the front door headline');
  const support = body.match(/<p class="support">([^<]+)<\/p>/)[1];
  assert.ok(HOME_LEDE.startsWith(support), 'the supporting line is not the first sentence of the front door lede');
  const labs = [...body.matchAll(/<li><b>(\d+)<\/b>([^<]+)<\/li>/g)].map((match) => `${match[1]} ${match[2]}`);
  assert.deepEqual(labs, MODE_CARDS.map((lab, index) => `${index + 1} ${lab.label}`));
  assert.match(body, /<p class="address">chatprob\.com<\/p>/);
  assert.equal(/!/.test(text), false);
});

test('the icons have the sizes their names promise', () => {
  assert.deepEqual(pngInfo(bytes('public/favicon-32.png')), { width: 32, height: 32, colorType: 6 });
  assert.deepEqual(pngInfo(bytes('public/icon-192.png')), { width: 192, height: 192, colorType: 6 });
  assert.deepEqual(pngInfo(bytes('public/icon-512.png')), { width: 512, height: 512, colorType: 6 });
  // The home-screen icon for iOS has no transparency: a solid paper square.
  assert.deepEqual(pngInfo(bytes('public/apple-touch-icon.png')), { width: 180, height: 180, colorType: 2 });
  // favicon.ico: an icon file (type 1) holding a 16px and a 32px image.
  const ico = bytes('public/favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const count = ico.readUInt16LE(4);
  const sizes = Array.from({ length: count }, (_, index) => ico.readUInt8(6 + 16 * index));
  assert.deepEqual(sizes, [16, 32]);
  for (let index = 0; index < count; index += 1) {
    const length = ico.readUInt32LE(6 + 16 * index + 8);
    const offset = ico.readUInt32LE(6 + 16 * index + 12);
    const { width, height } = pngInfo(ico.subarray(offset, offset + length));
    assert.deepEqual([width, height], [sizes[index], sizes[index]]);
  }
});

test('the manifest file is the manifest the code describes', () => {
  const manifest = JSON.parse(read('public/site.webmanifest'));
  assert.deepEqual(manifest, webManifest());
  assert.equal(manifest.name, 'ChatProb');
  assert.equal(manifest.short_name, 'ChatProb');
  assert.equal(manifest.theme_color, THEME_COLOR_LIGHT);
  assert.equal(manifest.background_color, THEME_COLOR_LIGHT);
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const { width, height } = pngInfo(bytes(`public${icon.src}`));
    assert.equal(`${width}x${height}`, icon.sizes);
    assert.equal(icon.type, 'image/png');
  }
});

test('the brand tile keeps the token colours', () => {
  const svg = read('public/favicon.svg');
  const tokens = read('styles/tokens.css');
  for (const colour of ['#F6F6F2', '#161C29', '#2454A6', '#C4731B']) {
    assert.ok(svg.includes(colour), `${colour} is missing from the icon`);
    assert.ok(tokens.includes(colour), `${colour} is not a token`);
  }
});

test('static icons, manifest, and share card declare Cache-Control headers', async () => {
  const config = (await import('../next.config.js')).default;
  const rules = await config.headers();
  const sources = new Set(rules.map((rule) => rule.source));
  for (const path of [
    '/favicon.svg',
    '/favicon.ico',
    '/favicon-32.png',
    '/apple-touch-icon.png',
    '/icon-192.png',
    '/icon-512.png',
    '/og-image.png',
    '/site.webmanifest',
  ]) {
    assert.ok(sources.has(path), `${path} has no Cache-Control header rule`);
    const rule = rules.find((entry) => entry.source === path);
    const cache = rule.headers.find((header) => header.key === 'Cache-Control');
    assert.ok(cache && /max-age=/.test(cache.value), `${path} Cache-Control header is missing max-age`);
  }
});
