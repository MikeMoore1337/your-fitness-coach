import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { components } from '../../shared/api/schema';
import { formatCalendarDate } from '../../shared/dateTime';
import { Button, ErrorState, LoadingState } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';

type Item = components['schemas']['PreviousAssignment'];
function day(value: string) {
  return formatCalendarDate(value, { day: 'numeric', month: 'short', year: 'numeric' });
}
function date(value: string) {
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
}

export function PreviousAssignment({
  clientId,
  relationshipId,
  checkInId,
}: {
  clientId: number;
  relationshipId: number;
  checkInId: number;
}) {
  const url = '/api/v1/coach/check-ins/' + checkInId + '/previous-assignment';
  const [shown, setShown] = useState<number | null>(null);
  const panel = useRef<HTMLElement>(null);
  const returning = useRef(false);
  const query = useQuery({
    queryKey: ['previous-assignment', clientId, relationshipId, checkInId],
    queryFn: ({ signal }) =>
      api<Item | null>(url + '?client_id=' + clientId + '&relationship_id=' + relationshipId, {
        signal,
      }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
  });
  const verify = useMutation({
    mutationFn: (item: Item) =>
      api<Item>(url + '/verify', {
        method: 'POST',
        body: {
          client_id: clientId,
          relationship_id: relationshipId,
          feedback_id: item.id,
          due_at: item.due_at,
          completed_at: item.completed_at,
          set_id: item.source?.set_id ?? null,
          set_version: item.source?.version ?? null,
        },
      }),
    retry: false,
    onSettled: async () => {
      await query.refetch();
    },
  });
  const item = query.data;
  const source = item?.source;
  const open = !!source && shown === source.set_id;
  useLayoutEffect(() => {
    if (open) {
      panel.current?.focus();
      returning.current = true;
    } else if (returning.current) {
      panel.current?.querySelector('button')?.focus();
      returning.current = false;
    }
  }, [open]);
  if (query.error)
    return <ErrorState message="Прошлое задание недоступно" retry={() => void query.refetch()} />;
  if (!query.isFetchedAfterMount || query.isPending)
    return <LoadingState label="Проверяем прошлое задание…" />;
  if (!item) return null;
  return (
    <section className="client-note stack" aria-label="Прошлое задание" ref={panel} tabIndex={-1}>
      {open ? (
        <>
          <Button variant="ghost" type="button" onClick={() => setShown(null)}>
            <Icon name="arrow-left" size={16} />К анкете
          </Button>
          <h4>{source.title}</h4>
          <small>{day(source.day)} · только просмотр</small>
          <strong>Последний рабочий подход</strong>
          <p>
            Подход {source.set_number}
            {source.reps != null ? ' · повторов ' + source.reps : ''}
            {source.weight != null ? ' · ' + source.weight.toLocaleString('ru-RU') + ' кг' : ''}
          </p>
          <p>Запас повторений · {source.rir}</p>
        </>
      ) : (
        <>
          <h4>Прошлое задание</h4>
          <small>
            {day(item.week_start)} – {day(item.week_end)}
          </small>
          <strong>{item.title}</strong>
          <small>{item.due_at ? 'Срок · ' + date(item.due_at) : 'Без срока'}</small>
          {item.completed_at ? (
            <span className="weekly-assignment-mark">
              <Icon name="check" size={16} /> Отмечено клиентом · {date(item.completed_at)}
            </span>
          ) : (
            <span>Нет отметки клиента</span>
          )}
          {source ? (
            <Button
              type="button"
              variant="secondary"
              disabled={query.isFetching}
              onClick={async () => {
                const fresh = await query.refetch();
                if (!fresh.error && fresh.data?.source?.set_id === source.set_id)
                  setShown(source.set_id);
              }}
            >
              <span>
                Есть запись · запас {source.rir}
                <br />
                {source.title} · {day(source.day)}
              </span>
              <Icon name="chevron-right" size={16} />
            </Button>
          ) : (
            <span>Подходящей записи нет</span>
          )}
          {item.verified_at ? (
            <strong role="status">Проверено тренером · {date(item.verified_at)}</strong>
          ) : (
            <>
              <small>Тренер ещё не проверил</small>
              {verify.isError && (
                <span role="alert">Не удалось подтвердить. Проверьте данные и повторите.</span>
              )}
              <Button
                type="button"
                variant="secondary"
                disabled={query.isFetching || verify.isPending}
                onClick={() => verify.mutate(item)}
              >
                Подтвердить выполнение
              </Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
