import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  ApiError,
  authDiscardChanged,
  authDiscardSnapshot,
  authIdentityPending,
} from '../../shared/api/client';
import type { Client, CoachAssignedProgram, ProgramTemplate } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  DisclosureIcon,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Select,
} from '../../shared/ui/common';
import { ProgramImportPanel } from '../programs/ProgramImportPanel';
import { CoachProgramBulkOperations } from './CoachProgramBulkOperations';

import type { ProgramTargets } from './CoachGroups';
import { AssignmentConfirmation } from './AssignmentConfirmation';
import {
  applyAssignments,
  previewAssignments,
  previewError,
  type AssignmentRow,
} from './programAssignment';
import { canAssignProgram, clientProgramLabel } from './coachWorkspace';

function clientName(client: Client): string {
  const name = client.full_name?.trim();
  const username = client.username?.trim();
  if (name && username) return `${name} · @${username}`;
  return name || (username ? `@${username}` : `Клиент ${client.id}`);
}

export function CoachProgramOperations({
  initialTargets,
  owner,
  retryRoster,
  clients,
  programs,
}: {
  initialTargets?: ProgramTargets;
  owner?: number;
  clients?: Client[];
  retryRoster?: () => void;
  programs: CoachAssignedProgram[];
}) {
  const { confirm, toast } = useFeedback();
  const queryClient = useQueryClient();
  const [session] = useState(() => ({ ...authDiscardSnapshot(), userId: owner }));
  const isCurrent = () => !authDiscardChanged(session) && !authIdentityPending();
  const [source, setSource] = useState(initialTargets);
  const [templateId, setTemplateId] = useState('');
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>(
    () => initialTargets?.recipients.map((row) => row.client_id) ?? [],
  );
  const [outcomes, setOutcomes] = useState<AssignmentRow[]>([]);
  const activeClients = useMemo(
    () => (clients ?? []).filter((client) => client.status === 'active' && client.id != null),
    [clients],
  );
  // The library can include private templates owned by currently linked clients.
  const templateKey = ['templates', 'coach', activeClients.map((client) => client.id)] as const;
  const templates = useQuery({
    queryKey: templateKey,
    enabled: clients !== undefined,
    queryFn: ({ signal }) => api<ProgramTemplate[]>('/api/v1/programs/templates/mine', { signal }),
    gcTime: 0,
  });
  const selectedTemplate = templates.isSuccess
    ? templates.data.find((template) => String(template.id) === templateId)
    : undefined;
  const selectedClients = activeClients.filter(
    (client) => client.id != null && selectedClientIds.includes(client.id),
  );
  const allClientsSelected =
    activeClients.length > 0 && selectedClients.length === activeClients.length;
  // The same checkboxes also select existing programs for revisions below.
  const byId = new Map(activeClients.map((client) => [client.id!, client]));
  const readyCount = selectedClients.filter(canAssignProgram).length;
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<{
    rows: AssignmentRow[];
    template: ProgramTemplate;
    states: Map<number, Client['program_status']>;
  }>();
  const review = confirmation?.rows ?? [];
  if (confirmation && selectedTemplate !== confirmation.template) {
    setConfirmation(undefined);
    setError('Шаблон изменился. Проверьте получателей заново.');
  }
  const pending = useRef(false);
  const attempts = useRef(new Map<number, { scope: string; key: string }>());

  const refresh = async () => {
    const { clients, capacity, clientSummaries, inbox, attention } = queryKeys.trainer;
    await Promise.all(
      [
        clients,
        capacity,
        clientSummaries,
        inbox,
        attention,
        ['coach', 'programs'],
        ['coach', 'client'],
        ['coach-groups'],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  };

  const preview = useMutation({
    networkMode: 'always',
    mutationFn: async (template: ProgramTemplate) => {
      if (!isCurrent()) throw new DOMException('Сессия изменилась', 'AbortError');
      return previewAssignments(template, selectedClientIds, byId, attempts.current, source);
    },
    onSuccess: async (rows, template) => {
      if (!isCurrent()) return;
      if (rows.some((row) => row.state === 'ready')) {
        setConfirmation({
          rows,
          template,
          states: new Map(rows.map((row) => [row.id, byId.get(row.id)?.program_status])),
        });
      } else {
        setOutcomes(rows);
        setSelectedClientIds([]);
        setError('Нет доступных получателей. Проверьте шаблон и выберите клиентов без плана.');
        await refresh();
      }
    },
    onError: async (reason) => {
      if (!isCurrent()) return;
      setError(previewError(reason));
      await refresh();
      if (isCurrent()) await queryClient.invalidateQueries({ queryKey: ['templates', 'coach'] });
    },
    onSettled: () => {
      pending.current = false;
    },
  });

  const assignment = useMutation({
    networkMode: 'always',
    mutationFn: (rows: AssignmentRow[]) => applyAssignments(rows, isCurrent),
    onError: () => {
      if (isCurrent())
        setError('Отправка прервана. Обновите список клиентов и проверьте назначения.');
    },
    onSuccess: async (rows) => {
      if (!isCurrent()) return;
      for (const row of rows) if (row.state === 'assigned') attempts.current.delete(row.id);
      await refresh();
      if (!isCurrent()) return;
      const latest = queryClient.getQueryData<Client[]>(queryKeys.trainer.clients);
      const results = rows.map((row) => {
        if (row.state !== 'failed' || row.hidden) return row;
        const client = latest?.find((c) => c.id === row.id && c.status === 'active');
        if (!client || canAssignProgram(client)) return row;
        return { ...row, detail: clientProgramLabel(client) };
      });
      setOutcomes(results);
      const failedIds = results
        .filter((row) => row.state === 'failed' && !row.hidden)
        .map((row) => row.id);
      setSelectedClientIds(failedIds);
      setSource(
        (current) =>
          current && {
            ...current,
            recipients: current.recipients.filter((row) => failedIds.includes(row.client_id)),
          },
      );
      const assigned = results.filter((row) => row.state === 'assigned').length;
      const skipped = results.filter((row) => row.state === 'skipped').length;
      const remaining = results.length - assigned - skipped;
      toast(
        `Назначено: ${assigned}. Пропущено: ${skipped}. Требуют проверки: ${remaining}.`,
        remaining ? 'error' : 'success',
      );
    },
    onSettled: () => {
      pending.current = false;
    },
  });

  const retryCount = outcomes.filter((row) => row.state === 'unknown' && byId.has(row.id)).length;
  const submit = (rows: AssignmentRow[]) => {
    if (pending.current || !rows.some((row) => row.attempt && byId.has(row.id))) return;
    pending.current = true;
    setConfirmation(undefined);
    assignment.mutate(
      rows.map((row) =>
        byId.has(row.id)
          ? row
          : { id: row.id, state: 'failed', hidden: true, detail: 'Нет действующей связи' },
      ),
    );
  };
  const reviewedCount = review.filter((row) => row.state === 'ready').length;
  const statusChanged = (row: AssignmentRow) =>
    byId.get(row.id)?.program_status !== confirmation?.states.get(row.id);
  const reviewChanged = review.some((row) => {
    const client = byId.get(row.id);
    return statusChanged(row) || (row.state === 'ready' && (!client || !canAssignProgram(client)));
  });
  const recipientName = (row: AssignmentRow, i: number) => {
    const client = byId.get(row.id);
    return client && !row.hidden ? clientName(client) : `Получатель ${i + 1}`;
  };

  const clone = useMutation({
    mutationFn: (sourceTemplateId: number) =>
      api<ProgramTemplate>(`/api/v1/programs/templates/${sourceTemplateId}/clone`, {
        method: 'POST',
      }),
    onSuccess: async (template) => {
      setTemplateId(String(template.id));
      queryClient.setQueryData<ProgramTemplate[]>(templateKey, (current) =>
        current ? [template, ...current] : [template],
      );
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      toast(`Создана копия «${template.title}»`);
    },
    onError: (error) =>
      toast(
        error instanceof ApiError && error.status === 403
          ? 'У вас нет доступа к исходному шаблону.'
          : error instanceof ApiError && error.status === 404
            ? 'Исходный шаблон уже недоступен. Обновите список.'
            : 'Не удалось создать копию шаблона. Повторите попытку.',
        'error',
      ),
  });

  const busy = preview.isPending || assignment.isPending || clone.isPending;
  const assignSelected = () => {
    if (!selectedTemplate || !readyCount || busy || pending.current || review.length || retryCount)
      return;
    pending.current = true;
    setError('');
    setOutcomes([]);
    preview.mutate(selectedTemplate);
  };

  const cloneSelectedTemplate = async () => {
    if (!selectedTemplate) return;
    const approved = await confirm({
      title: 'Создать копию шаблона?',
      message:
        `«${selectedTemplate.title}» будет скопирован в ваши шаблоны. ` +
        'Исходная программа и назначения клиентов не изменятся.',
      confirmText: 'Создать копию',
    });
    if (approved) clone.mutate(selectedTemplate.id);
  };

  const setAllClientsSelected = () => {
    setError('');
    setSelectedClientIds(
      allClientsSelected
        ? []
        : activeClients.flatMap((client) => (client.id == null ? [] : [client.id])),
    );
  };

  // Keep the original receipt keys and completed rows through an offline
  // roster refresh, but never render private names or templates on an error.
  if (!clients)
    return retryRoster ? (
      <ErrorState message="Не удалось проверить список клиентов." retry={retryRoster} />
    ) : (
      <LoadingState label="Проверяем список клиентов…" />
    );

  return (
    <Card
      className="coach-program-operations"
      defaultOpen={Boolean(initialTargets || outcomes.length)}
      title="Подготовить и назначить программу"
      description="Импортируйте исходную программу или выберите базовый шаблон. Каждое назначение и последующие правки хранят отдельную историю клиента."
    >
      <details className="coach-program-operations__import">
        <summary className="yfc-disclosure-summary">
          Импортировать программу с источником
          <DisclosureIcon />
        </summary>
        <ProgramImportPanel
          onImported={() => void queryClient.invalidateQueries({ queryKey: ['templates'] })}
        />
      </details>

      {templates.isLoading ? (
        <LoadingState label="Загружаем базовые шаблоны…" />
      ) : templates.error ? (
        <ErrorState
          message="Не удалось загрузить шаблоны программ. Повторите попытку."
          retry={() => void templates.refetch()}
        />
      ) : templates.data?.length ? (
        <form
          className="coach-program-operations__form"
          onSubmit={(event) => {
            event.preventDefault();
            assignSelected();
          }}
        >
          <Field label="Базовый шаблон" labelFor="coach-program-template">
            <Select
              id="coach-program-template"
              required
              value={templateId}
              disabled={busy || Boolean(retryCount)}
              onChange={(event) => {
                setTemplateId(event.target.value);
                setError('');
                setOutcomes([]);
              }}
            >
              <option value="">Выберите шаблон</option>
              {templates.data.map((template) => (
                <option value={template.id} key={template.id}>
                  {template.title} · {template.default_duration_weeks} нед.
                </option>
              ))}
            </Select>
          </Field>

          {activeClients.length ? (
            <fieldset className="coach-program-operations__client-fieldset">
              <legend>Клиенты</legend>
              <Button
                type="button"
                variant="secondary"
                onClick={setAllClientsSelected}
                disabled={busy}
              >
                {allClientsSelected ? 'Снять выбор' : 'Выбрать всех'}
              </Button>
              <div className="coach-program-operations__clients">
                {activeClients.map((client) => {
                  const id = client.id;
                  if (id == null) return null;
                  const current = programs.find(
                    (program) => program.client_id === id && program.is_active,
                  );
                  return (
                    <label className="coach-program-operations__client" key={id}>
                      <input
                        type="checkbox"
                        checked={selectedClientIds.includes(id)}
                        disabled={busy}
                        onChange={(event) => {
                          setError('');
                          setSelectedClientIds((currentIds) =>
                            event.target.checked
                              ? [...currentIds, id]
                              : currentIds.filter((currentId) => currentId !== id),
                          );
                        }}
                      />
                      <span>
                        <strong>{clientName(client)}</strong>
                        <small>
                          {clientProgramLabel(client)}
                          {current && client.program_status === 'coach'
                            ? ` · ${current.title}`
                            : null}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <EmptyState
              title="Нет активных клиентов"
              text="После подтверждения связи с клиентом его можно будет добавить в назначение."
            />
          )}

          <p className="coach-program-operations__note">
            Шаблон не изменится, активная программа автоматически не заменяется.
          </p>
          {selectedClientIds.length > 0 && (
            <p role="status">
              Без плана: {readyCount}. Пропущено: {selectedClientIds.length - readyCount}.{' '}
              {readyCount < selectedClientIds.length &&
                'Выберите клиентов без плана или проверьте список после завершения программы.'}
            </p>
          )}
          <Button
            type="submit"
            disabled={busy || !selectedTemplate || !readyCount || Boolean(retryCount)}
          >
            {preview.isPending
              ? 'Проверяем получателей…'
              : assignment.isPending
                ? 'Назначаем…'
                : `Назначить выбранным · ${readyCount}`}
          </Button>
          {selectedClientIds.length > readyCount && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void refresh()}
            >
              Обновить список клиентов
            </Button>
          )}
        </form>
      ) : (
        <EmptyState
          title="Базовых шаблонов пока нет"
          text="Импортируйте программу выше или создайте шаблон в разделе программ."
        />
      )}

      {selectedTemplate && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => void cloneSelectedTemplate()}
          disabled={busy || Boolean(retryCount)}
        >
          {clone.isPending ? 'Создаём копию…' : 'Создать копию выбранного шаблона'}
        </Button>
      )}

      {review.length > 0 && selectedTemplate && (
        <AssignmentConfirmation
          template={selectedTemplate}
          count={reviewedCount}
          changed={reviewChanged}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() => {
            if (!reviewChanged && confirmation?.template === selectedTemplate) submit(review);
          }}
        >
          {review.map((row, i) => (
            <li key={row.id}>
              <strong>{recipientName(row, i)}</strong> —{' '}
              {byId.has(row.id)
                ? statusChanged(row)
                  ? clientProgramLabel(byId.get(row.id)!)
                  : row.detail
                : 'Нет действующей связи'}
            </li>
          ))}
        </AssignmentConfirmation>
      )}

      {error && <p role="alert">{error}</p>}
      {outcomes.length > 0 && (
        <ul className="coach-program-operations__results" aria-live="polite">
          {outcomes.map((item, i) => (
            <li
              key={item.id}
              className={
                item.state === 'failed' || item.state === 'unknown' ? 'is-failed' : undefined
              }
            >
              <strong>{recipientName(item, i)}:</strong>{' '}
              {!byId.has(item.id)
                ? 'Нет действующей связи'
                : item.state === 'skipped'
                  ? 'Пропущено. ' + item.detail
                  : item.state === 'failed'
                    ? 'Не назначено. ' + item.detail
                    : item.detail}
            </li>
          ))}
        </ul>
      )}
      {retryCount > 0 && (
        <Button type="button" disabled={busy} onClick={() => submit(outcomes)}>
          Повторить без ответа · {retryCount}
        </Button>
      )}
      <CoachProgramBulkOperations
        programs={programs}
        selectedClients={selectedClients}
        selectedTemplate={selectedTemplate}
      />
    </Card>
  );
}
