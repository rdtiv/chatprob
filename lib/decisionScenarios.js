// The four Decide examples, in the order the cards show them.
// Questions live here and are chosen by id on the server. The browser
// may send an example id and the text; it may not send a question list.
//
// `changes` are the "Now change something" chips: each one replaces exactly
// one field of the example's text and scores it again.

import { TRIAGE_SCENARIO } from './triageFixture.js';
import { TEXT_LIMITS, cleanText, resolveTicketState, TICKET_STATE_ERROR } from './ticketState.js';

export const DEFAULT_SCENARIO_ID = 'account-lockout-no-refund';

export const UNKNOWN_SCENARIO_ERROR = 'That example is not one this page can score.';

export const FOREIGN_QUESTIONS_ERROR =
  'Questions stay on our server. Send the example and the text, not a question list.';

export const EMAIL_STATE_ERROR = 'The mail needs a from address, a subject, and a body.';

export const ASK_STATE_ERROR = 'The question needs the words they asked.';

const FROM_LIMIT = 120;
const ASK_LIMIT = TEXT_LIMITS.message;

const TICKET_HINT = 'Edit the subject or message, then score it again.';

const SUPPORT_LINES = {
  choiceReject: 'Reject a queue below',
  choiceAuto: 'Auto-route a queue at',
  choiceAutoHint: 'Checked after reject. A picked queue under this line is named, then escalated.',
  score: 'Escalate when severity reaches',
  scoreHint: '3 is the top of the rubric. Past 3, severity stops forcing an escalate.',
  booleanYes: 'Call a refund a clear yes at',
};

const SUPPORT_QUESTIONS = TRIAGE_SCENARIO.questions;

export const DECISION_SCENARIOS = [
  {
    id: DEFAULT_SCENARIO_ID,
    cardTitle: 'Can’t get in',
    blurb: 'Locked out after a password reset. Trip tomorrow. No refund ask.',
    surface: 'ticket',
    editHint: TICKET_HINT,
    state: TRIAGE_SCENARIO.state,
    questions: SUPPORT_QUESTIONS,
    judge: 'support',
    lines: SUPPORT_LINES,
    changes: [
      {
        id: 'refund',
        label: 'Add a refund request',
        field: 'message',
        value:
          'I reset my password twice and still get locked out. I have a trip tomorrow and need into my account. I want my money back for this month.',
      },
      {
        id: 'no-deadline',
        label: 'Take out the deadline',
        field: 'message',
        value: 'I reset my password twice and still get locked out. Not asking for money back — just help.',
      },
      {
        id: 'first-ticket',
        label: 'Make it their first ticket',
        field: 'previousTickets',
        value: 0,
      },
    ],
  },
  {
    id: 'cancel-my-plan',
    cardTitle: 'Cancel my plan',
    blurb: 'Wants out — or a pause — or the double charge fixed. Hard to tell.',
    surface: 'ticket',
    editHint: TICKET_HINT,
    state: {
      subject: 'Please cancel my plan',
      message:
        'Please cancel. Unless you can fix the streaming — it freezes every night. Also I think you billed me twice last month. Or just pause me for now. I’m not sure.',
      plan: 'standard',
      previousTickets: 1,
    },
    questions: SUPPORT_QUESTIONS,
    judge: 'support',
    lines: SUPPORT_LINES,
    changes: [
      {
        id: 'cancel-only',
        label: 'Ask only to cancel',
        field: 'message',
        value: 'Please cancel my plan today. Nothing is wrong, I just do not need it any more.',
      },
      {
        id: 'charge-only',
        label: 'Ask only about the double charge',
        field: 'message',
        value: 'I think you billed me twice last month. Please look into it and send back the extra charge.',
      },
      {
        id: 'vague-subject',
        label: 'Change the subject to “Help”',
        field: 'subject',
        value: 'Help',
      },
    ],
  },
  {
    id: 'parts-came-back',
    cardTitle: 'Parts came back',
    blurb: 'Dock mail about a return. Which desk owns it?',
    surface: 'email',
    editHint: 'Edit the subject or body, then score it again.',
    state: {
      from: 'ops@customerco.example',
      subject: 'Returned cartons from last week’s shipment',
      body:
        'The shipment from last week is back on our dock. Cartons were open and a few parts don’t match the packing list. Need someone to take this before second shift.',
    },
    questions: {
      queue: {
        type: 'choice',
        label: 'Queue',
        instructions: 'Which desk should take this mail?',
        criteria: {
          quality: 'The parts themselves look wrong',
          'sales-credit': 'This is about a credit',
          'ops-shipping': 'Shipping or the dock',
          unclear: 'The note does not say which desk',
        },
      },
      severity: {
        type: 'score',
        label: 'Severity',
        instructions: 'How serious is this return for the plant?',
        criteria: [
          'Paperwork only',
          'The line can keep running',
          'A shipment is stuck',
          'The line is down, or the count is already wrong',
        ],
      },
      repeat: {
        type: 'boolean',
        label: 'Came back before',
        instructions: 'Does this note describe a repeat return?',
        criteria: {
          true: 'The same parts have come back before.',
          false: 'This reads as a first return.',
        },
      },
      creditNotRemake: {
        type: 'boolean',
        label: 'Credit, not a remake',
        instructions: 'Is the ask a credit rather than making the parts again?',
        criteria: {
          true: 'They want a credit instead of a remake.',
          false: 'They want the parts made again, or the note does not ask for a credit.',
        },
      },
    },
    judge: 'shaped',
    lines: {
      choiceReject: 'Reject a queue below',
      choiceAuto: 'Auto-route a queue at',
      choiceAutoHint: 'Checked after reject. A picked queue under this line is named, then escalated.',
      score: 'Escalate when severity reaches',
      scoreHint: '3 is the top of the rubric. Past 3, severity stops forcing an escalate.',
      booleanYes: 'Call each yes-or-no a clear yes at',
    },
    playground: {
      choiceId: 'queue',
      scoreId: 'severity',
      booleans: [
        {
          id: 'repeat',
          missing: 'Repeat probability is missing.',
          gap: 'The chance of a repeat sits between a clear no and a clear yes.',
        },
        {
          id: 'creditNotRemake',
          missing: 'Credit probability is missing.',
          gap: 'The chance of a credit ask sits between a clear no and a clear yes.',
        },
      ],
      missingChoice: 'The queue answer has no distribution, so this playground will not auto-route.',
      lowChoice: 'The picked queue is under the reject line, so this playground refuses to name one.',
      midChoice: 'The picked queue is named, but it sits under the auto line.',
      missingScore: 'Severity has no score.',
      highScore: 'Severity is at or above the escalate line.',
      autoReason: 'Queue, severity, and the yes-or-no lines all cleared.',
    },
    changes: [
      {
        id: 'repeat',
        label: 'Say it happened before',
        field: 'body',
        value:
          'The shipment from last week is back on our dock. Cartons were open and a few parts don’t match the packing list. This is the third time these parts have come back. Need someone to take this before second shift.',
      },
      {
        id: 'credit',
        label: 'Ask for a credit',
        field: 'body',
        value:
          'The shipment from last week is back on our dock. Cartons were open and a few parts don’t match the packing list. We want a credit for these, not a remake.',
      },
      {
        id: 'line-down',
        label: 'Say the line is down',
        field: 'body',
        value:
          'The shipment from last week is back on our dock. Cartons were open and a few parts don’t match the packing list. Our line is down until this is sorted.',
      },
    ],
  },
  {
    id: 'weather-tool-gate',
    cardTitle: 'Should we call the tool?',
    blurb: 'Live weather or memory — when is a tool the right move?',
    surface: 'ask',
    editHint: 'Edit the question, then score it again.',
    state: {
      ask: 'What’s the weather in Denver right now?',
    },
    questions: {
      needsLive: {
        type: 'boolean',
        label: 'Needs a live look',
        instructions: 'Does a fair answer need a live weather check?',
        criteria: {
          true: 'A fair answer needs weather from right now.',
          false: 'Memory, or a refusal, is enough.',
        },
      },
      move: {
        type: 'choice',
        label: 'Next move',
        instructions: 'What should happen with this question?',
        criteria: {
          memory: 'Answer from memory',
          tool: 'Call the weather tool',
          refuse: 'Say it cannot know',
        },
      },
    },
    judge: 'shaped',
    lines: {
      choiceReject: 'Refuse a move below',
      choiceAuto: 'Take a move at',
      choiceAutoHint: 'Checked after refuse. A picked move under this line is named, then escalated.',
      score: null,
      scoreHint: null,
      booleanYes: 'Call a live look a clear yes at',
    },
    playground: {
      choiceId: 'move',
      scoreId: null,
      booleans: [
        {
          id: 'needsLive',
          missing: 'Live-look probability is missing.',
          gap: 'The chance it needs a live look sits between a clear no and a clear yes.',
        },
      ],
      missingChoice: 'The next-move answer has no distribution, so this playground will not auto-route.',
      lowChoice: 'The picked move is under the reject line, so this playground refuses to name one.',
      midChoice: 'The picked move is named, but it sits under the auto line.',
      missingScore: null,
      highScore: null,
      autoReason: 'The next move and the live-look line both cleared.',
    },
    changes: [
      {
        id: 'last-july',
        label: 'Ask about last July',
        field: 'ask',
        value: 'What was the weather usually like in Denver in July?',
      },
      {
        id: 'why-rain',
        label: 'Ask why it rains',
        field: 'ask',
        value: 'Why does it rain?',
      },
      {
        id: 'stock',
        label: 'Ask for a stock price',
        field: 'ask',
        value: 'What is the share price of Apple right now?',
      },
    ],
  },
];

const BY_ID = new Map(DECISION_SCENARIOS.map((scenario) => [scenario.id, scenario]));

export function getScenario(id) {
  if (typeof id !== 'string') return null;
  return BY_ID.get(id) ?? null;
}

export function resolveScenarioId(scenarioId) {
  if (scenarioId == null) {
    return { ok: true, scenario: getScenario(DEFAULT_SCENARIO_ID) };
  }
  const scenario = getScenario(scenarioId);
  if (!scenario) return { ok: false, error: UNKNOWN_SCENARIO_ERROR };
  return { ok: true, scenario };
}

function cloneTicket(state) {
  return {
    subject: state.subject,
    message: state.message,
    plan: state.plan,
    previousTickets: state.previousTickets,
  };
}

function cloneEmail(state) {
  return {
    from: state.from,
    subject: state.subject,
    body: state.body,
  };
}

function cloneAsk(state) {
  return { ask: state.ask };
}

function cleanFrom(value) {
  const text = cleanText(value, FROM_LIMIT);
  if (!text || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return null;
  return text;
}

function resolveEmailState(state) {
  if (typeof state !== 'object' || state == null || Array.isArray(state)) {
    return { ok: false, error: EMAIL_STATE_ERROR };
  }
  const from = cleanFrom(state.from);
  const subject = cleanText(state.subject, TEXT_LIMITS.subject);
  const body = cleanText(state.body, TEXT_LIMITS.message);
  if (from == null || subject == null || body == null) {
    return { ok: false, error: EMAIL_STATE_ERROR };
  }
  return { ok: true, state: { from, subject, body } };
}

function resolveAskState(state) {
  if (typeof state !== 'object' || state == null || Array.isArray(state)) {
    return { ok: false, error: ASK_STATE_ERROR };
  }
  const ask = cleanText(state.ask, ASK_LIMIT);
  if (ask == null) return { ok: false, error: ASK_STATE_ERROR };
  return { ok: true, state: { ask } };
}

function cannedState(scenario) {
  if (scenario.surface === 'email') return cloneEmail(scenario.state);
  if (scenario.surface === 'ask') return cloneAsk(scenario.state);
  return cloneTicket(scenario.state);
}

// `allowDefault` is only for a missing state: that situation's canned text.
// A present state that fails the shape check is not replaced.
export function resolveScenarioState(scenario, state, allowDefault = false) {
  if (!scenario) return { ok: false, error: UNKNOWN_SCENARIO_ERROR };
  if (state == null) {
    if (!allowDefault) {
      if (scenario.surface === 'email') return { ok: false, error: EMAIL_STATE_ERROR };
      if (scenario.surface === 'ask') return { ok: false, error: ASK_STATE_ERROR };
      return { ok: false, error: TICKET_STATE_ERROR };
    }
    return { ok: true, state: cannedState(scenario) };
  }
  if (scenario.surface === 'email') return resolveEmailState(state);
  if (scenario.surface === 'ask') return resolveAskState(state);
  return resolveTicketState(state, false);
}

// The example's text with one chip applied: a copy of `state` with the
// chip's single field replaced. An unknown chip leaves the text unchanged.
export function applyScenarioChange(scenario, state, changeId) {
  const change = (scenario?.changes ?? []).find((item) => item.id === changeId);
  if (!change || state == null) return state;
  return { ...state, [change.field]: change.value };
}

export function questionIds(scenario) {
  return Object.keys(scenario?.questions ?? {});
}
