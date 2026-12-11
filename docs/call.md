# Call

Lab 1 of 7. Open it at `/?mode=call`.

An API call is a question one program asks another, in a strict format. The answer comes back as data, not as prose. No language model is involved in this lab, which is the point: you see what ordinary software does before a model enters the picture.

**The catch: Exact ≠ flexible.** The program answers only the question it was built for, and only when the question is filled in exactly.

## Try it

1. Pick **Get Denver's weather**. The request is on screen as an address with one blank: `GET /api/call/weather?city=Denver`. Under it, each part is named: where it goes, what you are asking for, and the blank you filled in.
2. Press **Send the request**. The response has a status code (`200` means it worked), the time it took, and labeled fields: Place, Conditions, Temperature, Feels like, Wind, Humidity, Local time and Observed, plus a note naming the live weather service. Place gives the city, the region and the country, for example `Denver, Colorado, United States of America`. **See the raw data** shows the same answer as JSON, the text format programs use for labeled data.
3. Press **Send it again**. The fields come back in the same shape. That is the difference from lab 2, where the same prompt gets three different replies.
4. Under **Now change something**, try **Misspell the city**. The status changes to `404` and the response says nothing was found. The program did not guess what you meant.
5. Try **Ask "Do I need an umbrella?"**. The program has no blank for a question in plain English, so it cannot answer one. A language model can, which is where lab 2 starts.
6. Type `Denver, France` over the blank and stop before sending. A note says whose response is still on screen: "Still showing the response for “Do I need an umbrella?”. Send the request to see what “Denver, France” gets." The button reads **Send the request** again.
7. Send it. The weather service matches names loosely, and the response says so. When this page was written it read: "You asked for “Denver, France”. The weather service matched that to Denver, Victoria, Australia." A loose match is labeled as one. It is not passed off as the place you asked for.

The other three examples make the same points one at a time: **Ask twice**, **Ask for a city that isn't real** and **Ask in plain English**.

The receipt line reads `No model involved · status 200 in 94 ms · free`. Your time will differ.

**See the exact request** shows the one line your browser sent and says how far it got: it did not reach our server, our server stopped it before looking anything up, or our server looked the answer up.

## What the status codes mean here

| Status | Meaning in this lab |
| --- | --- |
| `200` | Found. The data is in the response. |
| `400` | The blank was left empty, was too long, or was not in the form the program expects. |
| `404` | The form was fine, but there is no such city or order. |
| `405` | The request was not a `GET`. These two addresses only answer `GET`. |
| `429` | Too many requests in a minute. Wait and send again. |
| `502` | The weather service our server asks did not answer properly. |
| `503` | The weather key is not set on the server. |

Next: [Generate](generate.md), lab 2 of 6, where a language model answers the question this program could not.

## For maintainers

- **Routes.** `GET /api/call/weather?city=` and `GET /api/call/order?id=`, in `pages/api/call/`. Both hand the work to `lib/callApi.js`. Each takes one blank and no body.
- **Response shape.** Success is `{ ok: true, data }`. Failure is `{ ok: false, error: { code, message } }`. The status code and the shape always agree.
- **Weather.** Real, from WeatherAPI.com, through `lib/weather.js`. It needs `WEATHER_API_KEY`. The data has eleven fields: `location`, `region`, `country`, `local_time`, `last_updated`, `condition`, `temp_f`, `temp_c`, `feels_like_f`, `wind_mph` and `humidity`. An answer for one city is kept for ten minutes, so asking twice does not call the service twice, and the `Cache-Control` header on a kept answer counts down the time it has left. A city is 2 to 60 characters and at most five words; a sixth word is a `400`. An answer that names a place and holds no reading is a `502` and is not kept.
- **Orders.** Made up, from `lib/agentData.js`, the same records the Agent lab reads. An id is `ORD-` and four digits, matched exactly: `ord-7712` is a `400`.
- **Limits.** One address may send 30 requests a minute and 120 over 10 minutes, and one server instance makes at most 60 real weather lookups a minute. In production, the same per-IP burst and 10-minute limits are enforced at the edge via Vercel Firewall rules synced from `lib/rateLimit.js`, with the in-process counters in `lib/callApi.js` acting as the local backstop.
- **Screen.** `components/CallWorkbench.js`. The examples, the labeled parts of the request and the reading of a response are in `lib/callLab.js`. `lib/place.js` writes the Place row and spots a loose match; the Agent lab's weather tool uses it too.
- **Tests.** `lib/callApi.test.js` and `lib/callLab.test.js`.
