// The team's AI, through Vidacut's own /api/factory-ai (Vercel AI Gateway). It needs a Glad To Build sign-in
// from a team member. Every caller keeps its plain fallback, and aiNote() says in plain words why the AI
// wasn't used last time, so the screen can tell the person what to do.

let lastProblem = null;
const NOTES = {
  signin: 'Sign in to Glad To Build to use the factory AI.',
  team: 'The factory AI is for the Glad To Build team; this account is not on it.',
  credits: "The team's AI credits have run out for now.",
  offline: "The AI couldn't be reached.",
};
export const aiNote = () => NOTES[lastProblem] || NOTES.offline;

async function sessionToken() {
  try {
    const { currentSession } = await import('../studio/studio');
    return (await currentSession())?.access_token || null;
  } catch { return null; }
}

// messages: [{ role, content }]. Returns the model's text, or throws (caller falls back).
export async function askFactoryAI(messages, { signal, maxTokens = 900, timeoutMs = 45000 } = {}) {
  const token = await sessionToken();
  if (!token) { lastProblem = 'signin'; throw new Error('signin'); }
  const timer = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  const res = await fetch('/api/factory-ai', {
    method: 'POST',
    signal: signal && timer && AbortSignal.any ? AbortSignal.any([signal, timer]) : (signal || timer),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ messages, maxTokens }),
  }).catch(e => { if (e?.name !== 'AbortError') lastProblem = 'offline'; throw e; });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || typeof out.text !== 'string' || !out.text.trim()) {
    lastProblem = res.status === 401 ? 'signin' : res.status === 403 ? 'team' : out.error === 'credits' ? 'credits' : 'offline';
    throw new Error(lastProblem);
  }
  lastProblem = null;
  return out.text;
}

// The model's reply as JSON (it is asked for JSON only; anything around it is dropped).
export async function askFactoryJSON(system, user, opts) {
  const text = await askFactoryAI([{ role: 'system', content: system }, { role: 'user', content: user }], opts);
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}
