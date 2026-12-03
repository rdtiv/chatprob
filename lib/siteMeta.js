// What a link to ChatProb says about itself: the address search engines
// should keep, and the tags chat apps and social sites read to draw a preview
// card. The words come from the lab list in coachCopy.js, so a renamed or
// reordered lab cannot leave a stale preview.
//
// Preview readers do not run JavaScript and want full addresses, so every
// address below starts with SITE_ORIGIN.
//
// The site is one page. Every address (the front door and each ?mode= lab
// link) is the same prebuilt HTML file, so every link shows the same card,
// title and description.

import {
  HOME_DOCUMENT_TITLE,
  HOME_HEADLINE,
  MODE_CARDS,
  homeDescription,
  homeEyebrow,
} from './coachCopy.js';

export const SITE_ORIGIN = 'https://chatprob.com';
export const SITE_NAME = 'ChatProb';

// Paper in light, the dark ground in dark: the same values as --paper in
// styles/tokens.css. The manifest and the icons use the light one.
export const THEME_COLOR_LIGHT = '#F6F6F2';
export const THEME_COLOR_DARK = '#131720';

// The share card. scripts/render-share-assets.mjs draws it from
// scripts/share-card.html.
export const SHARE_IMAGE = { path: '/og-image.png', width: 1200, height: 630, type: 'image/png' };

export function absoluteUrl(path = '/') {
  return new URL(path, SITE_ORIGIN).href;
}

// The lab names in order, as part of a sentence: "Call, Generate, …, and Agent".
export function labNameList(labs = MODE_CARDS) {
  const names = labs.map((lab) => lab.label);
  if (names.length < 3) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

// What the share card shows, for readers who cannot see it.
export function shareImageAlt(labs = MODE_CARDS) {
  return `${SITE_NAME}. ${HOME_HEADLINE} ${homeEyebrow(labs)}: ${labNameList(labs)}.`;
}

// The tags pages/index.js puts in the page head, in order. Each entry is one
// <meta> or <link>; `tag` says which and the rest are its attributes.
export function siteHeadTags(labs = MODE_CARDS) {
  const title = HOME_DOCUMENT_TITLE;
  const description = homeDescription(labs);
  const url = absoluteUrl('/');
  const image = absoluteUrl(SHARE_IMAGE.path);
  const alt = shareImageAlt(labs);
  return [
    { tag: 'meta', name: 'description', content: description },
    { tag: 'link', rel: 'canonical', href: url },
    { tag: 'meta', property: 'og:type', content: 'website' },
    { tag: 'meta', property: 'og:site_name', content: SITE_NAME },
    { tag: 'meta', property: 'og:title', content: title },
    { tag: 'meta', property: 'og:description', content: description },
    { tag: 'meta', property: 'og:url', content: url },
    { tag: 'meta', property: 'og:image', content: image },
    { tag: 'meta', property: 'og:image:type', content: SHARE_IMAGE.type },
    { tag: 'meta', property: 'og:image:width', content: String(SHARE_IMAGE.width) },
    { tag: 'meta', property: 'og:image:height', content: String(SHARE_IMAGE.height) },
    { tag: 'meta', property: 'og:image:alt', content: alt },
    { tag: 'meta', name: 'twitter:card', content: 'summary_large_image' },
    { tag: 'meta', name: 'twitter:title', content: title },
    { tag: 'meta', name: 'twitter:description', content: description },
    { tag: 'meta', name: 'twitter:image', content: image },
    { tag: 'meta', name: 'twitter:image:alt', content: alt },
  ];
}

// The web app manifest served at /site.webmanifest. public/site.webmanifest
// is this object written out by scripts/render-share-assets.mjs; a test keeps
// the two the same.
export function webManifest(labs = MODE_CARDS) {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: homeDescription(labs),
    start_url: '/',
    display: 'standalone',
    background_color: THEME_COLOR_LIGHT,
    theme_color: THEME_COLOR_LIGHT,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
