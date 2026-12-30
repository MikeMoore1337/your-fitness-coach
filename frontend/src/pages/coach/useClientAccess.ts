import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { Client } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';

// A relationship can be revoked in another browser. The roster refresh is too
// slow for an open record. Validate only the visible client, never the whole list.
export function useClientAccess(clientId: number | null) {
  const cache = useQueryClient();
  const [verified, setVerified] = useState<number | null>(null);
  const [failed, setFailed] = useState<number | null>(null);

  useEffect(() => {
    if (clientId === null) return;
    let timer: number | undefined;
    let request: AbortController | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      request?.abort();
      setVerified(null);
    };
    async function check() {
      if (document.hidden) return;
      request = new AbortController();
      const { signal } = request;
      try {
        await api<void>(`/api/v1/coach/clients/${clientId}/access`, {
          signal,
          timeoutMs: 3000,
          cache: 'no-store',
        });
        if (signal.aborted) return;
        setFailed(null);
        setVerified(clientId);
      } catch (error) {
        if (signal.aborted) return;
        setVerified(null);
        setFailed(clientId);
        cache.removeQueries({ queryKey: ['coach', 'client', clientId] });
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404) {
          // A late roster or summary response must not restore a revoked record.
          const { clients, clientSummaries, inbox, attention } = queryKeys.trainer;
          void cache.cancelQueries({ queryKey: clients });
          cache.setQueryData<Client[]>(clients, (rows) =>
            rows?.filter((row) => row.id !== clientId),
          );
          for (const queryKey of [clientSummaries, inbox, attention, ['coach', 'programs']]) {
            void cache.resetQueries({ queryKey });
          }
          return;
        }
      }
      timer = window.setTimeout(check, 1500);
    }
    const resume = () => {
      stop();
      void check();
    };
    // A window can regain focus after a native picker. Keep unsaved form
    // input while checking a tab that never went into the background.
    const recheck = () => {
      window.clearTimeout(timer);
      request?.abort();
      void check();
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', resume);
    window.addEventListener('offline', stop);
    window.addEventListener('online', resume);
    return () => {
      stop();
      cache.removeQueries({ queryKey: ['coach', 'client', clientId], type: 'inactive' });
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('offline', stop);
      window.removeEventListener('online', resume);
    };
  }, [cache, clientId]);
  return {
    allowed: clientId === null || verified === clientId,
    failed: clientId !== null && failed === clientId,
  };
}
