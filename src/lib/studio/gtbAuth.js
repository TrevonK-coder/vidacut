// Glad To Build shared sign-in.
// Every Glad To Build site uses the same Supabase project, so one account already works on all of them.
// This keeps the signed-in session in a cookie on gladtobuild.tech (instead of each site's own browser
// storage), so signing in or out on one site does it on every *.gladtobuild.tech site.
// Off gladtobuild.tech (Vercel previews, localhost, github.io) it changes nothing: Supabase keeps its
// normal per-site storage.
// The same file lives in every Glad To Build site. Change them all together.
//
// Use: createClient(url, key, { auth: { ...gtbAuth() } })

const ROOT = 'gladtobuild.tech';
const KEY = 'gtb-auth';
// Where each site kept its session before. Read once, so nobody is signed out by the switch.
const LEGACY_KEYS = ['sb-tniprxbgdcixrjoilprx-auth-token', 'vidacut-studio-auth'];
const MARK = 'gtb-auth-on'; // set once shared sign-in has started, so an old session is never brought back after a sign-out
const CHUNK = 3000; // cookie values stay well under the 4 KB browser limit
const MAX_AGE = 400 * 24 * 3600; // browsers cap cookies at 400 days; Supabase still decides when a session ends

const onRoot = () => {
  if (typeof location === 'undefined' || typeof document === 'undefined') return false;
  const h = location.hostname;
  return location.protocol === 'https:' && (h === ROOT || h.endsWith('.' + ROOT));
};

const jar = () => {
  const out = {};
  for (const part of document.cookie ? document.cookie.split(/;\s*/) : []) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
};
const cname = (key, i) => `${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}.${i}`;
const put = (name, value, maxAge) => {
  document.cookie = `${name}=${value}; Domain=${ROOT}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Lax`;
};

const enc = (s) => {
  const b = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const dec = (s) => {
  let t = s.replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const bin = atob(t);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(b);
};

// Returns the stored text, or null when missing or half-written (never a broken value, which would sign people out).
const read = (key) => {
  const c = jar();
  let s = '';
  for (let i = 0; c[cname(key, i)] !== undefined; i++) s += c[cname(key, i)];
  if (!s) return null;
  try { const v = dec(s); JSON.parse(v); return v; } catch { return null; }
};
const clear = (key, from = 0, c = jar()) => {
  for (let i = from; c[cname(key, i)] !== undefined; i++) put(cname(key, i), '', 0);
};
const write = (key, value) => {
  const before = jar();
  const v = enc(value);
  let n = 0;
  for (let i = 0; i < v.length; i += CHUNK, n++) put(cname(key, n), v.slice(i, i + CHUNK), MAX_AGE);
  clear(key, n, before);
};

const ls = () => { try { return window.localStorage; } catch { return null; } };
const userId = (text) => { try { return (JSON.parse(text) || {}).user?.id || null; } catch { return null; } };

// First visit after the switch: carry this site's old session over, once for all sites.
const migrate = () => {
  const store = ls();
  if (jar()[MARK] === undefined) {
    put(MARK, '1', MAX_AGE);
    if (store && read(KEY) === null) {
      for (const k of LEGACY_KEYS) {
        const v = store.getItem(k);
        try { const s = JSON.parse(v); if (s && s.access_token && s.refresh_token) { write(KEY, v); break; } } catch { /* not a session */ }
      }
    }
  }
  if (store) for (const k of LEGACY_KEYS) store.removeItem(k);
};

let last;
const storage = {
  getItem: (key) => read(key),
  setItem: (key, value) => { write(key, value); if (key === KEY) last = userId(value); },
  removeItem: (key) => { clear(key); if (key === KEY) last = null; },
};

// When someone signs in or out on another Glad To Build site, reload this one when it's looked at again.
const follow = () => {
  last = userId(read(KEY));
  const check = () => {
    if (document.visibilityState === 'hidden') return;
    const now = userId(read(KEY));
    if (now !== last) { last = now; location.reload(); }
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
};

let ready = false;
export function gtbAuth() {
  if (!onRoot()) return {};
  if (!ready) { ready = true; migrate(); follow(); }
  return { storageKey: KEY, storage };
}
