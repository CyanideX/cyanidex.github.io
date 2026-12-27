export interface Vote { version: string; target: string; mods: number[] }
export interface Ballot { poll: string; browser: string; vote?: Vote; hide?: boolean }

const KEY = 'cx-poll';

/** What this browser did in a poll. A new poll starts it over, id included */
export function ballot(poll: string): Ballot {
  try {
    const saved: Ballot | null = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved?.poll === poll) return saved;
  } catch {}
  return { poll, browser: crypto.randomUUID() };
}

export function keep(b: Ballot) {
  try { localStorage.setItem(KEY, JSON.stringify(b)); } catch {}
}
