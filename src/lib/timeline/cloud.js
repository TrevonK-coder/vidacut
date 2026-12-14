// Saves timeline edits to the person's Glad To Build account (Supabase table vidacut_projects),
// so an edit opens on any device they sign in on. Only the edit is sent: clip in/out points, text,
// music settings and the end card. Video and music files never leave the device.
// Every call quietly does nothing when nobody is signed in, so Vidacut still works signed out.
import { studio, currentSession } from '../studio/studio';

const TABLE = 'vidacut_projects';
const MAX_BYTES = 500 * 1024;

export const cloudSlotFor = (jobId, project) => (jobId ? `job:${jobId}` : `edit:${project.id}`);

// Thumbnails are pictures made from the files; they come back when the files are added again.
const stripped = project => ({ ...project, media: project.media.map(m => ({ ...m, thumb: null })) });

async function client() {
  if (typeof document !== 'undefined' && !document.cookie.includes('gtb-auth.0=') && !hasLocalSession()) return null;
  const session = await currentSession().catch(() => null);
  if (!session) return null;
  return { sb: await studio(), userId: session.user.id };
}
// Off gladtobuild.tech the session lives in this site's own storage instead of the shared cookie.
function hasLocalSession() {
  try { return !!localStorage.getItem('vidacut-studio-auth'); } catch { return false; }
}

/** Who is signed in, or null. */
export async function cloudUser() {
  const c = await client();
  return c ? c.userId : null;
}

/** Saves (or replaces) one edit. Returns { at } on success, null when signed out. */
export async function cloudSave(slot, project) {
  const c = await client();
  if (!c) return null;
  const body = stripped(project);
  if (JSON.stringify(body).length > MAX_BYTES) throw new Error('This edit is too big to save to your account.');
  const updated_at = new Date().toISOString();
  const { error } = await c.sb.from(TABLE).upsert(
    { owner_id: c.userId, slot, name: (project.name || 'Untitled edit').slice(0, 200), project: body, updated_at },
    { onConflict: 'owner_id,slot' },
  );
  if (error) throw new Error(error.message);
  return { at: Date.parse(updated_at) };
}

/** One saved edit: { project, savedAt } or null. */
export async function cloudLoad(slot) {
  const c = await client();
  if (!c) return null;
  const { data, error } = await c.sb.from(TABLE).select('project, updated_at').eq('slot', slot).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { project: data.project, savedAt: Date.parse(data.updated_at) } : null;
}

/** The signed-in person's edits, newest first: [{ slot, name, savedAt }]. */
export async function cloudList(limit = 30) {
  const c = await client();
  if (!c) return [];
  const { data, error } = await c.sb.from(TABLE).select('slot, name, updated_at').order('updated_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return data.map(r => ({ slot: r.slot, name: r.name, savedAt: Date.parse(r.updated_at) }));
}

export async function cloudDrop(slot) {
  const c = await client();
  if (!c) return;
  const { error } = await c.sb.from(TABLE).delete().eq('slot', slot);
  if (error) throw new Error(error.message);
}
