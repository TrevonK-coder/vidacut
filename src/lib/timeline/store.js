// Saves the edit on this device (IndexedDB), with its clip files, so it is still there after a reload.
// One slot per job (factory reels) plus one for everything else. Nothing leaves the device.
const DB = 'vidacut', STORE = 'projects', VERSION = 1;

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('This browser cannot save edits.'));
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(out?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Save was cancelled (is the device out of space?)'));
    });
  } finally { db.close(); }
}

export const slotFor = jobId => (jobId ? `job:${jobId}` : 'last');

/** files: { [mediaId]: File } */
export function saveProject(slot, project, files) {
  return tx('readwrite', s => s.put({ project, files, savedAt: Date.now() }, slot));
}

export function loadProject(slot) {
  return tx('readonly', s => s.get(slot)).then(r => r || null);
}

export function dropProject(slot) {
  return tx('readwrite', s => s.delete(slot));
}
