// Open a Content Factory reel from TrendSync (studio.gladtobuild.tech) in Vidacut.
// TrendSync links here with ?job=<factory job id>&mode=ai|manual. The editor signs in with the same studio
// account; the database (RLS) decides which jobs they can read, and the floor only serves clips of those jobs.
// The URL and publishable key are public by design (they are in TrendSync's page too); no secret lives here.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://tniprxbgdcixrjoilprx.supabase.co';
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_KOM89JSU2hulpautIh4Wjg_yLyDTan_';
export const FLOOR = 'https://floor.gladtobuild.tech';
export const STUDIO = 'https://studio.gladtobuild.tech';

export function readJobLink() {
  const q = new URLSearchParams(window.location.search);
  const id = q.get('job');
  if (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const mode = q.get('mode');
  return { id, mode: mode === 'ai' || mode === 'manual' ? mode : null };
}

let clientP;
// Loaded only when a job link is opened, so plain Vidacut stays as light as before.
export function studio() {
  clientP ||= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: 'vidacut-studio-auth', persistSession: true, autoRefreshToken: true } }));
  return clientP;
}

export async function currentSession() {
  const sb = await studio();
  const { data } = await sb.auth.getSession();
  return data.session || null;
}

export async function signIn(email, password) {
  const sb = await studio();
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(/invalid/i.test(error.message) ? 'That email and password did not match a studio account.' : error.message);
  return data.session;
}

export async function signOut() { const sb = await studio(); await sb.auth.signOut(); }

export async function fetchJob(id) {
  const sb = await studio();
  const { data, error } = await sb.from('factory_jobs').select('id,title,page,status,brief,assets,assigned_to,open_to_all').eq('id', id).maybeSingle();
  if (error) throw new Error('Could not read the job: ' + error.message);
  if (!data) throw new Error('This reel is not one of yours. Take it in TrendSync first, or ask Trev to assign it to you.');
  return data;
}

const fileName = (a, i) => {
  const base = String(a.path || '').split('/').pop() || `clip-${i + 1}.mp4`;
  return /^\d{2}-/.test(base) ? base : `${String(i + 1).padStart(2, '0')}-${base}`;
};

// Downloads the job's video clips from the floor as File objects (what Vidacut's editors take).
// Stills are left in TrendSync's zip: both Vidacut modes cut video.
export async function fetchClips(job, token, onProgress) {
  const all = (job.assets || []).filter((a) => a && a.path);
  const vids = all.filter((a) => a.kind === 'video' || /\.(mp4|mov)$/i.test(a.path));
  const files = [];
  let done = 0;
  onProgress?.(0, vids.length);
  await Promise.all(vids.map(async (a, i) => {
    const r = await fetch(`${FLOOR}/api/media?path=${encodeURIComponent(a.path)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(r.status === 403 ? 'The floor says this clip is not part of a job you can see.' : `Could not fetch ${a.label || 'a clip'} (${r.status}).`);
    const b = await r.blob();
    files[i] = new File([b], fileName(a, all.indexOf(a)), { type: b.type || 'video/mp4' });
    onProgress?.(++done, vids.length);
  }));
  return { files, stills: all.length - vids.length };
}

// The words the AI edit works from: hook, script, caption and the page's style notes.
export function briefFromJob(job) {
  const b = job.brief || {}, st = b.style || {};
  const style = Object.entries(st).filter(([, v]) => v && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join('; ');
  return [
    `${job.title} for ${job.page}.`,
    b.hook && `Hook: ${b.hook}`,
    b.script && `Script: ${b.script}`,
    b.caption && `Caption: ${b.caption}`,
    style && `Style: ${style}`,
    st.fonts && `Fonts: ${[st.fonts.display, st.fonts.body].filter(Boolean).join(' + ')}`,
  ].filter(Boolean).join('\n').slice(0, 1200);
}

// A starting look for the AI edit, from the page and its mood. The editor can change it.
export function kitForJob(job) {
  const t = `${job.page} ${JSON.stringify(job.brief?.style || {})}`.toLowerCase();
  if (/cinematic|film|craftcut|moody|slow/.test(t)) return 'cinematic';
  if (/explain|howitholdsup|bythenumbers|gladtobuild|how-to|step/.test(t)) return 'explainer';
  if (/food|lifestyle|travel|guesswhere/.test(t)) return 'lifestyle';
  return 'punchy';
}
