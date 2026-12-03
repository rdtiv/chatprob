// Synthetic operations data for the Agent tab.
// Lives strictly on the server — no customer PII, no external database,
// and consistent with ChatProb's support, billing, and plant-return world.

export const AGENT_ACCOUNTS = [
  {
    accountId: 'ACCT-1042',
    name: 'Maya Chen',
    email: 'maya.chen@northwind.example',
    plan: 'plus',
    status: 'active',
    tenureMonths: 14,
    recentOrderIds: ['ORD-7712'],
    openTicketCount: 1,
    lastBillingEvents: [
      { date: '2026-11-01', type: 'subscription', amountUsd: 29.0, status: 'settled', note: 'Plus monthly plan' },
      { date: '2026-11-18', type: 'hardware_order', amountUsd: 112.0, status: 'settled', note: 'Order ORD-7712' },
    ],
  },
  {
    accountId: 'ACCT-2088',
    name: 'Devon Ortiz',
    email: 'devon.ortiz@northwind.example',
    plan: 'classic',
    status: 'active',
    tenureMonths: 7,
    recentOrderIds: ['ORD-7745'],
    openTicketCount: 2,
    lastBillingEvents: [
      { date: '2026-11-03', type: 'subscription', amountUsd: 49.0, status: 'settled', note: 'Classic monthly plan' },
      { date: '2026-11-03', type: 'subscription', amountUsd: 49.0, status: 'settled', note: 'Duplicate processor capture — same invoice #INV-9921' },
      { date: '2026-11-03', type: 'tax', amountUsd: 4.04, status: 'settled', note: 'Sales tax on duplicate invoice #INV-9921 (8.25%)' },
    ],
  },
  {
    accountId: 'ACCT-3190',
    name: 'Beacon Plant Ops',
    email: 'ops@beaconplant.example',
    plan: 'commercial',
    status: 'active',
    tenureMonths: 26,
    recentOrderIds: ['ORD-7801', 'ORD-7820'],
    openTicketCount: 1,
    lastBillingEvents: [
      { date: '2026-11-12', type: 'hardware_order', amountUsd: 384.0, status: 'settled', note: 'Order ORD-7801 (commercial invoice)' },
      { date: '2026-11-24', type: 'hardware_order', amountUsd: 165.0, status: 'settled', note: 'Order ORD-7820' },
    ],
  },
];

export const AGENT_ORDERS = [
  {
    orderId: 'ORD-7712',
    accountId: 'ACCT-1042',
    orderDate: '2026-11-18',
    shipDate: '2026-11-19',
    deliveredDate: '2026-11-22',
    status: 'delivered',
    carrier: 'UPS Ground',
    destinationCity: 'Denver',
    items: [
      { partId: 'PART-CLIP-4', partName: 'Adhesive mounting clip (pack of 10)', qty: 4, unitPriceUsd: 18.0 },
      { partId: 'PART-BRKT-7', partName: 'Steel wall bracket', qty: 2, unitPriceUsd: 20.0 },
    ],
    trackingNote: 'Delivered to front porch on 2026-11-22. Customer opened a return inquiry on 2026-11-29.',
  },
  {
    orderId: 'ORD-7745',
    accountId: 'ACCT-2088',
    orderDate: '2026-10-14',
    shipDate: '2026-10-15',
    deliveredDate: '2026-10-19',
    status: 'delivered',
    carrier: 'USPS Priority',
    destinationCity: 'Austin',
    items: [
      { partId: 'PART-HUB-2', partName: 'Sensor bridge hub', qty: 1, unitPriceUsd: 89.0 },
    ],
    trackingNote: 'Delivered on time. No return filed.',
  },
  {
    orderId: 'ORD-7801',
    accountId: 'ACCT-3190',
    orderDate: '2026-11-12',
    shipDate: '2026-11-13',
    deliveredDate: '2026-11-16',
    status: 'return_received_at_dock',
    carrier: 'FedEx Freight',
    destinationCity: 'Fort Worth',
    items: [
      { partId: 'PART-SEAL-9', partName: 'High-temp silicone gasket seal', qty: 12, unitPriceUsd: 22.0 },
      { partId: 'PART-CLIP-4', partName: 'Adhesive mounting clip (pack of 10)', qty: 6, unitPriceUsd: 20.0 },
    ],
    trackingNote: 'Returned cartons logged at receiving dock on 2026-11-28. Packing count short by 2 gaskets.',
  },
  {
    orderId: 'ORD-7820',
    accountId: 'ACCT-3190',
    orderDate: '2026-11-24',
    shipDate: '2026-11-25',
    deliveredDate: null,
    status: 'in_transit_delayed',
    carrier: 'UPS Ground',
    destinationCity: 'Denver',
    items: [
      { partId: 'PART-BRKT-7', partName: 'Steel wall bracket', qty: 5, unitPriceUsd: 33.0 },
    ],
    trackingNote: 'Held at Denver regional hub due to weather disruption since 2026-11-30.',
  },
];

export const AGENT_RMA_LOG = {
  'PART-CLIP-4': {
    partId: 'PART-CLIP-4',
    partName: 'Adhesive mounting clip (pack of 10)',
    recentReturnsLast30Days: 41,
    knownDefectBatch: 'LOT-26-W46',
    defectSummary: 'Backing adhesive peels in cold or dry climates on lots shipped between 2026-11-10 and 2026-11-24.',
    replacementInStock: true,
    remakeLeadDays: 2,
    recommendedAction: 'Eligible for free expedited replacement from revised lot LOT-26-W48 or full part refund.',
  },
  'PART-SEAL-9': {
    partId: 'PART-SEAL-9',
    partName: 'High-temp silicone gasket seal',
    recentReturnsLast30Days: 3,
    knownDefectBatch: null,
    defectSummary: 'No widespread defect detected. Recent returns were minor packing-count discrepancies.',
    replacementInStock: false,
    remakeLeadDays: 9,
    recommendedAction: 'Standard inspection required; stock is depleted so a remake takes 9 business days.',
  },
  'PART-BRKT-7': {
    partId: 'PART-BRKT-7',
    partName: 'Steel wall bracket',
    recentReturnsLast30Days: 1,
    knownDefectBatch: null,
    defectSummary: 'Normal baseline return rate. No active defect alert.',
    replacementInStock: true,
    remakeLeadDays: 3,
    recommendedAction: 'Standard warranty terms apply.',
  },
  'PART-HUB-2': {
    partId: 'PART-HUB-2',
    partName: 'Sensor bridge hub',
    recentReturnsLast30Days: 2,
    knownDefectBatch: null,
    defectSummary: 'No active defect alert.',
    replacementInStock: true,
    remakeLeadDays: 4,
    recommendedAction: 'Standard 30-day return window applies.',
  },
};

export const AGENT_POLICIES = {
  refund: {
    topic: 'refund',
    title: 'Hardware & Order Refund Policy',
    rules: [
      'Standard return window is 30 days from delivery date.',
      'Frontline support may approve refunds or credits up to $150.00 USD without manager sign-off.',
      'Refunds or credits above $150.00 USD require a human supervisor approval before funds move.',
      'When a part belongs to a confirmed defect batch, return shipping is waived and a full refund is allowed even if opened.',
      'Support agents cannot directly execute card refunds through read-only lookup tools — billing execution happens in the payment portal by a human or authorized write service.',
    ],
  },
  replacement: {
    topic: 'replacement',
    title: 'Replacement & Expedited Remake Policy',
    rules: [
      'Parts tied to a confirmed defect batch qualify for a free expedited replacement (2-day shipping) when revised stock is available.',
      'If replacement stock is unavailable and remake lead time exceeds 7 business days, offer the customer the choice between waiting for the remake or taking an account credit.',
      'Commercial accounts (plan: commercial) prefer expedited remake only when lead time is 5 business days or less; otherwise credit is recommended unless the plant requests a rush build.',
    ],
  },
  duplicate_charge: {
    topic: 'duplicate_charge',
    title: 'Duplicate Billing Charge Policy',
    rules: [
      'Confirmed duplicate processor captures on the same invoice must be refunded in full, including any duplicate sales tax collected.',
      'Duplicate-charge refunds under $150.00 USD are pre-approved for frontline support without manager escalation.',
      'Always verify both the base duplicate charge and any associated duplicate tax line before quoting the exact credit total.',
    ],
  },
  shipping_delay: {
    topic: 'shipping_delay',
    title: 'Weather & Carrier Delay Policy',
    rules: [
      'Carrier weather holds do not qualify for an automatic refund while the parcel is still in transit.',
      'If a shipment is delayed more than 4 days past its ship date, support may offer a $15 courtesy credit once delivery is confirmed.',
    ],
  },
};

// One order by its exact id, or null. The Agent's lookup_order tool and the
// public order route of the Call lab (lib/callApi.js) both look orders up
// here, so the two labs read the same made-up records.
export const ORDER_ID_PATTERN = /^ORD-\d{4}$/;

export function findAgentOrder(orderId) {
  if (typeof orderId !== 'string') return null;
  return AGENT_ORDERS.find((item) => item.orderId === orderId) ?? null;
}
