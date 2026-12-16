import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, CornerDownLeft } from 'lucide-react';

const score = (q, c) => {
  if (!q) return 1;
  const hay = `${c.label} ${c.group} ${c.hint || ''}`.toLowerCase();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every(w => hay.includes(w))) return 0;
  return (c.label.toLowerCase().startsWith(words[0]) ? 3 : 1) + (hay.indexOf(words[0]) === 0 ? 1 : 0);
};

/**
 * Ctrl+K: type what you want to do. Every editor action is here (the same list Claude and scripts use),
 * plus quick settings (2×, punch in, flash, cinematic…). When nothing matches, the words go to Claude.
 * commands = [{ id, label, group, keys?, hint?, run() }]
 */
export default function CommandBar({ commands, onClose, onAskClaude }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef(null);
  const list = useMemo(() => commands.map(c => [score(q.trim(), c), c]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, c]) => c).slice(0, 60), [q, commands]);
  const items = q.trim() ? [...list, { id: '__claude', label: `Ask Claude: "${q.trim()}"`, group: 'Claude', run: () => onAskClaude(q.trim()) }] : list;
  useEffect(() => { input.current?.focus(); }, []);
  const go = c => { onClose(); c?.run(); };
  const key = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI(v => Math.min(items.length - 1, v + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(v => Math.max(0, v - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[i]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  return (
    <div className="te-modal te-cmd-wrap" role="dialog" aria-modal="true" aria-label="Command bar" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="te-cmd">
        <div className="te-cmd-in">
          <Search size={16} />
          <input ref={input} value={q} onChange={e => { setQ(e.target.value); setI(0); }} onKeyDown={key} placeholder="Type an edit: split, 2x, punch in, flash, cinematic, B-roll… or ask Claude" aria-label="Command" />
          <kbd>Esc</kbd>
        </div>
        <ul className="te-cmd-list" role="listbox">
          {items.map((c, k) => (
            <li key={c.id} role="option" aria-selected={k === i} className={k === i ? 'on' : ''} onPointerEnter={() => setI(k)} onClick={() => go(c)}>
              {c.id === '__claude' ? <Sparkles size={14} /> : <span className="te-cmd-g">{c.group}</span>}
              <span className="te-cmd-l">{c.label}</span>
              {c.keys && <kbd>{c.keys}</kbd>}
              {k === i && <CornerDownLeft size={13} className="te-cmd-enter" />}
            </li>
          ))}
          {!items.length && <li className="te-muted">Type to search every edit.</li>}
        </ul>
      </div>
    </div>
  );
}
