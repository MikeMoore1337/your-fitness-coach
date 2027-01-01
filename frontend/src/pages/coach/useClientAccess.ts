import { useEffect, useState, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ApiSchemas, Client } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';

// A relationship can be revoked in another browser. The roster refresh is too
// slow for an open record. Validate only the visible client, never the whole list.
export function useClientAccess(clientId: number | null) {
  const cache = useQueryClient();
  const [verified, setVerified] = useState<{
    clientId: number;
    link?: ApiSchemas['CoachAccess'];
  } | null>(null);
  const retry = useRef<((scope?: 'nutrition') => void) | null>(null);
  const revalidate = useCallback((scope?: 'nutrition') => retry.current?.(scope), []);
  const [failed, setFailed] = useState<number | null>(null);

  useEffect(() => {
    if (clientId === null) return;
    const id = clientId;
    let last: ApiSchemas['CoachAccess'] | undefined;
    const discard = (all: boolean) => {
      const trainer = queryKeys.trainer;
      const privateKeys: (readonly unknown[])[] = [
        trainer.clientCheckIns(id),
        trainer.clientReviewWorkspace(id),
        trainer.clientSummary(id),
        ['workout', 'nutrition-report', id],
        ['coach-nutrition-proposals', id],
        ['coach-nutrition-assignments', id],
        ['coach-nutrition-plan', id],
        ['coach-nutrition-source', id],
      ];
      if (all) privateKeys.push(['coach', 'client', id], queryKeys.measurements.subject(id));
      for (const queryKey of privateKeys) cache.removeQueries({ queryKey });
      for (const queryKey of [
        trainer.clientSummaries,
        trainer.inbox,
        trainer.attention,
        ['coach', 'check-in-reviews'],
      ]) {
        void cache.resetQueries({ queryKey });
      }
      void cache.cancelQueries({ queryKey: trainer.clients });
      cache.setQueryData<Client[]>(trainer.clients, (rows) =>
        rows?.map((row) => (row.id === id ? { ...row, kbju: null } : row)),
      );
    };
    let timer: number | undefined;
    let request: AbortController | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      request?.abort();
      setVerified(null);
    };
    async function check() {
      if (document.hidden || !navigator.onLine) return;
      request = new AbortController();
      const { signal } = request;
      try {
        const link = await api<ApiSchemas['CoachAccess'] | undefined>(
          `/api/v1/coach/clients/${id}/access`,
          {
            headers: { 'X-Coach-Access-Details': 'true' },
            signal,
            timeoutMs: 3000,
            cache: 'no-store',
          },
        );
        if (signal.aborted) return;
        if (
          link !== undefined &&
          (!link ||
            !Number.isSafeInteger(link.relationship_id) ||
            link.relationship_id < 1 ||
            typeof link.nutrition !== 'boolean')
        )
          throw new Error('Права не подтверждены');
        const replaced = last && last.relationship_id !== link?.relationship_id;
        if (replaced || (last && last.nutrition !== link?.nutrition)) {
          discard(!!replaced);
          void cache.invalidateQueries({ queryKey: queryKeys.trainer.clients });
        }
        last = link;
        setFailed(null);
        setVerified((current) =>
          current?.clientId === id &&
          current.link?.relationship_id === link?.relationship_id &&
          current.link?.nutrition === link?.nutrition
            ? current
            : { clientId: id, link },
        );
      } catch (error) {
        if (signal.aborted) return;
        setVerified(null);
        setFailed(clientId);
        discard(true);
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404) {
          // A late roster or summary response must not restore a revoked record.
          const { clients } = queryKeys.trainer;
          void cache.cancelQueries({ queryKey: clients });
          cache.setQueryData<Client[]>(clients, (rows) =>
            rows?.filter((row) => row.id !== clientId),
          );
          void cache.resetQueries({ queryKey: ['coach', 'programs'] });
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
    retry.current = (scope) => {
      if (scope === 'nutrition') {
        // Keep the closed-access explanation in place while checking the relationship.
        discard(false);
        recheck();
        return;
      }
      stop();
      setFailed(id);
      discard(true);
      timer = window.setTimeout(check, 1500);
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', resume);
    window.addEventListener('offline', stop);
    window.addEventListener('online', resume);
    return () => {
      retry.current = null;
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
    allowed: clientId === null || verified?.clientId === clientId,
    nutrition: verified?.clientId === clientId && verified?.link?.nutrition === true,
    relationship: verified?.clientId === clientId ? verified?.link?.relationship_id : undefined,
    revalidate,
    failed: clientId !== null && failed === clientId,
  };
}
