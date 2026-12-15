import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Health } from '../api/types';

/** Server mode (LLM vs extractive, embedding model) for the header. Re-checked every 15 s. */
export function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .health()
        .then((h) => !cancelled && (setHealth(h), setOffline(false)))
        .catch(() => !cancelled && setOffline(true));
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  return { health, offline };
}
