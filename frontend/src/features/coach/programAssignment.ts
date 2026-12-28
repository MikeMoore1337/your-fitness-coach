import { api, ApiError, apiErrorDetailIncludes } from '../../shared/api/client';
import type { ApiSchemas, Client, ProgramTemplate } from '../../shared/api/types';
import type { ProgramTargets } from './CoachGroups';
import { createIdempotencyKey } from './assignmentKey';
import { canAssignProgram, clientProgramLabel } from './coachWorkspace';

type Recipient = ApiSchemas['BulkRecipient'];

type AssignmentAttempt = {
  id: number;
  key: string;
  templateId: number;
  body: {
    duration_weeks: number;
    replace_active: false;
    link_id: number;
    groups: Record<string, number>;
  };
};

export type AssignmentRow = {
  id: number;
  state: 'ready' | 'skipped' | 'assigned' | 'failed' | 'unknown';
  detail: string;
  attempt?: AssignmentAttempt;
  hidden?: boolean;
};

export function assignmentSummary(total: number, ready: number) {
  return `Получат программу: ${ready}. Пропущено: ${total - ready}.`;
}

export async function previewAssignments(
  template: ProgramTemplate,
  ids: number[],
  clients: Map<number, Client>,
  attempts: Map<number, { scope: string; key: string }>,
  source?: ProgramTargets,
): Promise<AssignmentRow[]> {
  const previous = new Map(source?.recipients.map((row) => [row.client_id, row]));
  const fromGroup = (id: number) => previous.has(id) && !source?.direct.includes(id);
  const groups = ids.some(fromGroup) ? (source?.groups ?? {}) : {};
  const recipients = await api<Recipient[]>('/api/v1/coach/bulk/preview', {
    method: 'POST',
    // Explicit ids retain a row for a client who disconnected after group selection.
    body: { action: 'program', client_ids: ids, groups, template_id: template.id },
  });
  const checked = new Map(recipients.map((row) => [row.client_id, row]));
  return ids.map((id) => {
    const row = checked.get(id);
    const client = clients.get(id);
    const original = previous.get(id);
    if (!client || !row?.link_id || (original && original.link_id !== row.link_id)) {
      return { id, state: 'skipped', detail: 'Нет действующей связи', hidden: true };
    }
    if (!row.eligible || !canAssignProgram(client)) {
      return {
        id,
        state: 'skipped',
        detail:
          row.reason ||
          (canAssignProgram(client) ? 'Назначение недоступно' : clientProgramLabel(client)),
      };
    }
    const body = {
      duration_weeks: template.default_duration_weeks,
      replace_active: false as const,
      link_id: row.link_id,
      groups: fromGroup(id) ? groups : {},
    };
    const scope = JSON.stringify([id, template.id, body]);
    const prior = attempts.get(id);
    const key = prior?.scope === scope ? prior.key : createIdempotencyKey();
    attempts.set(id, { scope, key });
    return {
      id,
      state: 'ready',
      detail: 'Получит программу',
      attempt: {
        id,
        templateId: template.id,
        key,
        body,
      },
    };
  });
}

export function previewError(error: unknown) {
  if (error instanceof ApiError && error.status === 409)
    return 'Состав группы изменился. Вернитесь к группам и заново выберите получателей.';
  if (error instanceof ApiError && [403, 404].includes(error.status))
    return 'Назначение недоступно. Проверьте шаблон и получателей.';
  return 'Не удалось проверить получателей. Проверьте соединение и повторите попытку.';
}

async function sendAssignment(
  attempt: AssignmentAttempt,
  isCurrent: () => boolean,
  lostResponse: boolean,
): Promise<AssignmentRow> {
  const { id, templateId, key, body } = attempt;
  // A lost response can follow a committed transaction. Replay only this exact request.
  for (let retry = 0; ; retry++) {
    if (!isCurrent()) throw new DOMException('Сессия изменилась', 'AbortError');
    try {
      const receipt = await api<ApiSchemas['ProgramAssignmentResponse']>(
        `/api/v1/coach/clients/${id}/templates/${templateId}/assign`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body,
        },
      );
      if (!Number.isSafeInteger(receipt?.user_program_id) || receipt.user_program_id <= 0)
        throw new SyntaxError('Нет подтверждения');
      return { id, state: 'assigned', detail: 'программа назначена' };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        if (!isCurrent()) throw error;
        return {
          id,
          state: 'unknown',
          detail: 'Ответ не получен. Проверьте назначение повторно.',
          attempt,
        };
      }
      const uncertain =
        error instanceof SyntaxError ||
        (error instanceof ApiError && (error.status === 0 || error.status >= 500));
      // The client lock is taken before the receipt lookup. A busy client on
      // retry cannot prove that the original transaction failed.
      if (
        uncertain ||
        ((lostResponse || retry > 0) && apiErrorDetailIncludes(error, 'Данные клиента меняются'))
      ) {
        if (uncertain && !retry) continue;
        return {
          id,
          state: 'unknown',
          detail: 'Ответ не получен. Проверьте назначение повторно.',
          attempt,
        };
      }
      if (error instanceof ApiError && error.status === 404)
        return {
          id,
          state: 'failed',
          hidden: true,
          detail: 'Нет действующей связи или доступа к шаблону.',
        };
      if (error instanceof ApiError && error.status === 409) {
        if (
          apiErrorDetailIncludes(error, 'active program replacement') ||
          apiErrorDetailIncludes(error, 'уже есть активная программа')
        )
          return {
            id,
            state: 'failed',
            detail: 'У клиента уже есть активная программа. Текущий план сохранён.',
          };
        if (apiErrorDetailIncludes(error, 'групп'))
          return { id, state: 'failed', detail: previewError(error) };
        return { id, state: 'failed', detail: 'Условия изменились. Проверьте получателя ещё раз.' };
      }
      return {
        id,
        state: 'failed',
        detail: 'Назначение недоступно. Проверьте шаблон и получателя.',
      };
    }
  }
}

export async function applyAssignments(rows: AssignmentRow[], isCurrent: () => boolean) {
  // Bound concurrent API traffic on large groups. Keep earlier results across retries.
  const results: AssignmentRow[] = [];
  for (let start = 0; start < rows.length; start += 4) {
    results.push(
      ...(await Promise.all(
        rows
          .slice(start, start + 4)
          .map((row) =>
            row.attempt ? sendAssignment(row.attempt, isCurrent, row.state === 'unknown') : row,
          ),
      )),
    );
  }
  return results;
}
