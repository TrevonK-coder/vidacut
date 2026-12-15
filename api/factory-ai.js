/* global process */
// Vidacut's AI for the Glad To Build team: the factory path, the factory skeleton and the AI edit's plan.
// Runs on Vercel and reaches the model through Vercel AI Gateway with the deployment's own OIDC token, so no
// API key lives in this public repo. Only signed-in team members (a row in TrendSync's team table) may use it,
// so nobody else can spend the team's AI credits through this endpoint.
//
// POST /api/factory-ai   Authorization: Bearer <Glad To Build session token>
//   { messages: [{ role: 'system'|'user', content: string | parts[] }], maxTokens?: number }
//   -> { text }
// GET  /api/factory-ai   -> { ready } (whether the AI Gateway link works; no prompt, nothing spent)

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://tniprxbgdcixrjoilprx.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_KOM89JSU2hulpautIh4Wjg_yLyDTan_';
const GATEWAY = 'https://ai-gateway.vercel.sh/v1';
const MODEL = process.env.FACTORY_AI_MODEL || 'google/gemini-3.1-flash-lite';
const MAX_BODY = 1_500_000; // planner frames are small JPEGs; this is plenty
const MAX_TOKENS = 1600;

const send = (res, code, body) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(code).json(body);
};

function gatewayToken(req) {
  return req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN || process.env.AI_GATEWAY_API_KEY || '';
}

// The caller's team role, checked by the database with their own session. null = not on the team.
async function teamRole(auth) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ts_role`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!r.ok) return null;
  const v = await r.json().catch(() => null);
  return typeof v === 'string' && v ? v : null;
}

const okPart = p => p && ((p.type === 'text' && typeof p.text === 'string') ||
  (p.type === 'image_url' && typeof p.image_url?.url === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(p.image_url.url)));
const okMessage = m => m && (m.role === 'system' || m.role === 'user') &&
  (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.length <= 24 && m.content.every(okPart)));

export default async function handler(req, res) {
  const token = gatewayToken(req);
  if (req.method === 'GET') {
    if (!token) return send(res, 200, { ready: false, why: 'no-gateway-token' });
    try {
      const r = await fetch(`${GATEWAY}/credits`, { headers: { Authorization: `Bearer ${token}` } });
      return send(res, 200, { ready: r.ok, why: r.ok ? null : `gateway-${r.status}` });
    } catch { return send(res, 200, { ready: false, why: 'gateway-unreachable' }); }
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'GET or POST' });

  const auth = String(req.headers.authorization || '');
  if (!/^Bearer [\w.-]{20,4000}$/.test(auth)) return send(res, 401, { error: 'signin' });
  let role = null;
  try { role = await teamRole(auth); } catch { return send(res, 502, { error: 'signin-check' }); }
  if (!role) return send(res, 403, { error: 'team' });

  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (raw.length > MAX_BODY) return send(res, 413, { error: 'too-big' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length || messages.length > 4 || !messages.every(okMessage)) return send(res, 400, { error: 'messages' });
  if (!token) return send(res, 503, { error: 'gateway' });

  const maxTokens = Math.max(100, Math.min(MAX_TOKENS, Number(body.maxTokens) || 900));
  try {
    const r = await fetch(`${GATEWAY}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages, max_tokens: maxTokens, temperature: 0.6, stream: false }),
    });
    if (!r.ok) {
      console.error('AI Gateway', r.status, (await r.text()).slice(0, 300));
      return send(res, 502, { error: r.status === 402 || r.status === 429 ? 'credits' : 'gateway' });
    }
    const out = await r.json();
    const text = out?.choices?.[0]?.message?.content;
    return send(res, 200, { text: typeof text === 'string' ? text : '' });
  } catch (e) {
    console.error('AI Gateway failed', String(e?.message || e).slice(0, 200));
    return send(res, 502, { error: 'gateway' });
  }
}
