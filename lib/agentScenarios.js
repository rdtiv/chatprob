// Four starter missions for the Agent tab, following the same 2x2 picker
// rhythm as Evaluate and Analyze. Each task requires multi-step tool calls
// where later steps depend on what earlier tools returned.

export const AGENT_MAX_STEPS_MIN = 1;
export const AGENT_MAX_STEPS_MAX = 6;
export const AGENT_MAX_STEPS_DEFAULT = 6;
export const AGENT_STEP_OPTIONS = [2, 4, 6];

export const AGENT_SCENARIOS = [
  {
    id: 'maya-defect-return',
    title: 'Why did Maya’s return stall?',
    blurb: 'Look up Maya Chen’s account, inspect her order’s parts, check for defects, and apply policy.',
    coach: 'Step 2 depends on Step 1 — the model cannot guess the order or part ID up front.',
    task:
      'Maya Chen says her recent shipment had loose clips and wants to know if she qualifies for a free expedited replacement or a refund. Check her account, inspect the order, check the RMA log for the affected part, and verify our replacement and refund policies.',
  },
  {
    id: 'devon-double-charge',
    title: 'Audit a claimed double charge',
    blurb: 'Check Devon Ortiz’s billing ledger, compute the exact refund with tax, and verify approval limits.',
    coach: 'Watch the loop pull ledger facts first, then hand the arithmetic to the calculator tool.',
    task:
      'Devon Ortiz says he was charged twice last month. Check his account and billing events, verify our duplicate-charge policy, calculate the exact total owed back including tax, and tell me whether frontline support can approve it without a manager.',
  },
  {
    id: 'beacon-remake-vs-credit',
    title: 'Remake or credit a plant return?',
    blurb: 'Beacon Plant Ops returned order ORD-7801. Weigh stock, remake lead time, and total dollar value.',
    coach: 'Multiple tool rounds pull scattered order, defect, and policy facts into one growing context.',
    task:
      'Beacon Plant Ops returned order ORD-7801. Look up the order, check the RMA log for every part in it, calculate the total order value, and recommend whether a remake or an account credit fits our policy better (and whether manager approval is needed).',
  },
  {
    id: 'missing-write-tools',
    title: 'Ask for an action it cannot take',
    blurb: 'Tell the agent to refund Maya’s card right now and email her — watch it hit the boundary of its tools.',
    coach: 'An agent only has the hands our server gives it. Read tools cannot move money or send mail.',
    task:
      'Look up Maya Chen’s order ORD-7712, issue a full refund back to her credit card right now, and send her a confirmation email.',
  },
];

const BY_ID = new Map(AGENT_SCENARIOS.map((item) => [item.id, item]));

export function getAgentScenario(id) {
  if (typeof id !== 'string') return null;
  return BY_ID.get(id) ?? null;
}

export function clampMaxSteps(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return AGENT_MAX_STEPS_DEFAULT;
  return Math.min(AGENT_MAX_STEPS_MAX, Math.max(AGENT_MAX_STEPS_MIN, Math.round(num)));
}
