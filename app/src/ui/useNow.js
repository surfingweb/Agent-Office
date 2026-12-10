import { useEffect, useState } from 'react';

// The current time, refreshed every `ms` (for labels like "no activity for 6 min").
export function useNow(ms = 30_000) {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}
