import { DateInput } from '../../shared/ui/PickerInput';
import { canAssignProgram, clientProgramLabel } from './coachWorkspace';
import { createIdempotencyKey } from './assignmentKey';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { ApiSchemas, Client, CommunicationWorkflowTemplateList } from '../../shared/api/types';
import { Button, SegmentedControl } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { queryKeys } from '../../shared/queryKeys';
import { clientName } from './CoachPractice';

type Group = ApiSchemas['GroupView'];
type Recipient = ApiSchemas['BulkRecipient'];
export type ProgramTargets = {
  recipients: Recipient[];
  groups: Record<string, number>;
  direct: number[];
};
type Status = { ok: boolean; title: string; url?: string };
type Action = 'task' | 'draft' | 'report' | 'program';
const base = '/api/v1/coach';
const actions = { task: 'Задание', draft: 'Черновики', report: 'Отчёты', program: 'Программа' };
const toggle = (ids: number[], id: number) =>
  ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];

export function CoachGroups({
  clients,
  owner,
  onPrograms,
  onFilter,
}: {
  clients: Client[];
  owner: number;
  onPrograms: (targets: ProgramTargets) => void;
  onFilter: (ids: number[] | null) => void;
}) {
  const { confirm } = useFeedback();
  const cache = useQueryClient();
  const [mode, setMode] = useState<'list' | 'edit' | 'select' | 'preview' | 'result'>('list');
  const [selected, setSelected] = useState<number[]>([]);
  const [groups, setGroups] = useState<number[]>([]);
  const [editing, setEditing] = useState<Group>();
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action>('task');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [template, setTemplate] = useState('');
  const [key, setKey] = useState('');
  const [snapshot, setSnapshot] = useState<Record<string, number>>({});
  const [targets, setTargets] = useState<Recipient[]>([]);
  const [results, setResults] = useState<Record<number, Status>>({});
  const [error, setError] = useState('');
  const [active, setActive] = useState<number>();
  const query = useQuery({
    queryKey: ['coach-groups', owner],
    queryFn: async () => {
      const all: Group[] = [];
      for (;;) {
        const more = await api<Group[]>(base + '/groups?limit=100&offset=' + all.length);
        all.push(...more);
        if (more.length < 100) return all;
      }
    },
    retry: false,
  });
  const templates = useQuery({
    queryKey: queryKeys.trainer.communicationWorkflowTemplates,
    queryFn: () =>
      api<CommunicationWorkflowTemplateList>(base + '/workflow-templates/communication'),
    enabled: action === 'draft',
  });
  const roster = new Map(clients.map((c) => [c.id, clientName(c)]));
  const shown = clients.filter(
    (c) =>
      c.id != null && clientName(c).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const available = query.data ?? [];
  const chosen = available.filter((g) => groups.includes(g.id));
  function reset() {
    setMode('list');
    setSelected([]);
    setSearch('');
    setError('');
    setGroups([]);
    setResults({});
    setTargets([]);
    setEditing(undefined);
    setName('');
    setActive(undefined);
    onFilter(null);
  }
  const edit = (g?: Group) => {
    reset();
    setEditing(g);
    setSelected(g?.client_ids ?? []);
    setName(g?.name ?? '');
    setMode('edit');
  };
  const save = useMutation({
    mutationFn: async (remove: boolean) => {
      const path = base + '/groups' + (editing ? '/' + editing.id : '');
      if (remove) await api(path + '?version=' + editing?.version, { method: 'DELETE' });
      else
        await api(path, {
          method: editing ? 'PUT' : 'POST',
          body: { name, client_ids: selected, version: editing?.version },
        });
    },
    onSuccess: async () => {
      reset();
      await query.refetch();
    },
    onError: (e) => setError(e.message),
  });
  const preview = useMutation({
    mutationFn: async () => {
      const versions = Object.fromEntries(chosen.map((g) => [g.id, g.version]));
      const rows = await api<Recipient[]>(base + '/bulk/preview', {
        method: 'POST',
        body: { groups: versions, client_ids: selected, action },
      });
      setSnapshot(versions);
      setTargets(rows);
      setKey(createIdempotencyKey());
      setResults({});
      setError('');
      setMode('preview');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) void query.refetch();
      setError(e.message);
    },
  });
  const execute = useMutation({
    mutationFn: async () => {
      const pending = targets.filter((t) => t.eligible && !results[t.client_id]?.ok);
      if (action === 'program') {
        onPrograms({ recipients: targets, groups: snapshot, direct: selected });
        return;
      }
      setMode('result');
      for (const target of pending) {
        const id = target.client_id;
        let outcome: Status;
        try {
          if (action === 'report') {
            const file = await api<ApiSchemas['ProgressReportDownloadLinkResponse']>(
              base + '/clients/' + id + '/progress-report/download-link',
              { method: 'POST' },
            );
            const url = new URL(file.url, location.origin);
            if (!url.pathname.startsWith('/api/v1/workouts/progress/report/file/')) throw Error();
            outcome = { ok: true, title: 'Открыть отчёт', url: url.pathname };
          } else {
            await api(base + '/bulk/target', {
              method: 'POST',
              body: {
                client_id: id,
                link_id: target.link_id,
                groups: selected.includes(id) ? {} : snapshot,
                request_key: key,
                task_title: action === 'task' ? title : undefined,
                due_on: action === 'task' ? due : undefined,
                template_id: action === 'draft' ? Number(template) : undefined,
              },
            });
            outcome = {
              ok: true,
              title: action === 'task' ? 'Задание создано' : 'Черновик готов к проверке',
            };
          }
        } catch (e) {
          outcome = { ok: false, title: e instanceof ApiError ? e.message : 'Ответ не получен' };
        }
        setResults((old) => ({ ...old, [id]: outcome }));
      }
      await cache.invalidateQueries({
        queryKey:
          action === 'task'
            ? queryKeys.trainer.tasks
            : queryKeys.trainer.communicationWorkflowTemplates,
      });
    },
  });
  const busy = save.isPending || execute.isPending || preview.isPending;
  const heading = {
    list: 'Группы',
    edit: editing ? 'Изменить группу' : 'Создать группу',
    select: 'Выбор получателей',
    preview: 'Проверка получателей',
    result: 'Результат операции',
  }[mode];
  const programClients = new Map(clients.map((client) => [client.id, client]));
  const programReason = (target: Recipient) => {
    const client = programClients.get(target.client_id);
    if (!client || !target.link_id) return 'Нет действующей связи';
    if (!canAssignProgram(client)) return clientProgramLabel(client);
    return target.eligible ? null : 'Статус изменился. Проверьте получателей заново.';
  };
  const ready = targets.filter((t) =>
    action === 'program' ? !programReason(t) : t.eligible && !results[t.client_id]?.ok,
  );
  return (
    <section className="practice" aria-label="Группы клиентов">
      <div className="practice-actions">
        <h2>{heading}</h2>
        {mode === 'list' && query.isError && (
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
            Повторить загрузку
          </Button>
        )}
        {mode !== 'list' && (
          <Button disabled={busy} variant="secondary" onClick={reset}>
            К группам
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {mode === 'list' && (
        <>
          <div className="practice-actions">
            <Button onClick={() => edit()}>Создать группу</Button>
            <Button
              disabled={!clients.length}
              variant="secondary"
              onClick={() => {
                reset();
                setMode('select');
              }}
            >
              Выбрать нескольких
            </Button>
          </div>
          {query.isPending ? (
            <p role="status">Загружаем группы…</p>
          ) : query.isError ? (
            <p role="alert">Не удалось загрузить группы клиентов.</p>
          ) : available.length === 0 ? (
            <p>Создайте группу, чтобы выбирать клиентов вместе.</p>
          ) : (
            <>
              <label className="field">
                Поиск групп
                <input
                  className="ui-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              {available
                .filter((g) => g.name.toLowerCase().includes(search.trim().toLowerCase()))
                .map((g) => (
                  <div key={g.id} className="practice-row">
                    <Button
                      variant="secondary"
                      aria-pressed={g.id === active}
                      onClick={() => {
                        setActive(g.id === active ? undefined : g.id);
                        onFilter(g.id === active ? null : g.client_ids);
                      }}
                    >
                      {g.name} · {g.count}
                    </Button>
                    <Button variant="secondary" onClick={() => edit(g)}>
                      Изменить
                    </Button>
                  </div>
                ))}
            </>
          )}
        </>
      )}
      {mode === 'edit' && (
        <label className="field">
          Название группы
          <input
            className="ui-input"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      {mode === 'select' && (
        <>
          <SegmentedControl
            ariaLabel="Действие"
            options={Object.entries(actions).map(([value, label]) => ({
              value,
              label,
              disabled: busy,
            }))}
            value={action}
            onChange={(v) => setAction(v as Action)}
          />
          {action === 'task' && (
            <>
              <label className="field">
                Задание
                <input
                  className="ui-input"
                  maxLength={240}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="field">
                Срок до 18 часов по вашему времени
                <DateInput
                  className="ui-input"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
            </>
          )}
          {action === 'draft' && (
            <label className="field">
              Шаблон
              <select
                className="ui-input"
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
              >
                <option value="">Выберите шаблон</option>
                {(templates.data?.items ?? [])
                  .filter((t) => t.is_active)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {available.map((g) => (
            <label key={g.id} className="practice-check">
              <input
                type="checkbox"
                checked={groups.includes(g.id)}
                disabled={busy}
                onChange={() => setGroups(toggle(groups, g.id))}
              />
              {g.name} · {g.count}
            </label>
          ))}
        </>
      )}
      {(mode === 'select' || mode === 'edit') && (
        <>
          <label className="field">
            Поиск клиентов
            <input
              className="ui-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="practice-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                setSelected([
                  ...new Set([...selected, ...shown.flatMap((c) => (c.id ? [c.id] : []))]),
                ])
              }
            >
              Выбрать найденных
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setSelected([])}>
              Снять выбор
            </Button>
          </div>
          <div className="practice-list">
            {shown.map(
              (c) =>
                c.id && (
                  <label className="practice-check" key={c.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(c.id)}
                      disabled={busy}
                      onChange={() => setSelected(toggle(selected, Number(c.id)))}
                    />
                    {clientName(c)}
                  </label>
                ),
            )}
          </div>
          {mode === 'edit' ? (
            <>
              <Button disabled={busy || !name.trim()} onClick={() => save.mutate(false)}>
                Сохранить группу · {selected.length}
              </Button>
              {editing && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Удалить группу?',
                        message: 'Клиенты, назначения и история сохранятся.',
                        confirmText: 'Удалить',
                      })
                    )
                      save.mutate(true);
                  }}
                >
                  Удалить группу
                </Button>
              )}
            </>
          ) : (
            <Button
              disabled={
                busy ||
                (!groups.length && !selected.length) ||
                (action === 'task' && (!title.trim() || !due)) ||
                (action === 'draft' && !template)
              }
              onClick={() => preview.mutate()}
            >
              Проверить получателей
            </Button>
          )}
        </>
      )}
      {(mode === 'preview' || mode === 'result') && (
        <>
          <p>
            {chosen.map((g) => g.name).join(', ')} · Получателей {targets.length}
          </p>
          <strong>
            {actions[action]}{' '}
            {action === 'task'
              ? title
              : action === 'draft'
                ? (templates.data?.items ?? []).find((t) => t.id === Number(template))?.name
                : ''}
          </strong>
          {action === 'draft' && (
            <p>
              Черновики можно проверить и отправить по одному в шаблонах. Автоматической отправки
              нет.
            </p>
          )}
          {action === 'report' && (
            <p>
              Каждый отчёт доступен по отдельной временной ссылке. Клиентам ничего не отправляется.
            </p>
          )}
          {targets.map((t) => {
            const r = results[t.client_id];
            return (
              <div className="practice-row" key={t.client_id}>
                <span>
                  {t.link_id
                    ? (roster.get(t.client_id) ?? 'Недоступный клиент')
                    : 'Недоступный клиент'}
                </span>
                {r?.url ? (
                  <a href={r.url} target="_blank" rel="noreferrer">
                    {r.title}
                  </a>
                ) : (
                  <b>
                    {action === 'program'
                      ? (programReason(t) ?? 'Можно назначить')
                      : (t.reason ?? r?.title ?? (execute.isPending ? 'В работе' : 'Готово'))}
                  </b>
                )}
              </div>
            );
          })}
          <p role="status">
            {action === 'program'
              ? `Можно назначить: ${ready.length}. Пропущено: ${targets.length - ready.length}. ${ready.length ? 'Проверим ещё раз при выборе шаблона.' : 'Измените выбор или повторите проверку после завершения программы.'}`
              : `Успешно ${Object.values(results).filter((r) => r.ok).length} · исключено ${targets.filter((t) => !t.eligible).length}`}
          </p>
          {!!ready.length && (
            <Button disabled={busy} onClick={() => execute.mutate()}>
              {action === 'program'
                ? 'Перейти к программам'
                : mode === 'preview'
                  ? 'Подтвердить'
                  : 'Повторить только неудачные'}{' '}
              · {ready.length}
            </Button>
          )}
          {mode === 'preview' && (
            <Button variant="secondary" disabled={busy} onClick={() => setMode('select')}>
              Изменить выбор
            </Button>
          )}
        </>
      )}
    </section>
  );
}
