import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { QueryResult } from '../api/types';

export function useHistory() {
  const [queries, setQueries] = useState<QueryResult[]>([]);

  const refresh = useCallback(async () => {
    try {
      setQueries(await api.history(30));
    } catch {
      // history is a convenience; a failure here should not break the page
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const prepend = useCallback((q: QueryResult) => setQueries((prev) => [q, ...prev.filter((p) => p.id !== q.id)].slice(0, 30)), []);

  const clear = useCallback(async () => {
    await api.clearHistory();
    setQueries([]);
  }, []);

  return { queries, refresh, prepend, clear };
}
