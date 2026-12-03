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

// Letters only, lower case, accents dropped: "Montréal" and "montreal" are
// the same name.
function fold(text) {
  return String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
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
  const where = fold(rest.join(','));
  const sameCity = fold(city) === fold(got);
  const sameWhere = !where || [data.region, data.country].some((part) => typeof part === 'string' && fold(part) === where);
  return sameCity && sameWhere ? null : placeName(data);
}
