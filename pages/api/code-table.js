import { resolveCodeTable } from '../../lib/codeRun';
import { enforceRateLimit } from '../../lib/rateLimit';

// Read-only full view of one saved Analyze CSV so visitors can scroll through
// every row on our server and verify nothing is hidden or pre-cooked.
export default function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!enforceRateLimit(req, res, 'table')) {
    return;
  }
  const rawId = Array.isArray(req.query?.datasetId)
    ? req.query.datasetId[0]
    : req.query?.datasetId;
  const result = resolveCodeTable(rawId);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).json({
    datasetId: result.datasetId,
    constant: result.constant,
    file: result.file,
    fields: result.fields,
    rowCount: result.rowCount,
    sampleSize: result.sampleSize,
    rows: result.rows,
  });
}
