// GET /api/call/weather?city=Denver: the weather API of the Call lab.
// No model is involved. Every rule (GET only, one blank, what counts as a
// city, the cache, the courtesy limit, the status codes) is in lib/callApi.js.

import { sendCallResponse, sharedCallApi, toCallRequest } from '../../../lib/callApi';

// The request carries nothing but its address: never read a body.
export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  sendCallResponse(res, await sharedCallApi().handleWeather(toCallRequest(req, res)));
}
