// GET /api/call/order?id=ORD-7712: the order API of the Call lab. The orders
// are the made-up records the Agent lab's tools read (lib/agentData.js).
// No model is involved. Every rule is in lib/callApi.js.

import { sendCallResponse, sharedCallApi, toCallRequest } from '../../../lib/callApi';

// The request carries nothing but its address: never read a body.
export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  sendCallResponse(res, await sharedCallApi().handleOrder(toCallRequest(req, res)));
}
