import { useState, useRef, useEffect, useCallback, useMemo, useId } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Message from './Message';
import CoachMark from './CoachMark';
import ConversationExplainer, { CostFooter } from './ConversationExplainer';
import PromptStaircase from './PromptStaircase';
import { RequestEchoBody, RequestEchoNote, hasRequestEcho } from './RequestEcho';
import SamplingPanel from './SamplingPanel';
import ForgottenDivider from './ForgottenDivider';
import { SamplingProvider } from './SamplingContext';
import { FollowProvider, FollowTail, useBrowserLayoutEffect, useStreamFollow } from './useStreamFollow';
import { loadTokenizer } from '../lib/tokenizer';
import { TEMP_DEFAULT, TOP_P_DEFAULT, PENALTY_DEFAULT, BORING_SEED } from '../lib/sampling';
import { pruneForStorage } from '../lib/persistence';
import { abortedCompletions, abortedFields, abortedTurn } from '../lib/abortedTurn';
import { buildOutboundMessages, KEEP_ALL, KEEP_TURNS_DEFAULT } from '../lib/contextWindow';
import { knowledgeCutoff } from '../lib/modelFacts';
import { formatTokenSummary, offeredTools, selectedReplyTokens } from '../lib/usage';
import { needsCutoffNote, mentionsWeather } from '../lib/cutoffRelevance';
import {
  COACH_TEXT_COLOR,
  COACH_TEXT_COST,
  COACH_TEXT_TABS,
  LEGEND_BANDS,
  MODE_CARDS,
  RUN_LABELS,
  labCountWord,
  labDocumentTitle,
  labFor,
  labEyebrow,
  modeFromQuery,
  queryForMode,
  resetLabels,
} from '../lib/coachCopy';
import {
  GENERATE_EXAMPLES,
  exampleForConversation,
  exampleStartOverride,
  generateChangeChips,
  generateChangeNote,
} from '../lib/generateExamples';
import { rateFor, turnCost, formatUsd } from '../lib/openaiRates';
import { formatDurationMs } from '../lib/replyTiming';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';
import LabStepper from './lab/LabStepper';
import ToolsWorkbench from './ToolsWorkbench';
import DecisionWorkbench from './DecisionWorkbench';
import CodeWorkbench from './CodeWorkbench';
import AgentWorkbench from './AgentWorkbench';
import LandingOverview from './LandingOverview';
import BrandMark from './BrandMark';

// There is deliberately no "watch it be confidently wrong" example. Every
// version of that demo depends on the model being bad at something, and
// gpt-4o-mini is well calibrated on exactly the questions that used to work.
// What does not depend on model quality is in lib/generateExamples.js: three
// sample tabs disagreeing on one prompt, the temperature control, forgetting,
// and the tool round trip.

const COMPOSER_MAX_HEIGHT = 132; // keep in sync with .message-input max-height in globals.css

// coachStep: 0 = show the color coach mark, 1 = show the tabs coach mark,
// 2 = show the cost coach mark, 3 = done. Persisted so a returning visitor
// does not see marks they already dismissed.
const COACH_KEY = 'chatprobCoach';
const COACH_TOTAL = 3;


const emptyCompletions = () => [
  { text: '', tokenProbabilities: [] },
  { text: '', tokenProbabilities: [] },
  { text: '', tokenProbabilities: [] },
];

// A tool turn is two requests, but the tool exchange itself is never
// replayed — later turns resend only the model's final text, the same way
// any other assistant turn is echoed back. So "what was replayed" always
// compares FIRST request to FIRST request, turn to turn. `which` picks the
// first or last round of a multi-round turn; an ordinary turn has only one
// round, which serves as both.
const roundPrompt = (item, which) => {
  const rounds = item?.usage?.rounds;
  if (Array.isArray(rounds) && rounds.length > 1) {
    const r = which === 'first' ? rounds[0] : rounds[rounds.length - 1];
    return Number.isFinite(r?.prompt_tokens) ? r.prompt_tokens : null;
  }
  return item?.usage?.prompt_tokens ?? null;
};

// Legend swatch classes, keyed by the internal band ids in LEGEND_BANDS.
const LEGEND_SWATCH = { sure: 'high', unsure: 'mid', 'very-unsure': 'low' };

export default function ChatInterface() {
  const [messages, setMessages] = useState([]);
  const [currentMessage, setCurrentMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sampling, setSampling] = useState({
    temperature: TEMP_DEFAULT,
    topP: TOP_P_DEFAULT,
    presencePenalty: PENALTY_DEFAULT,
    boring: false,
    restoreTemperature: TEMP_DEFAULT,
    stream: true,
    tools: false,                          // the weather tool is offered only when this is on
    keepTurns: KEEP_ALL,                   // null = replay the whole transcript
    restoreKeepTurns: KEEP_TURNS_DEFAULT,  // remembered slider position while the switch is off
  });
  const [coachStep, setCoachStep] = useState(0);
  const [legendWhyOpen, setLegendWhyOpen] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
  const [toolsDirty, setToolsDirty] = useState(false);
  const [decisionDirty, setDecisionDirty] = useState(false);
  const [codeDirty, setCodeDirty] = useState(false);
  const [agentDirty, setAgentDirty] = useState(false);
  const [agentResetSignal, setAgentResetSignal] = useState(0);
  const [storageReady, setStorageReady] = useState(false);
  const [lessonOpen, setLessonOpen] = useState(false);
  const [tokenizer, setTokenizer] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [mode, setMode] = useState('home');
  const [panelAnchor, setPanelAnchor] = useState({ x: 0, y: 0 });
  const panelId = useId();
  const messagesContainerRef = useRef(null);
  const inFlightRef = useRef(false);
  const composerRef = useRef(null);
  const tokenizerStartedRef = useRef(false);
  const samplingButtonRef = useRef(null);
  // Set by the restore from storage, and by the learner pressing the cost
  // card's own toggle; each asks for one scroll once that render is on screen.
  const restoredRef = useRef(false);
  const lessonAskedRef = useRef(false);
  const costPanelRef = useRef(null);
  const abortRef = useRef(null);
  // Set true by the Stop button just before it aborts, so the catch blocks
  // can tell a user-initiated stop (append an aborted-turn message) apart
  // from clearChat's abort (transcript already emptied, stay silent).
  const stopRequestedRef = useRef(false);
  // Copy for the aborted-turn note when the user pressed Stop, as opposed to a
  // dropped connection (the note's default).
  const STOP_REASON = 'You stopped this reply';
  const pendingRef = useRef(null);
  const rafRef = useRef(0);
  const unmountedRef = useRef(false);
  const resetArmedTimeoutRef = useRef(null);
  const toolsRef = useRef(null);
  const decisionRef = useRef(null);
  const codeRef = useRef(null);
  const step3OpenedRef = useRef(false);

  const setTemperature = useCallback((t) => setSampling((s) => ({ ...s, temperature: t })), []);
  const setTopP = useCallback((next) => setSampling((s) => ({ ...s, topP: next })), []);
  const samplingValue = useMemo(
    () => ({ ...sampling, setSampling, setTemperature, setTopP }),
    [sampling, setTemperature, setTopP]
  );

  // Sync deep-linked ?mode= on initial load and browser Back/Forward without breaking SSR.
  useEffect(() => {
    const readModeFromLocation = () => {
      try {
        return modeFromQuery(new URLSearchParams(window.location.search).get('mode'));
      } catch {
        // ignore invalid URL search
      }
      return 'home';
    };

    const initial = readModeFromLocation();
    if (initial !== 'home') setMode(initial);

    const onPopState = () => {
      const next = readModeFromLocation();
      setMode(next);
      if (next !== 'llm') {
        setPanelOpen(false);
        setLegendWhyOpen(false);
      }
      setResetArmed(false);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // An old link (?mode=evaluate) still opens its lab; the address bar is
  // rewritten to the lab's current name. Next re-applies the URL it loaded
  // with while it hydrates, so this waits for the router to be ready and goes
  // through it.
  const router = useRouter();
  const routerReady = router.isReady;
  const canonicalizedRef = useRef(false);
  useEffect(() => {
    if (!routerReady || canonicalizedRef.current) return;
    canonicalizedRef.current = true;
    try {
      const url = new URL(window.location.href);
      const param = url.searchParams.get('mode');
      const canonical = queryForMode(modeFromQuery(param));
      if (canonical && param !== canonical) {
        url.searchParams.set('mode', canonical);
        router.replace(`${url.pathname}${url.search}${url.hash}`, undefined, { shallow: true, scroll: false });
      }
    } catch {
      // ignore history errors
    }
  }, [routerReady, router]);

  // All scrolling in this lab goes through the shared follow: a new turn is
  // anchored under the header once, the reply is followed only after it
  // outgrows the view, and never against the reader (lib/scrollFollow.js).
  const follow = useStreamFollow(messagesContainerRef, { live: isLoading });
  const { toEnd: followToEnd, reveal: followReveal } = follow;

  // A conversation restored on reload lands on its latest turn, at once.
  useBrowserLayoutEffect(() => {
    if (!restoredRef.current || messages.length === 0) return;
    restoredRef.current = false;
    followToEnd();
  }, [messages, followToEnd]);

  // The cost card lives inside the transcript. When the learner opens it,
  // bring it into view; when a coach step opens it, leave the page alone.
  useEffect(() => {
    if (!lessonAskedRef.current) return;
    lessonAskedRef.current = false;
    if (lessonOpen) followReveal(costPanelRef.current, 'nearest');
  }, [lessonOpen, followReveal]);

  // Abort any in-flight stream on unmount so a late chunk never lands on a gone component.
  // The flag must reset in the effect body: StrictMode's dev double-mount runs the cleanup
  // once, and a latch that never clears would silently kill every finalize.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      abortRef.current?.abort();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  const measureComposer = () => {
    const el = composerRef.current;
    if (!el) return;
    // The form is `hidden` outside Generate. A hidden textarea reports a
    // scrollHeight of 0, and pinning that as an inline height clips the
    // placeholder once the form is shown. Drop the inline height instead and
    // let the stylesheet's min-height apply until the next visible measure.
    if (el.offsetParent === null) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  };

  // Re-measure on a mode change too: the composer only has a real height once
  // the Generate form is visible.
  useEffect(() => {
    measureComposer();
  }, [currentMessage, mode]);

  const closeSamplingPanel = useCallback(() => {
    setPanelOpen(false);
    samplingButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!panelOpen) return undefined;
    const sync = () => {
      const rect = samplingButtonRef.current?.getBoundingClientRect();
      if (rect) setPanelAnchor({ x: rect.left + rect.width / 2, y: rect.bottom });
    };
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [panelOpen]);

  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measureComposer);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    try {
      const savedMessages = localStorage.getItem('chatMessages');
      if (savedMessages) {
        const parsed = JSON.parse(savedMessages);
        if (Array.isArray(parsed)) {
          const healed = parsed.map((m) => {
            if (!m?.isStreaming) return m;
            const { isStreaming, ...rest } = m;
            return { ...rest, error: true, aborted: true, usage: null, timing: null };
          });
          restoredRef.current = healed.length > 0;
          setMessages(healed);
        }
      }
      const rawCoach = Number(localStorage.getItem(COACH_KEY)) || 0;
      setCoachStep(Math.min(Math.max(rawCoach, 0), 3));
    } catch (error) {
      console.error('Could not read saved chat:', error);
    }
    setStorageReady(true);
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem(COACH_KEY, String(coachStep));
    } catch (error) {
      console.error('Could not save coach progress:', error);
    }
  }, [coachStep, storageReady]);

  useEffect(() => () => {
    if (resetArmedTimeoutRef.current) clearTimeout(resetArmedTimeoutRef.current);
  }, []);

  // Advance FROM a given step only: a hover and a click can both fire from the
  // same render with the same coach closure, and must not skip a step together.
  const advanceCoach = useCallback((from) => {
    setCoachStep((s) => (s === from ? Math.min(s + 1, 3) : s));
  }, []);

  const ensureTokenizer = useCallback(() => {
    if (tokenizerStartedRef.current) return;
    tokenizerStartedRef.current = true;
    loadTokenizer().then((loaded) => {
      if (loaded) setTokenizer(loaded);
      else tokenizerStartedRef.current = false; // allow the next focus/keystroke to retry
    });
  }, []);

  useEffect(() => {
    if (messages.some((m) => m.role === 'user')) ensureTokenizer();
  }, [messages, ensureTokenizer]);

  useEffect(() => {
    if (!storageReady) return;
    if (messages.some((m) => m.isStreaming)) return;
    try {
      localStorage.setItem('chatMessages', JSON.stringify(pruneForStorage(messages)));
    } catch (error) {
      console.error('Could not save chat:', error);
    }
  }, [messages, storageReady]);

  // `override` lets a caller change a sampling value for THIS send in the same
  // handler that schedules the state update — React state is async, so reading
  // `sampling` here would still see the old value.
  const sendMessage = async (text, source = 'typed', override = null, exampleId = null) => {
    const content = (text ?? currentMessage).trim();
    if (!content || inFlightRef.current) return;

    const snapshot = override ? { ...sampling, ...override } : sampling;
    inFlightRef.current = true;
    const userMessage = {
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
      source,
      // Only the first message of a conversation remembers which example
      // card started it; that is what "Example N of 4" reads.
      ...(exampleId && messages.length === 0 ? { exampleId } : {}),
    };
    const conversation = [...messages, userMessage];
    setMessages(conversation);
    setCurrentMessage('');
    setIsLoading(true);

    const startedAt = performance.now();
    const outbound = buildOutboundMessages(conversation, snapshot.keepTurns);
    const requestBody = {
      messages: outbound.messages,
      temperature: snapshot.temperature,
      top_p: snapshot.topP,
      presence_penalty: snapshot.presencePenalty,
      ...(snapshot.boring ? { seed: BORING_SEED } : {}),
      ...(snapshot.tools ? { tools: true } : {}),
    };

    // Tools force the JSON path — the first request ends in a tool call, not
    // in tokens, and the server enforces the same rule.
    if (snapshot.stream && !snapshot.tools) {
      await sendMessageStreaming(requestBody, snapshot, startedAt);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!response.ok) throw new Error('Response was not ok');
      const data = await response.json();
      const first = data.completions?.[0];
      const totalMs = Math.round(performance.now() - startedAt);

      setMessages(prev => [
        ...prev.map((item) => (
          item.role === 'assistant' && item.echoedMessages
            ? { ...item, echoedMessages: undefined, echoedTools: undefined, echoedToolChoice: undefined }
            : item
        )),
        {
          role: 'assistant',
          content: first?.text || '',
          completions: data.completions,
          activeIndex: 0,
          timestamp: new Date().toISOString(),
          usage: data.usage || null,
          sampling: data.usage?.sampling ?? null,
          sampledTemperature: data.usage?.sampling?.temperature ?? snapshot.temperature,
          echoedMessages: Array.isArray(data.echoedMessages) ? data.echoedMessages : null,
          echoedTools: Array.isArray(data.echoedTools) ? data.echoedTools : null,
          echoedToolChoice: data.echoedToolChoice ?? null,
          toolCall: data.toolCall ?? null,
          toolResult: data.toolResult ?? null,
          toolCalls: data.toolCalls ?? null,
          toolResults: data.toolResults ?? null,
          timing: { ttftMs: totalMs, totalMs, streamed: false },
        },
      ]);
    } catch (error) {
      if (error.name === 'AbortError') {
        // Clear-chat also aborts an in-flight tools turn; the fetch rejects
        // with AbortError and there is no message to append — the chat was
        // emptied on purpose, so no error bubble and nothing to persist.
        // A Stop click is different: the user message is still on screen and
        // needs a reply, so append the same aborted-turn shape the streaming
        // path uses (minus any partial text — the JSON path never has any).
        if (stopRequestedRef.current && !unmountedRef.current) {
          setMessages((prev) => [...prev, abortedTurn({ reason: STOP_REASON })]);
        }
        return;
      }
      console.error('Error:', error);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: 'Sorry, there was an error processing your request.',
        error: true,
        timestamp: new Date().toISOString()
      }]);
    } finally {
      abortRef.current = null;
      stopRequestedRef.current = false;
      inFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const sendMessageStreaming = async (requestBody, snapshot, startedAt) => {
    const provisionalTimestamp = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: '',
        completions: emptyCompletions(),
        activeIndex: 0,
        timestamp: provisionalTimestamp,
        usage: null,
        isStreaming: true,
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    let ttftMs = null;
    let metaEchoedMessages = null;
    let metaSampling = null;
    let doneUsage = null;
    let receivedDone = false;
    let streamErrorMessage = null;

    const cancelPendingFrame = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };

    // Applies the pending batch in ONE functional update that rebuilds only the
    // last (streaming) message, so every other message keeps its identity and
    // React.memo skips them — this is what keeps hundreds of deltas cheap.
    const flushDeltas = () => {
      rafRef.current = 0;
      const batch = pendingRef.current;
      pendingRef.current = null;
      if (!batch) return;
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last?.isStreaming) return prev;
        const completions = last.completions.map((c, i) => {
          const p = batch.byIndex[i];
          if (!p || (!p.text && p.tokens.length === 0)) return c;
          return { text: c.text + p.text, tokenProbabilities: [...c.tokenProbabilities, ...p.tokens] };
        });
        return [...prev.slice(0, -1), { ...last, content: completions[0].text, completions }];
      });
    };

    const queueDelta = (index, text, tokens) => {
      if (!pendingRef.current) pendingRef.current = { byIndex: emptyCompletions().map(() => ({ text: '', tokens: [] })) };
      const slot = pendingRef.current.byIndex[index];
      if (!slot) return;
      slot.text += text;
      if (tokens.length) slot.tokens.push(...tokens);
      if (!rafRef.current) rafRef.current = requestAnimationFrame(flushDeltas);
    };

    const finalizeSuccess = () => {
      if (unmountedRef.current) return;
      cancelPendingFrame();
      flushDeltas();
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last) return prev;
        const completions = (last.completions || []).map((c) => ({ ...c, text: c.text.trim() }));
        const finalMessage = {
          role: 'assistant',
          content: completions[0]?.text ?? '',
          completions,
          activeIndex: 0,
          timestamp: provisionalTimestamp,
          usage: doneUsage,
          sampling: doneUsage?.sampling ?? metaSampling ?? null,
          sampledTemperature: doneUsage?.sampling?.temperature ?? snapshot.temperature,
          echoedMessages: metaEchoedMessages ?? null,
          timing: { ttftMs, totalMs: Math.round(performance.now() - startedAt), streamed: true },
        };
        return [
          ...prev.slice(0, -1).map((item) => (
            item.role === 'assistant' && item.echoedMessages
              ? { ...item, echoedMessages: undefined, echoedTools: undefined, echoedToolChoice: undefined }
              : item
          )),
          finalMessage,
        ];
      });
    };

    const finalizeAborted = () => {
      if (unmountedRef.current) return;
      cancelPendingFrame();
      flushDeltas();
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last) return prev;
        const { isStreaming, ...partialFlushed } = last;
        const completions = abortedCompletions(partialFlushed.completions);
        // Unlike finalizeSuccess, do NOT strip earlier turns' echoedMessages:
        // the aborted turn has no usable disclosure of its own (usage is null),
        // so stripping here would leave no viewable request anywhere.
        return [
          ...prev.slice(0, -1),
          {
            ...partialFlushed,
            completions,
            content: completions[0]?.text ?? '',
            ...abortedFields(streamErrorMessage ?? (stopRequestedRef.current ? STOP_REASON : null)),
          },
        ];
      });
    };

    const handleEvent = (event) => {
      if (event.type === 'meta') {
        metaEchoedMessages = Array.isArray(event.echoedMessages) ? event.echoedMessages : null;
        metaSampling = event.sampling ?? null;
      } else if (event.type === 'delta') {
        if (ttftMs == null) ttftMs = Math.round(performance.now() - startedAt);
        queueDelta(event.index, event.text || '', event.tokens || []);
      } else if (event.type === 'done') {
        doneUsage = event.usage ?? null;
        receivedDone = true;
      } else if (event.type === 'error') {
        // receivedDone stays false so the post-loop check finalizes as aborted,
        // but the server's reason must survive — a rate-limited key is not
        // "the connection dropped".
        if (typeof event.message === 'string' && event.message) {
          streamErrorMessage = event.message;
        }
      }
    };

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...requestBody, stream: true }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) throw new Error('Response was not ok');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });   // stream:true is MANDATORY (multibyte chars straddle chunks)
        const lines = buffer.split('\n');
        buffer = lines.pop();                                 // keep trailing partial line
        for (const line of lines) {
          if (line.trim()) handleEvent(JSON.parse(line));
        }
      }

      const tail = buffer.trim();
      if (tail) { try { handleEvent(JSON.parse(tail)); } catch { /* incomplete tail — ignored */ } }

      if (receivedDone) finalizeSuccess();
      else finalizeAborted();
    } catch (error) {
      if (error.name !== 'AbortError') console.error('Error:', error);
      finalizeAborted();
    } finally {
      abortRef.current = null;
      stopRequestedRef.current = false;
      inFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await sendMessage(currentMessage);
  };

  const handleComposerKeyDown = (e) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    sendMessage(currentMessage);
  };

  const selectCompletion = useCallback((messageIndex, completionIndex) => {
    setMessages((prev) => {
      if (prev.slice(messageIndex + 1).some((item) => item.role === 'user')) {
        return prev;
      }
      return prev.map((msg, idx) => {
        if (idx !== messageIndex || !msg.completions?.[completionIndex]) return msg;
        return {
          ...msg,
          activeIndex: completionIndex,
          content: msg.completions[completionIndex]?.text ?? msg.content
        };
      });
    });
  }, []);

  const clearChat = () => {
    // A stream may be in flight — abort it or the emptied chat keeps the
    // typing dots and disabled composer until the full completion is billed.
    // This is not a user Stop, so make sure the JSON-path catch stays silent.
    stopRequestedRef.current = false;
    abortRef.current?.abort();
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingRef.current = null;
    setMessages([]);
    setLessonOpen(false);
    localStorage.removeItem('chatMessages');
  };

  const disarmReset = useCallback(() => {
    if (resetArmedTimeoutRef.current) {
      clearTimeout(resetArmedTimeoutRef.current);
      resetArmedTimeoutRef.current = null;
    }
    setResetArmed(false);
  }, []);

  const switchMode = useCallback((nextMode) => {
    setMode(nextMode);
    if (nextMode !== 'llm') {
      setPanelOpen(false);
      setLegendWhyOpen(false);
    }
    disarmReset();
    try {
      const url = new URL(window.location.href);
      const param = queryForMode(nextMode);
      if (param) url.searchParams.set('mode', param);
      else url.searchParams.delete('mode');
      const nextPath = `${url.pathname}${url.search}${url.hash}`;
      const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextPath !== currentPath) {
        // Next's router reads `url` and `as` from each entry when the visitor
        // goes back or forward, so every entry must carry its own address.
        window.history.pushState({ ...(window.history.state || {}), url: nextPath, as: nextPath }, '', nextPath);
      }
    } catch {
      // ignore history errors in non-browser contexts
    }
  }, [disarmReset]);

  const handleHomeSelect = useCallback((nextMode) => {
    switchMode(labFor(nextMode) ? nextMode : MODE_CARDS[0].mode);
  }, [switchMode]);
  const goHome = useCallback(() => switchMode('home'), [switchMode]);

  const canReset = mode === 'llm'
    ? messages.length > 0 || isLoading
    : mode === 'tools'
      ? toolsDirty
      : mode === 'decision'
        ? decisionDirty
        : mode === 'agent'
          ? agentDirty
          : mode === 'code'
            ? codeDirty
            : false;

  useEffect(() => {
    if (!canReset && resetArmed) {
      disarmReset();
    }
  }, [canReset, resetArmed, disarmReset]);

  const handleResetClick = () => {
    if (!canReset) return;
    if (resetArmed) {
      disarmReset();
      if (mode === 'llm') clearChat();
      else if (mode === 'tools') toolsRef.current?.reset();
      else if (mode === 'code') codeRef.current?.reset();
      else if (mode === 'agent') setAgentResetSignal((n) => n + 1);
      else decisionRef.current?.reset();
      return;
    }
    setResetArmed(true);
    resetArmedTimeoutRef.current = setTimeout(() => setResetArmed(false), 3000);
  };

  // A settled reply is one that finished (no longer streaming), did not
  // error, and actually has token probabilities to look at — the surface
  // the coach marks and the "?" affordances are all built around.
  const settledReplies = [];
  messages.forEach((item, index) => {
    if (
      item.role === 'assistant' &&
      !item.isStreaming &&
      !item.error &&
      item.completions?.some((completion) => completion.tokenProbabilities?.length)
    ) {
      settledReplies.push(index);
    }
  });
  const isTabsLocked = (index) => messages.slice(index + 1).some((item) => item.role === 'user');
  const step1TargetIndex = settledReplies.length ? settledReplies[0] : -1;
  const step2TargetIndex = [...settledReplies].reverse().find((index) => !isTabsLocked(index)) ?? -1;

  useEffect(() => {
    if (coachStep === 1 && step2TargetIndex < 0) advanceCoach(1);
  }, [coachStep, step2TargetIndex, advanceCoach]);

  const step3Eligible = settledReplies.length >= 2;
  useEffect(() => {
    if (coachStep === 2 && step3Eligible && !step3OpenedRef.current) {
      step3OpenedRef.current = true;
      setLessonOpen(true);
    }
  }, [coachStep, step3Eligible]);

  let lastUserIndex = -1;
  messages.forEach((item, index) => {
    if (item.role === 'user') lastUserIndex = index;
  });
  const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : null;
  const replyAfterLastUser = lastUserIndex >= 0 ? messages[lastUserIndex + 1] : null;
  const replyLanded = replyAfterLastUser?.role === 'assistant' &&
    !replyAfterLastUser.isStreaming &&
    !replyAfterLastUser.error &&
    replyAfterLastUser.completions?.some((completion) => completion.tokenProbabilities?.length);
  const replyUsedTool = !!replyAfterLastUser?.toolCall ||
    (Array.isArray(replyAfterLastUser?.toolCalls) && replyAfterLastUser.toolCalls.length > 0);

  // "Now change something": each chip turns a Control the visitor has not
  // found yet into one tap, offered straight after a reply that the Control
  // would have changed. A typed weather question gets the tool chip too: with
  // tools off the model can only decline, and that decline is the setup for
  // the tool round trip.
  const activeExample = exampleForConversation(messages);
  const activeExampleIndex = activeExample
    ? GENERATE_EXAMPLES.findIndex((example) => example.id === activeExample.id)
    : null;
  const changeChips = replyLanded
    ? generateChangeChips({
        example: activeExample,
        sampling,
        replyUsedTool,
        lastUserContent: lastUser?.content ?? '',
        lastMentionsWeather: mentionsWeather(lastUser?.content),
      })
    : [];
  const applyChange = (chip) => {
    // The Control moves and stays moved, so the Controls button shows what
    // the chip did; the override makes this send use it straight away.
    const override = Object.keys(chip.override || {}).length ? chip.override : null;
    if (override) setSampling((current) => ({ ...current, ...override }));
    sendMessage(chip.text, chip.source, override);
  };
  const hasConversation = messages.length > 0 || isLoading;

  let coachTargetIndex = -1;
  let coach = null;
  if (coachStep === 0 && step1TargetIndex >= 0) {
    coachTargetIndex = step1TargetIndex;
    coach = { step: 1, total: COACH_TOTAL, text: COACH_TEXT_COLOR, onDone: () => advanceCoach(0) };
  } else if (coachStep === 1 && step2TargetIndex >= 0) {
    coachTargetIndex = step2TargetIndex;
    coach = { step: 2, total: COACH_TOTAL, text: COACH_TEXT_TABS, onDone: () => advanceCoach(1) };
  }

  const turnBilled = (item) => {
    if (item.role !== 'assistant' || item.usage?.prompt_tokens == null) return 0;
    return (item.usage.prompt_tokens || 0) + (item.usage.completion_tokens || 0);
  };

  // sessionSeries stays one entry per TURN (cost is billed once per turn, no
  // matter how many requests it took). inSeries is one entry per REQUEST: a
  // tool turn's two rounds expand into two entries so "prompt jump" math
  // compares round 1 to round 2 instead of quietly summing them into one
  // inflated, misleading number.
  const sessionSeries = [];
  const inSeries = [];
  let turnCount = 0;
  messages.reduce((running, item) => {
    const next = running + turnBilled(item);
    if (item.role === 'assistant' && item.usage?.prompt_tokens != null) {
      sessionSeries.push(next);
      turnCount += 1;
      const rounds = Array.isArray(item.usage.rounds) && item.usage.rounds.length > 1 ? item.usage.rounds : null;
      if (rounds) {
        rounds.forEach((round) => inSeries.push(Number.isFinite(round?.prompt_tokens) ? round.prompt_tokens : null));
      } else {
        inSeries.push(Number.isFinite(item.usage.prompt_tokens) ? item.usage.prompt_tokens : null);
      }
    }
    return next;
  }, 0);
  const sessionBilled = sessionSeries[sessionSeries.length - 1] || 0;
  const assistantTurnsWithUsage = messages.filter((item) => item.role === 'assistant' && item.usage);
  const lastAssistant = assistantTurnsWithUsage[assistantTurnsWithUsage.length - 1] || null;
  // The receipt and the exact request sit under the newest reply. When that
  // reply failed there is nothing true to show there: the last numbers on
  // hand belong to an earlier turn.
  const newestMessage = messages[messages.length - 1] || null;
  const lastTurnFailed = Boolean(newestMessage && newestMessage.role === 'assistant' && newestMessage.error);
  const prevAssistant = assistantTurnsWithUsage.length > 1
    ? assistantTurnsWithUsage[assistantTurnsWithUsage.length - 2]
    : null;
  const lastIn = roundPrompt(lastAssistant, 'first');
  const prevIn = roundPrompt(prevAssistant, 'first');
  const toolRoundIn = lastAssistant?.usage?.rounds?.length > 1 ? roundPrompt(lastAssistant, 'last') : null;
  // After a failed turn the newest numbers on hand are the previous turn's.
  const sentThisTurn = lastTurnFailed ? 'No reply came back' : formatTokenSummary(lastAssistant?.usage) ?? '—';

  const forgetting = useMemo(
    () => buildOutboundMessages(messages, sampling.keepTurns),
    [messages, sampling.keepTurns]
  );

  // The long cutoff note opens by itself once per conversation, on the first
  // reply where it is relevant: a plain text reply (no tool call, no error)
  // from a model with a known cutoff, whose prompt asked for something recent
  // or came from a "Try to fool it" chip (needsCutoffNote). Every other
  // qualifying reply carries only the pill, and the pill's "?" can open the
  // same note on any of them. This index never moves once found.
  const firstCutoffIndex = messages.findIndex((item, index, arr) => {
    if (item.role !== 'assistant') return false;
    if (item.error) return false;
    if (item.toolCall) return false;
    if (Array.isArray(item.toolCalls) && item.toolCalls.length) return false;
    if (!knowledgeCutoff(item.usage?.model)) return false;
    const precedingUser = [...arr.slice(0, index)].reverse().find((m) => m.role === 'user');
    return needsCutoffNote(precedingUser);
  });

  const costPanel = sessionBilled > 0 && (
    <div ref={costPanelRef} className={`conversation-lesson${lessonOpen ? ' is-open' : ''}`} data-lesson="cost">
      <button
        type="button"
        className="conversation-lesson-summary"
        aria-expanded={lessonOpen}
        aria-controls="conversation-lesson-body"
        onClick={() => {
          lessonAskedRef.current = true;
          setLessonOpen((open) => !open);
        }}
      >
        <div className="conversation-lesson-metrics">
          <p className="conversation-lesson-title">What each request carried</p>
          <div className="conversation-lesson-row">
            <span className="conversation-lesson-label">Sent this turn</span>
            <span className="conversation-lesson-values">{sentThisTurn}</span>
          </div>
          <div className="conversation-lesson-row">
            <span className="conversation-lesson-label">Conversation so far</span>
            <span className="conversation-lesson-values">{sessionBilled.toLocaleString()} tokens</span>
          </div>
        </div>
        <span className="conversation-lesson-toggle">
          {lessonOpen ? 'Hide' : 'Details'}
          <span className="conversation-lesson-chevron" aria-hidden="true" />
        </span>
      </button>
      {coachStep === 2 && step3Eligible && (
        <CoachMark step={3} total={COACH_TOTAL} text={COACH_TEXT_COST} onDone={() => advanceCoach(2)} />
      )}
      <div id="conversation-lesson-body" className="conversation-lesson-body">
        <PromptStaircase messages={messages} />
        <CostFooter
          messages={messages}
          lastAssistant={lastAssistant}
          sessionBilled={sessionBilled}
          whyText={COACH_TEXT_COST}
        />
        <ConversationExplainer
          inSeries={inSeries}
          lastAssistant={lastAssistant}
          messages={messages}
          droppedMessages={forgetting.cutoffIndex}
          keepTurns={sampling.keepTurns}
          turns={turnCount}
          lastIn={lastIn}
          prevIn={prevIn}
          toolRoundIn={toolRoundIn}
        />
      </div>
    </div>
  );

  // One receipt line for the newest reply, in the template's order.
  const lastUsage = lastAssistant?.usage ?? null;
  const receipt = lastUsage?.prompt_tokens != null ? {
    model: lastUsage.model ?? null,
    time: formatDurationMs(lastAssistant?.timing?.totalMs) ?? null,
    tokens: `${lastUsage.prompt_tokens.toLocaleString()} in · ${(lastUsage.completion_tokens ?? 0).toLocaleString()} out`,
    cost: formatUsd(turnCost(lastUsage, rateFor(lastUsage.model)).total),
  } : null;
  const exactRequestReady = hasRequestEcho(lastAssistant?.echoedMessages);

  return (
    <SamplingProvider value={samplingValue}>
    <Head>
      <title>{labDocumentTitle(mode)}</title>
    </Head>
    <div className="app-shell">
      <div className="chat-container">
        <header className={`chat-header${mode === 'home' ? ' is-home' : ''}`}>
          {mode === 'home' ? (
            <div className="header-home-bar">
              <span className="header-brand-mark">
                <BrandMark />
                ChatProb
              </span>
            </div>
          ) : (
            <div className={`header-two-tier${mode === 'llm' ? ' has-subbar' : ''}`}>
              <div className="header-nav-row">
                <button
                  type="button"
                  className="header-brand-btn"
                  onClick={goHome}
                  aria-label="Back to ChatProb overview"
                  title={`Overview of all ${labCountWord().toLowerCase()} labs`}
                >
                  <BrandMark />
                  <span className="header-brand-name">ChatProb</span>
                </button>

                <div className="mode-tabs" role="tablist" aria-label="Labs">
                  {MODE_CARDS.map((lab, index) => (
                    <button
                      key={lab.id}
                      type="button"
                      role="tab"
                      id={`mode-tab-${lab.mode}`}
                      className={`mode-tab${mode === lab.mode ? ' is-active' : ''}`}
                      aria-selected={mode === lab.mode}
                      aria-controls={`mode-panel-${lab.mode}`}
                      onClick={() => switchMode(lab.mode)}
                    >
                      <span className="mode-tab-n" aria-hidden="true">{index + 1}</span>
                      <span className="mode-tab-label">{lab.label}</span>
                    </button>
                  ))}
                </div>
                <LabStepper mode={mode} onSelect={switchMode} />

                <button
                  type="button"
                  onClick={handleResetClick}
                  disabled={!canReset}
                  className={`refresh-button is-text decision-reset${resetArmed ? ' is-armed' : ''}`}
                  aria-label={resetLabels(mode)[resetArmed ? 1 : 0]}
                >
                  {resetArmed ? 'Reset?' : 'Reset'}
                </button>
              </div>

              {mode === 'llm' && (
                <div className="header-subbar">
                  <div className="legend-inline">
                    {LEGEND_BANDS.map((band) => (
                      <span
                        key={band.id}
                        className={`legend-item${band.id === 'sure' ? '' : ` is-${band.id}`}`}
                      >
                        <span className={`legend-swatch legend-swatch-${LEGEND_SWATCH[band.id]}`} />
                        {band.label}
                      </span>
                    ))}
                    {/* The landing strip already carries the catch; with a
                        conversation open this line is where it lives. */}
                    {hasConversation && <span className="legend-honesty">{labFor('llm').catch}.</span>}
                    <button
                      type="button"
                      className="why-button"
                      aria-label="What does this mean?"
                      aria-expanded={legendWhyOpen}
                      onClick={() => setLegendWhyOpen((open) => !open)}
                    >
                      ?
                    </button>
                  </div>
                  <button
                    ref={samplingButtonRef}
                    type="button"
                    className="sampling-button"
                    aria-expanded={panelOpen}
                    aria-controls={panelOpen ? panelId : undefined}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setPanelAnchor({ x: rect.left + rect.width / 2, y: rect.bottom });
                      setPanelOpen((open) => !open);
                    }}
                  >
                    Controls
                    <span className="control-chip">temp {sampling.temperature.toFixed(1)}</span>
                    {sampling.stream === false && <span className="control-chip">streaming off</span>}
                    {sampling.keepTurns != null && (
                      <span className="control-chip">
                        {sampling.keepTurns === 0 ? 'memory none' : `memory last ${sampling.keepTurns}`}
                      </span>
                    )}
                    {sampling.tools && <span className="control-chip">tool on</span>}
                    {sampling.boring && <span className="control-chip">repeatable</span>}
                  </button>
                </div>
              )}
            </div>
          )}
        </header>
        {mode === 'llm' && legendWhyOpen && <p className="why-note">{COACH_TEXT_COLOR}</p>}
        {mode === 'home' && (
          <LandingOverview onSelectMode={handleHomeSelect} />
        )}
        <ToolsWorkbench
          ref={toolsRef}
          hidden={mode !== 'tools'}
          onDirtyChange={setToolsDirty}
          onOpenLab={switchMode}
          onHome={goHome}
        />
        <DecisionWorkbench
          ref={decisionRef}
          hidden={mode !== 'decision'}
          onDirtyChange={setDecisionDirty}
          onOpenLab={switchMode}
          onHome={goHome}
        />
        <CodeWorkbench
          ref={codeRef}
          hidden={mode !== 'code'}
          onDirtyChange={setCodeDirty}
          onOpenLab={switchMode}
          onHome={goHome}
        />
        <div
          id="mode-panel-agent"
          role="tabpanel"
          aria-labelledby="mode-tab-agent"
          className="agent-panel-shell"
          hidden={mode !== 'agent'}
        >
          <AgentWorkbench
            resetSignal={agentResetSignal}
            onDirtyChange={setAgentDirty}
            onOpenLab={switchMode}
            onHome={goHome}
          />
        </div>
        <div
          className="messages-container"
          id="mode-panel-llm"
          role="tabpanel"
          aria-labelledby="mode-tab-llm"
          hidden={mode !== 'llm'}
          ref={messagesContainerRef}
        >
          <FollowProvider value={follow.api}>
          {!hasConversation && (
            <div className="lab-landing">
              <LabIntro labId="generate" />
              <ExampleCards
                examples={GENERATE_EXAMPLES}
                onPick={(id) => {
                  const example = GENERATE_EXAMPLES.find((item) => item.id === id);
                  if (!example) return;
                  // A chip in an earlier example may have left Controls where
                  // this one cannot start from; put that one setting back.
                  const override = exampleStartOverride(example, sampling);
                  if (override) setSampling((current) => ({ ...current, ...override }));
                  sendMessage(example.prompt, example.source, override, example.id);
                }}
              />
              <NextLab labId="generate" onOpenLab={switchMode} onHome={goHome} />
            </div>
          )}
          {hasConversation && (
            <div className="lab-open-head" data-follow-anchor="start">
              <LabCrumb
                onBack={clearChat}
                index={activeExampleIndex}
                total={GENERATE_EXAMPLES.length}
              />
              {/* The big lab title is gone once a conversation is open;
                  this keeps a top heading on the page for screen readers. */}
              <h1 className="sr-only">{labEyebrow('generate')} · {labFor('generate')?.kicker}</h1>
              {activeExample && (
                <ExampleHead title={activeExample.title} blurb={activeExample.blurb} />
              )}
            </div>
          )}
          {messages.flatMap((message, index) => {
            const billedThrough = messages
              .slice(0, index + 1)
              .reduce((sum, item) => sum + turnBilled(item), 0);
            const previousMessage = [...messages.slice(0, index)]
              .reverse()
              .find((item) => item.role === 'assistant' && item.usage?.prompt_tokens != null);
            const previousIn = roundPrompt(previousMessage, 'first');
            const thisIn = roundPrompt(message, 'first');
            const replayedIn = Number.isFinite(previousIn) ? previousIn : null;
            const addedIn = Number.isFinite(thisIn) && Number.isFinite(previousIn)
              ? Math.max(0, thisIn - previousIn)
              : null;
            const cutoffPrompt = [...messages.slice(0, index)]
              .reverse()
              .find((item) => item.role === 'user') ?? null;
            const followingAssistant = message.role === 'user'
              ? messages.slice(index + 1).find((item) => item.role === 'assistant')
              : null;
            const priorAssistant = message.role === 'user'
              ? [...messages.slice(0, index)].reverse().find((item) => item.role === 'assistant' && item.usage?.prompt_tokens != null)
              : null;
            const node = (
            <Message
              key={index}
              message={message}
              onSelect={selectCompletion}
              messageIndex={index}
              coach={index === coachTargetIndex ? coach : null}
              onCoachAdvance={index === coachTargetIndex ? () => advanceCoach(coachStep) : undefined}
              sessionBilled={message.role === 'assistant' ? billedThrough : null}
              replayedIn={message.role === 'assistant' ? replayedIn : null}
              addedIn={message.role === 'assistant' ? addedIn : null}
              promptIn={roundPrompt(followingAssistant, 'first')}
              toolsOffered={offeredTools(followingAssistant)}
              replayedPromptIn={roundPrompt(priorAssistant, 'first')}
              lastReplyTokens={selectedReplyTokens(priorAssistant)}
              previousToolsOffered={offeredTools(priorAssistant)}
              awaitingReply={isLoading && message.role === 'user' && index >= messages.length - 2}
              tabsLocked={messages.slice(index + 1).some((item) => item.role === 'user')}
              tokenizer={tokenizer}
              forgotten={forgetting.truncated && index < forgetting.cutoffIndex}
              showCutoffDetail={index === firstCutoffIndex}
              cutoffPrompt={cutoffPrompt}
            />
            );
            if (!forgetting.truncated || index !== forgetting.cutoffIndex) return [node];
            return [
              <ForgottenDivider key="forgotten-divider" messageCount={forgetting.cutoffIndex} />,
              node,
            ];
          })}
          {isLoading && !messages.some((m) => m.isStreaming && m.completions?.[0]?.tokenProbabilities?.length) && (
            <div className="typing-dots" data-follow-edge="">
              <span />
              <span />
              <span />
            </div>
          )}
          {hasConversation && !isLoading && !lastTurnFailed && (receipt || exactRequestReady) && (
            <div className="lab-after">
              {receipt && <Receipt {...receipt} />}
              {exactRequestReady && (
                <ExactRequest note={<RequestEchoNote echoedTools={lastAssistant?.echoedTools} />}>
                  <RequestEchoBody
                    echoedMessages={lastAssistant?.echoedMessages}
                    echoedTools={lastAssistant?.echoedTools}
                    echoedToolChoice={lastAssistant?.echoedToolChoice}
                  />
                </ExactRequest>
              )}
            </div>
          )}
          {costPanel}
          {/* Once a turn has settled, everything it produced counts as its
              newest content: the receipt, the exact request, the cost card.
              The next-lab card below is not part of the turn. */}
          {hasConversation && !isLoading && <div data-follow-edge="" />}
          {hasConversation && !isLoading && (
            <NextLab labId="generate" onOpenLab={switchMode} onHome={goHome} compact />
          )}
          <FollowTail {...follow.tail} />
          </FollowProvider>
        </div>
        {mode === 'llm' && !isLoading && (
          <ChangeSomething
            chips={changeChips.map((chip) => ({ id: chip.id, label: chip.label, onClick: () => applyChange(chip) }))}
            note={generateChangeNote(activeExample)}
          />
        )}
        <form onSubmit={handleSubmit} className="message-form" hidden={mode !== 'llm'}>
          <div className="composer-row">
            <textarea
              ref={composerRef}
              rows={1}
              value={currentMessage}
              onChange={(e) => {
                ensureTokenizer();
                setCurrentMessage(e.target.value);
              }}
              onFocus={ensureTokenizer}
              onKeyDown={handleComposerKeyDown}
              placeholder="Your words become tokens"
              disabled={isLoading}
              className="message-input"
            />
            {isLoading ? (
              <button
                type="button"
                className="send-button is-stop"
                title="Stop"
                onClick={() => {
                  stopRequestedRef.current = true;
                  abortRef.current?.abort();
                }}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                  <rect x="5.5" y="5.5" width="9" height="9" rx="2" fill="currentColor" />
                </svg>
                <span className="sr-only">{RUN_LABELS.generate.busy}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!currentMessage.trim()}
                className={`send-button${currentMessage.trim() ? ' is-ready' : ''}`}
                title="Send"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                  <path d="M10 16V4.5M10 4.5 4.75 9.75M10 4.5l5.25 5.25" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="sr-only">{RUN_LABELS.generate.idle}</span>
              </button>
            )}
          </div>
        </form>
        {mode === 'llm' && panelOpen && (
          <SamplingPanel id={panelId} anchor={panelAnchor} onClose={closeSamplingPanel} />
        )}
      </div>
    </div>
    </SamplingProvider>
  );
}