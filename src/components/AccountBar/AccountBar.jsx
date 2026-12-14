import React, { useEffect, useState } from 'react';
import { UserRound, LayoutGrid, Clapperboard } from 'lucide-react';
import { STUDIO, HUB, currentSession } from '../../lib/studio/studio';
import './AccountBar.css';

// The shared Glad To Build sign-in lives in a cookie on gladtobuild.tech (see gtbAuth.js).
// Only load the sign-in code when that cookie is there, so Vidacut stays light for everyone else.
const hasSharedSession = () => typeof document !== 'undefined' && /(?:^|;\s*)gtb-auth\.0=/.test(document.cookie);

/** Who is signed in (one login across Glad To Build), plus the way to the job board and the main site. */
export default function AccountBar() {
  const [email, setEmail] = useState(null);
  useEffect(() => {
    if (!hasSharedSession()) return;
    let live = true;
    currentSession().then(s => { if (live) setEmail(s?.user?.email || null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  return (
    <nav className="acct" aria-label="Glad To Build">
      <a href={`${STUDIO}/`} className="acct-link" title="TrendSync: reels waiting for an editor"><Clapperboard size={15} /><span>Job board</span></a>
      <a href={`${HUB}/`} className="acct-link" title="Glad To Build: all our sites"><LayoutGrid size={15} /><span>Glad To Build</span></a>
      {email
        ? <span className="acct-me" title={`Signed in as ${email} on every Glad To Build site`}><UserRound size={15} /><span>{email.split('@')[0]}</span></span>
        : <a href={`${HUB}/`} className="acct-link" title="One sign-in for every Glad To Build site"><UserRound size={15} /><span>Sign in</span></a>}
    </nav>
  );
}
