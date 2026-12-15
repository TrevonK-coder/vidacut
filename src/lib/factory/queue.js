// The factory queue: Script & Brief asks the Content Factory (Trev's Claude or Avoni) to write a step.
// Vidacut writes a waiting row in factory_ai_requests; the factory picks it up, answers with JSON in the shape the
// row's instructions ask for, and Vidacut fills the step when it sees the answer. The team's sign-in decides who
// may ask (the database checks it). See supabase/migrations/20261215040000_factory_ai_requests.sql.

import { studio } from '../studio/studio';

const PENDING_KEY = 'vc_factory_pending';
const fail = (code, message) => Object.assign(new Error(message), { code });
const missingTable = e => /PGRST20[25]|42P01|42883|Could not find the (table|function)/i.test(`${e?.code} ${e?.message}`);

async function client() {
  const sb = await studio();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw fail('signin', 'Sign in to Glad To Build to ask the factory.');
  return sb;
}

// Sends one step to the factory. request = { instructions, prompt }, plan = the fields behind it.
export async function askFactory(step, request, plan) {
  const sb = await client();
  const input = { v: 1, from: 'vidacut-script-room', step, instructions: request.instructions, prompt: request.prompt, plan };
  const { data, error } = await sb.from('factory_ai_requests').insert({ step, input }).select('id,created_at,status').single();
  if (error) {
    if (missingTable(error)) throw fail('not-on', "The factory queue isn't switched on yet.");
    if (/requests waiting for the factory/i.test(error.message)) throw fail('limit', error.message);
    if (/row-level security|permission/i.test(error.message)) throw fail('team', 'Asking the factory is for the Glad To Build team.');
    throw fail('error', 'Could not reach the factory: ' + error.message);
  }
  return data;
}

export async function readRequest(id) {
  const sb = await client();
  const { data, error } = await sb.from('factory_ai_requests')
    .select('id,step,status,answer,note,picked_up_by,picked_up_at,created_at,answered_at').eq('id', id).maybeSingle();
  if (error) throw fail(missingTable(error) ? 'not-on' : 'error', error.message);
  return data;
}

export async function stopRequest(id) {
  const sb = await client();
  await sb.from('factory_ai_requests').update({ status: 'cancelled' }).eq('id', id).in('status', ['waiting', 'working']);
}

// How many requests are ahead and how long recent answers took (counts only; nobody sees other requests).
export async function queueStats(askedAt) {
  try {
    const sb = await client();
    const { data, error } = await sb.rpc('factory_ai_queue_stats', { asked_at: askedAt });
    if (error) return null;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { ahead: Number(row.ahead) || 0, typicalMinutes: row.typical_minutes == null ? null : Number(row.typical_minutes), recentAnswers: Number(row.recent_answers) || 0 } : null;
  } catch { return null; }
}

// The wait to show. Once the queue has 3 or more answers, it goes by the median of the last 20. Before that it goes by
// how long the factory took to answer its last 13 hand-off briefs (13-15 Dec 2026): 9 of 13 inside 50 minutes,
// median 37, the slow ones 3 to 6 hours when nobody was working the floor.
export function waitText(stats) {
  const ahead = stats?.ahead ? ` ${stats.ahead} ${stats.ahead === 1 ? 'request is' : 'requests are'} ahead of yours.` : '';
  if (stats?.recentAnswers >= 3 && stats.typicalMinutes != null) {
    const m = Math.max(1, Math.round(stats.typicalMinutes));
    const span = m < 60 ? `about ${m} minute${m === 1 ? '' : 's'}` : `about ${Math.round(m / 6) / 10} hours`;
    return `Recent answers took ${span}.${ahead}`;
  }
  return `Usually 10 to 50 minutes; it can take 3 to 6 hours when nobody is working the floor.${ahead}`;
}

// Past the slowest answers the factory has given (3 to 6 hours), say so instead of repeating the usual estimate.
export const LONG_WAIT_MS = 6 * 60 * 60 * 1000;
export const longWait = (createdAt, now = Date.now()) => now - Date.parse(createdAt) > LONG_WAIT_MS;

export const elapsedText =(createdAt, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - Date.parse(createdAt)) / 60000));
  return m < 1 ? 'Asked just now' : m < 60 ? `Asked ${m} min ago` : `Asked ${Math.floor(m / 60)} h ${m % 60} min ago`;
};

// The one step waiting on the factory, kept on this device so leaving the page doesn't lose it.
export const loadPending = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; } };
export const savePending = p => { try { p ? localStorage.setItem(PENDING_KEY, JSON.stringify(p)) : localStorage.removeItem(PENDING_KEY); } catch { /* storage blocked */ } };
