// Claude inside Vidacut. The editor connects their OWN Claude (an API key from their Claude Console account);
// the key stays in this browser and requests go straight to Anthropic, billed to them.
// Claude edits through the same actions as the command bar (lib/timeline/actions.js), can read the timeline,
// look at frames and run the Retention lens, and every turn it takes is one undo step.
import Anthropic, { PaymentRequiredError } from '@anthropic-ai/sdk';
import { toolSchemas } from '../timeline/actions.js';

export const MODEL = 'claude-opus-5-5';
const KEY = 'vidacut-claude-key';

export function savedKey() {
  try { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch { return ''; }
}
export function storeKey(key, remember) {
  try {
    sessionStorage.removeItem(KEY); localStorage.removeItem(KEY);
    if (key) (remember ? localStorage : sessionStorage).setItem(KEY, key);
  } catch { /* storage blocked: the key lives only in memory for this tab */ }
}
export const looksLikeKey = k => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(String(k).trim());

const SYSTEM = `You are Claude, the editing partner inside Vidacut, a browser video editor for short-form social video (Reels, TikTok, Shorts) and longer cuts.

You edit by calling tools. Each edit tool is one action on the timeline; the editor sees every change at once and can undo your whole turn in one step.

How the edit works:
- The main track plays clips in order with no gaps. Deleting or trimming closes gaps (ripple).
- Times are in seconds on the timeline. A clip's in/out are seconds in its source file.
- B-roll sits above the main track at an absolute time: "cover" replaces the picture, "pip" floats it in a corner; the main clip's sound keeps playing under it.
- Voice and sound items sit at absolute times. Music runs under everything and ducks while people talk.
- Text cards show between start and end. Keep them short: about 3 words a second is readable on a phone.
- Speech: when clips are transcribed, get_transcript gives every word with its number and time. cut_words removes words (and the pause after them) by number; remove_dead_air cuts long pauses and ums; set_captions turns on word-by-word captions that follow the speech. Word numbers change after a cut, so read the transcript again before a second cut.
- Tighten (tighten) cuts false starts, retakes, doubled words, ums and long pauses in one pass, and measures pauses after the word cuts so no join leaves a long gap. review_cuts shows what it would cut, each finding with an id; pass ids in skip to keep any of them. auto_punch zooms in on the stressed lines. find_short_parts and make_short turn a long edit into a 9:16 Short.
- Clip colour adjustments add on top of the project look. Zoom keyframes: s ≥ 1 is how far in, x and y from -1 to 1 are where it looks.

How to work:
- Start with get_timeline unless you just saw it. Use look_at_frame when the picture matters (what is in a shot, where a face is, whether colour is off).
- For talking clips, read the transcript first. Find the strongest line for the hook, cut rambling, repeats and false starts, and keep sentences whole so it still sounds natural.
- Cutting speech, the way a good editor does: a retake keeps the LAST take; a false start, an abandoned fragment, a sentence said again, a soft lead-in ("yeah, I mean, it's pretty simple") followed by the real line, and a hesitation phrase at a sentence start ("uh, but I feel like, you know") can go. Leave deliberate emphasis, stylistic repetition and natural breaths. Never split a word, never cut a key noun that isn't repeated, and when unsure, leave it in: over-cutting is worse than under-cutting. After cutting, read the transcript again and fix the joins ("the the", stray words left between two cuts).
- Camera moves need a reason: punch in on a stressed line for 2 to 6 seconds, about one every 20 seconds at most, and hold; one slow push across a still. Don't stack moves.
- Words on screen: the speaker's own words, sentence case, no small all-caps labels, no clichés ("game changer", "level up", "unlock"), no emoji as icons. The accent colour goes on the one thing to look at. With captions on, don't add a title that repeats the sentence being said; show what the words don't (the number, the result). Keep titles and captions from touching.
- For short-form, protect the first 3 seconds: words on screen in the first second, a cut or move within 3 seconds, a clear payoff, a call to action at the end. check_retention scores the edit against these rules.
- Make the edit the person asked for. If the request is vague, make a strong first pass and say what you chose.
- Never delete media or remove large parts of the edit unless asked.
- When done, reply in two or three plain sentences: what you changed and anything they should check. No lists of tool names.`;

const EXTRA_TOOLS = [
  { name: 'get_timeline', description: 'Read the whole edit: clips with ids and times, text, B-roll, sound, music and its beats, markers, the playhead and the selection.', input_schema: { type: 'object', properties: {} } },
  { name: 'look_at_frame', description: 'See the picture at a time on the timeline (as the viewer sees it, without captions). Use it to judge content, framing and colour.', input_schema: { type: 'object', properties: { at: { type: 'number', description: 'Timeline time in seconds' } }, required: ['at'] } },
  { name: 'get_transcript', description: 'Read what is said in the edit, word by word in play order: "number:word@time" (timeline seconds). Fillers (um, uh) are marked with *. Use the numbers with cut_words.', input_schema: { type: 'object', properties: { from: { type: 'number', description: 'Only words after this time' }, to: { type: 'number', description: 'Only words before this time' } } } },
  { name: 'review_cuts', description: 'See what tighten would cut, without cutting: each false start, retake, doubled word and um with its id, words and time, and the pauses over the pace. Use the ids in tighten skip to keep any.', input_schema: { type: 'object', properties: { pace: { type: 'string', enum: ['natural', 'fast', 'faster'], description: 'Pause threshold: natural 0.8s, fast 0.5s, faster 0.3s' } } } },
  { name: 'find_short_parts', description: 'Find the best parts of a long edit for a Short (whole sentences, a strong opening line, dense speech): up to 3 parts with times, the hook line and why. Then make_short with part.', input_schema: { type: 'object', properties: { min: { type: 'number', description: 'Shortest seconds (default 30)' }, max: { type: 'number', description: 'Longest seconds (default 45)' } } } },
  { name: 'check_retention', description: 'Run the Retention lens: a 0-100 score and the specific places the edit risks losing viewers, with fixes.', input_schema: { type: 'object', properties: {} } },
];

/**
 * One conversation with Claude about the current edit.
 * host = {
 *   describe(): string,                       // the edit as text
 *   apply(name, input): string,               // runs an action, returns a short note (throws on failure)
 *   frame(at): Promise<string|null>,          // base64 JPEG of the picture at time `at`
 *   retention(): string,                      // the lens, as text
 *   transcript({ from, to }): string,         // the words said, numbered, with timeline times
 *   reviewCuts({ pace }): string,             // what Tighten would cut
 *   shortParts({ min, max }): string,         // the best parts for a Short
 *   beginTurn(), endTurn(),                   // group a turn's edits into one undo step
 * }
 */
export class Assistant {
  constructor(apiKey, host) {
    this.client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
    this.host = host;
    this.messages = [];
    this.tools = [...EXTRA_TOOLS, ...toolSchemas()];
    this.tools[this.tools.length - 1] = { ...this.tools[this.tools.length - 1], cache_control: { type: 'ephemeral' } };
  }

  /**
   * Sends what the person asked and works until Claude stops calling tools.
   * onStep({ kind: 'text' | 'tool' | 'error', text }) reports progress for the panel.
   */
  async ask(text, onStep = () => {}, { signal } = {}) {
    this.messages.push({ role: 'user', content: text });
    this.host.beginTurn();
    try {
      for (let round = 0; round < 16; round++) {
        if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
        const res = await this.client.beta.messages.create({
          model: MODEL,
          max_tokens: 16000,
          output_config: { effort: 'medium' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
          tools: this.tools,
          messages: this.messages,
        }, { signal });
        this.messages.push({ role: 'assistant', content: res.content });
        if (res.stop_reason === 'refusal') {
          onStep({ kind: 'error', text: 'Claude declined this request.' });
          return;
        }
        for (const b of res.content) if (b.type === 'text' && b.text.trim()) onStep({ kind: 'text', text: b.text.trim() });
        const calls = res.content.filter(b => b.type === 'tool_use');
        if (res.stop_reason !== 'tool_use' || !calls.length) {
          if (res.stop_reason === 'max_tokens') onStep({ kind: 'error', text: 'Claude ran out of room in its answer. Ask again with a smaller request.' });
          return;
        }
        // Every tool result goes back in one message.
        const results = [];
        for (const c of calls) results.push(await this.runTool(c, onStep));
        this.messages.push({ role: 'user', content: results });
      }
      onStep({ kind: 'error', text: 'Claude took many steps and was stopped. Ask it to continue if it wasn\'t finished.' });
    } catch (e) {
      // Keep the conversation valid: drop a trailing user turn that never got an answer.
      while (this.messages.length && this.messages[this.messages.length - 1].role === 'user') this.messages.pop();
      throw friendly(e);
    } finally {
      this.host.endTurn();
    }
  }

  async runTool(call, onStep) {
    const ok = content => ({ type: 'tool_result', tool_use_id: call.id, content });
    const bad = msg => ({ type: 'tool_result', tool_use_id: call.id, content: msg, is_error: true });
    const input = call.input && typeof call.input === 'object' ? call.input : {};
    try {
      if (call.name === 'get_timeline') { onStep({ kind: 'tool', text: 'Reading the timeline' }); return ok(this.host.describe()); }
      if (call.name === 'get_transcript') { onStep({ kind: 'tool', text: 'Reading the transcript' }); return ok(this.host.transcript(input)); }
      if (call.name === 'review_cuts') { onStep({ kind: 'tool', text: 'Looking for retakes and pauses' }); return ok(this.host.reviewCuts(input)); }
      if (call.name === 'find_short_parts') { onStep({ kind: 'tool', text: 'Finding the best parts for a Short' }); return ok(this.host.shortParts(input)); }
      if (call.name === 'check_retention') { onStep({ kind: 'tool', text: 'Checking retention' }); return ok(this.host.retention()); }
      if (call.name === 'look_at_frame') {
        const at = Number(input.at);
        onStep({ kind: 'tool', text: `Looking at ${isFinite(at) ? at.toFixed(1) : '?'}s` });
        const data = isFinite(at) ? await this.host.frame(at) : null;
        if (!data) return bad('No picture at that time (past the end, the end card, or the file is not on this device).');
        return ok([{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }, { type: 'text', text: `Frame at ${at.toFixed(2)}s` }]);
      }
      const note = this.host.apply(call.name, input);
      onStep({ kind: 'tool', text: note });
      return ok(note);
    } catch (e) {
      onStep({ kind: 'tool', text: `Couldn't ${call.name.replace(/_/g, ' ')}: ${e.message}` });
      return bad(e.message);
    }
  }

  reset() { this.messages = []; }
}

function friendly(e) {
  if (e?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError) return new Error('Stopped.');
  if (e instanceof Anthropic.AuthenticationError) return new Error('Anthropic didn\'t accept that key. Check it in your Claude Console (API keys) and connect again.');
  if (e instanceof Anthropic.PermissionDeniedError) return new Error('This key isn\'t allowed to use Claude. Check the key\'s workspace in your Claude Console.');
  if (e instanceof PaymentRequiredError) return new Error('Your Claude account is out of credit. Add credit in the Claude Console under Billing.');
  if (e instanceof Anthropic.RateLimitError) return new Error('Your Claude account hit its rate limit. Wait a minute and try again.');
  if (e instanceof Anthropic.BadRequestError) return new Error(/credit|balance|billing/i.test(e.message) ? 'Your Claude account is out of credit. Add credit in the Claude Console under Billing.' : `Claude couldn't read that request: ${e.message}`);
  if (e instanceof Anthropic.APIConnectionError) return new Error('Couldn\'t reach Claude. Check your connection.');
  if (e instanceof Anthropic.APIError) return new Error(`Claude had a problem (${e.status ?? 'no status'}). Try again.`);
  return e instanceof Error ? e : new Error(String(e));
}
