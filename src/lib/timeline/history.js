// Undo / redo for the timeline. Pure reducer, so it can be tested without React.
// Each commit stores the whole project (they are small: no files, just numbers and words).
const LIMIT = 100;

export const initHistory = present => ({ past: [], present, future: [] });

export function historyReducer(h, a) {
  switch (a.type) {
    case 'commit': {
      const next = typeof a.update === 'function' ? a.update(h.present) : a.update;
      if (next === h.present) return h;
      // Several small changes in a row (one drag) count as one undo step.
      if (a.merge && h.lastMerge === a.merge) return { ...h, present: next, future: [] };
      return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], lastMerge: a.merge || null };
    }
    case 'undo':
      if (!h.past.length) return h;
      return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], lastMerge: null };
    case 'redo':
      if (!h.future.length) return h;
      return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), lastMerge: null };
    case 'reset':
      return initHistory(a.present);
    case 'endMerge':
      return { ...h, lastMerge: null };
    default:
      return h;
  }
}
