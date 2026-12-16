import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Square, KeyRound, Trash2, Play, Download, Upload, Code2, Gauge, ExternalLink, Wrench } from 'lucide-react';
import { storeKey, looksLikeKey } from '../../lib/assistant/claude';

// ── Retention lens ────────────────────────────────────────────────────────────

const LEVEL = { bad: 'Fix', warn: 'Check', tip: 'Tip' };

/** The Retention lens: a score, the numbers behind it and each place the edit may lose people, with a fix. */
export function LensPanel({ lens, onSeek, onFix, onAskClaude, canAsk }) {
  const { score, flags, stats } = lens;
  const tone = score >= 80 ? 'good' : score >= 60 ? 'ok' : 'low';
  return (
    <div className="te-insp">
      <h3><Gauge size={15} /> Retention lens</h3>
      <div className={`te-score ${tone}`}>
        <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9" /><circle cx="18" cy="18" r="15.9" style={{ strokeDasharray: `${score} 100` }} /></svg>
        <b>{score}</b>
        <span>{score >= 80 ? 'Built to hold attention' : score >= 60 ? 'Close. A few fixes will help' : 'People will likely scroll past'}</span>
      </div>
      {stats?.cuts != null ? (
        <div className="te-stats">
          <span><b>{stats.length?.toFixed?.(1)}s</b> long</span>
          <span><b>{stats.cutsPerMin}</b> cuts / min</span>
          <span><b>{stats.avgShot?.toFixed?.(1)}s</b> avg shot</span>
          <span><b>{stats.textCover}%</b> with words</span>
          {stats.onBeat && <span><b>{stats.onBeat.hits}/{stats.onBeat.cuts}</b> on the beat</span>}
        </div>
      ) : null}
      {!flags.length && <p className="te-muted">Nothing to flag. The hook, pace, words and ending all check out.</p>}
      <ul className="te-flags">
        {flags.map((f, i) => (
          <li key={i} className={f.level}>
            <button className="te-flag-main" onClick={() => onSeek(f.t)}>
              <em>{LEVEL[f.level]}</em> <b>{f.title}</b>
              <span>{f.fix}</span>
            </button>
            {f.cmd && <button className="te-btn" onClick={() => onFix(f)}><Wrench size={13} /> Fix</button>}
          </li>
        ))}
      </ul>
      {canAsk && flags.length > 0 && <button className="te-btn" onClick={() => onAskClaude('Fix the Retention lens flags on this edit, starting with the most important. Keep my content and wording where you can.')}><Sparkles size={14} /> Ask Claude to fix these</button>}
      <p className="te-hint">The lens checks the rules short-form editors live by: words on screen in the first second, a cut or move within 3 seconds, nothing static for long, captions you can read in time, sound throughout, cuts on the beat and a reason to act at the end.</p>
    </div>
  );
}

// ── Claude ───────────────────────────────────────────────────────────────────

const STARTERS = [
  'Tighten the first 3 seconds so it stops the scroll',
  'Write punchy captions for each beat',
  'Snap the cuts to the music and add punch-ins on the drops',
  'Look at the shots and find the strongest one to open on',
];

/**
 * Claude inside the editor. The person connects their own Claude (a key from their Claude Console account);
 * the key stays in this browser. chat = { log, busy }, send(text), stop(), connect(key), disconnect().
 */
export function ClaudePanel({ connected, chat, send, stop, connect, disconnect, pending }) {
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [text, setText] = useState(pending || '');
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [chat.log.length, chat.busy]);

  if (!connected) return (
    <div className="te-insp">
      <h3><Sparkles size={15} /> Edit with Claude</h3>
      <p>Claude can see your timeline, look at your shots and make edits for you: cut to the beat, tighten the hook, write captions, add punch-ins. Every change shows up on the timeline and one undo takes back a whole request.</p>
      <div className="te-connect">
        <b>Connect your Claude account</b>
        <ol>
          <li>Sign in to the <a href="https://platform.claude.com" target="_blank" rel="noreferrer">Claude Console <ExternalLink size={11} /></a> (Anthropic's site for developers).</li>
          <li>Open <b>API keys</b> and create a key for Vidacut.</li>
          <li>Paste it here.</li>
        </ol>
        <input className="te-input" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key} onChange={e => setKey(e.target.value.trim())} aria-label="Claude API key" />
        <label className="te-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember on this device</label>
        <button className="te-export" disabled={!looksLikeKey(key)} onClick={() => { storeKey(key, remember); connect(key); setKey(''); }}><KeyRound size={14} /> Connect Claude</button>
        <p className="te-hint">Your key stays in this browser and goes only to Anthropic. Vidacut never sees or stores it on a server. Claude's use is billed to your own Claude account. Claude.ai Pro or Max plans can't be used in other apps, so you need a Console account.</p>
      </div>
    </div>
  );

  return (
    <div className="te-insp te-claude">
      <h3><Sparkles size={15} /> Claude <button className="te-link" onClick={disconnect} title="Forget the key on this device"><Trash2 size={12} /> Disconnect</button></h3>
      <div className="te-chat" aria-live="polite">
        {!chat.log.length && (
          <div className="te-starters">
            <p className="te-muted">Ask for an edit in your own words. Try:</p>
            {STARTERS.map(s => <button key={s} className="te-btn" onClick={() => send(s)} disabled={chat.busy}>{s}</button>)}
          </div>
        )}
        {chat.log.map((m, i) => (
          <div key={i} className={`te-msg ${m.kind}`}>{m.kind === 'tool' ? <span>✓ {m.text}</span> : m.text}</div>
        ))}
        {chat.busy && <div className="te-msg tool"><span className="te-dots">Claude is working</span></div>}
        <div ref={end} />
      </div>
      <form className="te-ask" onSubmit={e => { e.preventDefault(); if (text.trim() && !chat.busy) { send(text.trim()); setText(''); } }}>
        <textarea className="te-input" rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="e.g. cut the dead air, make the hook hit harder"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } }} aria-label="Ask Claude" />
        {chat.busy
          ? <button type="button" className="te-btn" onClick={stop}><Square size={13} /> Stop</button>
          : <button type="submit" className="te-export" disabled={!text.trim()}><Send size={14} /></button>}
      </form>
      <p className="te-hint">Undo (Ctrl+Z) takes back everything Claude did for one request.</p>
    </div>
  );
}

// ── Code: edit scripts, the window.vidacut API, other software ────────────────

const EXAMPLE = `[
  { "action": "split", "at": 2.5 },
  { "action": "zoom", "clip": "1", "preset": "punch" },
  { "action": "set_clip", "clip": "2", "transition": "flash" },
  { "action": "add_text", "text": "Wait for it", "start": 0, "end": 1.6, "hook": true },
  { "action": "beat_sync" }
]`;

/** Edit by code: run a JSON edit script, read the edit as JSON, and move it to DaVinci Resolve or Premiere. */
export function CodePanel({ runScript, project, actions, onExport, onImport }) {
  const [src, setSrc] = useState(EXAMPLE);
  const [out, setOut] = useState(null);
  const importRef = useRef(null);
  const run = () => {
    try { const notes = runScript(JSON.parse(src)); setOut({ ok: true, text: notes.join(' · ') || 'Done' }); }
    catch (e) { setOut({ ok: false, text: e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : e.message }); }
  };
  return (
    <div className="te-insp">
      <h3><Code2 size={15} /> Edit with code</h3>
      <p className="te-muted">A list of steps, run as one undoable edit. The same actions the command bar and Claude use.</p>
      <textarea className="te-input te-code" rows={9} spellCheck={false} value={src} onChange={e => setSrc(e.target.value)} aria-label="Edit script" />
      <div className="te-actions">
        <button className="te-export" onClick={run}><Play size={14} /> Run script</button>
        <button className="te-btn" onClick={() => setSrc(JSON.stringify(project.clips.map((c, i) => ({ action: 'set_clip', clip: String(i + 1), speed: c.speed })), null, 2))}>Start from this edit</button>
      </div>
      {out && <p className={out.ok ? 'te-ok' : 'te-bad'} role="status">{out.text}</p>}
      <details className="te-more">
        <summary>All {actions.length} actions</summary>
        <ul className="te-api">
          {actions.map(a => <li key={a.name}><code>{a.name}</code> {a.label}{Object.keys(a.args).length ? <span> · {Object.keys(a.args).join(', ')}</span> : null}</li>)}
        </ul>
      </details>

      <h3 className="mt">Other software</h3>
      <div className="te-actions">
        <button className="te-btn" onClick={() => onExport('otio')}><Download size={14} /> OpenTimelineIO (Resolve)</button>
        <button className="te-btn" onClick={() => onExport('edl')}><Download size={14} /> EDL (Premiere, Resolve)</button>
        <button className="te-btn" onClick={() => onExport('json')}><Download size={14} /> Vidacut JSON</button>
        <button className="te-btn" onClick={() => importRef.current.click()}><Upload size={14} /> Open JSON</button>
      </div>
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) f.text().then(onImport); }} />
      <p className="te-hint">In DaVinci Resolve: File › Import › Timeline, pick the .otio file, then point it at the same clips. The edit file holds the cut, not the video.</p>

      <h3 className="mt">From your own code</h3>
      <pre className="te-pre">{`// In the browser console, an extension or a test:
vidacut.describe()                 // the edit as text
vidacut.project                    // the edit as data
vidacut.run('split', { at: 3 })
vidacut.script([{ action: 'zoom', clip: '2', preset: 'push' }])
vidacut.actions                    // every action and its arguments
vidacut.transcript()               // every word said, with its number and time
vidacut.run('cut_words', { words: '4-6' })
await vidacut.transcribe()         // write out the speech of new clips
vidacut.reviewCuts({ pace: 'fast' }) // what Tighten would cut, finding by finding
vidacut.run('tighten', { pace: 'fast', skip: 'm4-6' })
vidacut.run('auto_punch', { every: 20 })
vidacut.shortParts({ min: 30, max: 45 })
vidacut.run('make_short', { part: 1 })
vidacut.undo(); vidacut.redo()`}</pre>
    </div>
  );
}
