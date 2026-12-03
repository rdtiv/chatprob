// Place names, as the weather service gives them and as people type them.
// Used by the Call lab (what the learner asked for) and by the Agent's
// weather tool (what the model asked for). No DOM, no network.

// A place as the weather service names it: city, region, country. A part it
// left out is left out; a region that only repeats the city is not said twice.
export function placeName(data) {
  const parts = [];
  for (const part of [data?.location, data?.region, data?.country]) {
    if (typeof part !== 'string' || !part.trim()) continue;
    if (parts.some((had) => fold(had) === fold(part))) continue;
    parts.push(part.trim());
  }
  return parts.join(', ');
}

// Letters only, lower case, accents and abbreviation periods dropped:
// "Montréal" and "montreal", or "D.C." and "dc", normalize the same way.
function fold(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\./g, '')
    .toLowerCase()
    .trim();
}

// Common state and province abbreviations matched against `data.region`.
const REGION_ALIASES = Object.freeze({
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california',
  co: 'colorado', ct: 'connecticut', de: 'delaware', dc: 'district of columbia',
  fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois',
  in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana',
  me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan', mn: 'minnesota',
  ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada',
  nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico', ny: 'new york',
  nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma',
  or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina',
  sd: 'south dakota', tn: 'tennessee', tx: 'texas', ut: 'utah', vt: 'vermont',
  va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming',
  ab: 'alberta', bc: 'british columbia', mb: 'manitoba', nb: 'new brunswick',
  nl: 'newfoundland and labrador', ns: 'nova scotia', nt: 'northwest territories',
  nu: 'nunavut', on: 'ontario', pe: 'prince edward island', qc: 'quebec',
  sk: 'saskatchewan', yt: 'yukon',
});

// Common country abbreviations and provider variants matched against `data.country`.
const COUNTRY_ALIASES = Object.freeze({
  us: 'united states',
  usa: 'united states',
  'united states': 'united states',
  'united states of america': 'united states',
  uk: 'united kingdom',
  gb: 'united kingdom',
  'united kingdom': 'united kingdom',
  uae: 'united arab emirates',
  ca: 'canada',
  de: 'germany',
  in: 'india',
  fr: 'france',
  es: 'spain',
  it: 'italy',
  jp: 'japan',
  au: 'australia',
  mx: 'mexico',
  br: 'brazil',
  nl: 'netherlands',
  ch: 'switzerland',
  se: 'sweden',
  ie: 'ireland',
  nz: 'new zealand',
  kr: 'south korea',
  cn: 'china',
  sg: 'singapore',
});

function matchesPart(askedPart, actualPart, aliases) {
  if (typeof actualPart !== 'string' || !actualPart.trim()) return false;
  const target = fold(actualPart);
  if (askedPart === target) return true;
  const askedCanon = aliases[askedPart] || askedPart;
  const targetCanon = aliases[target] || target;
  return askedCanon === targetCanon;
}

// Was the place that came back the place that was asked for? The weather
// service matches names loosely: ask for "Gotham" and it answers with Gotham
// Bridge, ask for "Denver, France" and it answers with Denver, Victoria.
// Returns the name it answered for when that differs, or null.
//   - the city has to be the same name
//   - anything after a comma has to be the region or the country it gave
export function placeMismatch(asked, data) {
  const wanted = String(asked ?? '').trim();
  const got = typeof data?.location === 'string' ? data.location.trim() : '';
  if (!wanted || !got) return null;
  const [city, ...rest] = wanted.split(',');
  const extras = rest.map((part) => fold(part)).filter(Boolean);
  const sameCity = fold(city) === fold(got);
  const sameWhere = extras.every((part) => (
    matchesPart(part, data.region, REGION_ALIASES) ||
    matchesPart(part, data.country, COUNTRY_ALIASES)
  ));
  return sameCity && sameWhere ? null : placeName(data);
}
