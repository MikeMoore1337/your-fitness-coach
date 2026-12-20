import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { ApiSchemas, CoachAssignedProgram } from '../../shared/api/types';
import {
  Button,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Select,
} from '../../shared/ui/common';

type ProposalList = ApiSchemas['ProgramProgressionProposalList'];
type Decision = 'discuss' | 'reject';

export function CoachProgressionInbox({ programs }: { programs: CoachAssignedProgram[] }) {
  const [selected, setSelected] = useState('');
  const active = programs.filter(
    (p) => p.is_active && (p.status === 'active' || p.status === 'scheduled'),
  );
  const current = active.find((p) => String(p.id) === selected) ?? active[0];
  if (!current)
    return (
      <EmptyState
        title="Нет активных программ"
        text="Предложения появятся после назначения программы."
      />
    );
  return (
    <>
      <Field labelFor="coach-progression-program" label="Клиент и программа">
        <Select
          id="coach-progression-program"
          value={current.id}
          onChange={(event) => setSelected(event.target.value)}
        >
          {active.map((p) => (
            <option key={p.id} value={p.id}>
              {p.client_full_name || p.client_username || 'Клиент ' + p.client_id} · {p.title}
            </option>
          ))}
        </Select>
      </Field>
      <ProgramSignals key={current.id} programId={current.id} />
    </>
  );
}

function ProgramSignals({ programId }: { programId: number }) {
  const cache = useQueryClient();
  const key = ['assigned-program', programId, 'progression-proposals'];
  const path = '/api/v1/programs/assigned/' + programId + '/progression-proposals';
  const query = useQuery({
    queryKey: key,
    queryFn: () => api<ProposalList>(path),
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  const review = useMutation({
    mutationFn: async ({
      exercise,
      decision,
    }: {
      exercise: ProposalList['exercises'][number];
      decision: Decision;
    }) => {
      const proposal = exercise.guidance.proposal;
      if (!proposal) throw new Error();
      const body: ApiSchemas['ProgressionProposalReviewRequest'] = {
        decision,
        workout_id: proposal.target_workout_id,
        exercise_id: exercise.exercise_id,
        expected_revision_number: proposal.target_revision_number,
        expected_set_versions: Object.fromEntries(
          (proposal.target_set_updates ?? []).map((row) => [row.set_id, row.set_version]),
        ),
      };
      return api<ApiSchemas['ProgressionProposalReviewResponse']>(
        path + '/' + proposal.proposal_id + '/review',
        { method: 'POST', body },
      );
    },
    onSettled: () => cache.invalidateQueries({ queryKey: key }),
  });
  if (query.isPending || query.isFetching) return <LoadingState label="Сверяем рабочие подходы…" />;
  if (query.error) {
    if (query.error instanceof ApiError && query.error.message.includes('No upcoming workout'))
      return <EmptyState title="Нет ближайшей тренировки" text="Проверьте расписание программы." />;
    return (
      <ErrorState
        message="Предложения недоступны. Проверьте доступ к программе."
        retry={() => void query.refetch()}
      />
    );
  }
  const rows = query.data.exercises.filter(
    ({ guidance: { proposal: p } }) =>
      p?.eligibility_status === 'eligible' &&
      p.proposed_action === 'set_load' &&
      p.proposed_weight != null &&
      p.target_set_updates?.length,
  );
  return (
    <>
      {review.isError && (
        <ErrorState
          message="Решение не сохранено. Сверьте актуальные данные."
          retry={() => {
            review.reset();
            void query.refetch();
          }}
        />
      )}
      {review.isSuccess && (
        <p role="status">
          {review.data.decision === 'discuss'
            ? 'Отмечено для обсуждения. Сообщение клиенту не отправлено.'
            : 'Предложение рассмотрено.'}{' '}
          Рабочий вес не изменён.
        </p>
      )}
      {!rows.length && (
        <EmptyState
          title="Нет предложений по нагрузке"
          text="Все доступные рекомендации рассмотрены или данных пока недостаточно."
        />
      )}
      {rows.map(({ guidance: g, ...item }) => {
        const p = g.proposal!;
        const unit = g.load_unit === 'kg' ? 'кг' : 'фунт.';
        const weight = p.proposed_weight!.toLocaleString('ru-RU') + ' ' + unit;
        return (
          <article className="coach-inbox__item" key={p.proposal_id}>
            <div className="coach-inbox__copy">
              <h3>
                {item.exercise_title} · {weight}
              </h3>
              <p>
                {g.message} {g.detail}
              </p>
              <details>
                <summary className="yfc-disclosure-summary">
                  Сверить подходы
                  <DisclosureIcon />
                </summary>
                {g.evidence.sessions.map((s) => (
                  <p key={s.workout_id}>
                    {s.scheduled_date} · рабочих подходов {s.working_set_count}
                    {s.load != null
                      ? ' · ' +
                        s.load.toLocaleString('ru-RU') +
                        ' ' +
                        (s.load_unit === 'kg' ? 'кг' : 'фунт.')
                      : ''}
                    {s.reps_min != null
                      ? ' · повторения ' +
                        s.reps_min +
                        (s.reps_max != null && s.reps_max !== s.reps_min ? '–' + s.reps_max : '')
                      : ''}
                  </p>
                ))}
                <p>Оба решения оставят вес в программе без изменений.</p>
                <div className="actions">
                  <Button
                    disabled={review.isPending}
                    onClick={() =>
                      review.mutate({ exercise: { ...item, guidance: g }, decision: 'discuss' })
                    }
                  >
                    Обсудить {weight}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={review.isPending}
                    onClick={() =>
                      review.mutate({ exercise: { ...item, guidance: g }, decision: 'reject' })
                    }
                  >
                    Оставить текущий вес
                  </Button>
                </div>
              </details>
            </div>
          </article>
        );
      })}
    </>
  );
}
