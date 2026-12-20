import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ApiSchemas } from '../../shared/api/types';
import { Badge, ErrorState, Field, LoadingState, Select } from '../../shared/ui/common';
import { formatProgramDate, type TrainingBlock } from './programHistory';
import './TrainingBlockComparison.css';

type Comparison = ApiSchemas['TrainingBlockComparisonResponse'];

const reasons: Record<string, string> = {
  non_sequential_blocks: 'Этапы перекрываются или расположены в обратном порядке.',
  different_duration: 'У этапов разная длительность.',
  block_not_completed: 'Не оба этапа завершены.',
  different_block_context: 'У этапов различается назначение, приоритеты мышц или режим разгрузки.',
  unverified_workout_context: 'Принадлежность некоторых тренировок к этапу не подтверждена.',
  insufficient_working_sets:
    'В одном из блоков недостаточно сопоставимых тренировок с рабочими подходами.',
  different_exercises: 'В этапах выполнялись разные упражнения.',
};

const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

function delta(value: number | null, unit: string): string {
  if (value == null) return '—';
  if (value === 0) return 'Без изменений';
  return `${value > 0 ? '+' : '−'}${numberFormat.format(Math.abs(value))}${unit}`;
}

function ComparisonResult({ comparison }: { comparison: Comparison }) {
  const { baseline, comparison: next } = comparison;
  const rows = [
    {
      label: 'Завершённые тренировки',
      baseline: baseline.completed_workout_count,
      next: next.completed_workout_count,
      change: comparison.comparable
        ? next.completed_workout_count - baseline.completed_workout_count
        : null,
      unit: '',
    },
    {
      label: 'Рабочие подходы',
      baseline: baseline.working_set_count,
      next: next.working_set_count,
      change: comparison.working_set_count_change,
      unit: '',
    },
    {
      label: 'Внешний объём, кг',
      baseline: baseline.external_load_volume_kg,
      next: next.external_load_volume_kg,
      change: comparison.external_load_volume_kg_change,
      unit: ' кг',
    },
  ];
  return (
    <div className="training-block-comparison__result" aria-live="polite">
      {comparison.comparable ? (
        <Badge tone="success">Сопоставимые блоки</Badge>
      ) : (
        <div className="training-block-comparison__notice">
          <strong>Блоки несопоставимы</strong>
          <p>
            {comparison.reason_keys
              .map((key) => reasons[key] ?? 'Условия сопоставимости не подтверждены.')
              .join(' ')}{' '}
            Можно посмотреть показатели каждого блока. Изменения не рассчитаны.
          </p>
        </div>
      )}
      <table className="training-block-comparison__table" aria-label="Сравнение показателей блоков">
        <thead>
          <tr>
            <th scope="col">Показатель</th>
            <th scope="col">Исходный</th>
            <th scope="col">Следующий</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>
                <strong>{row.baseline == null ? '—' : numberFormat.format(row.baseline)}</strong>
              </td>
              <td>
                <strong>{row.next == null ? '—' : numberFormat.format(row.next)}</strong>
                <small
                  className={row.change != null && row.change > 0 ? 'is-increased' : undefined}
                >
                  {delta(row.change, row.unit)}
                </small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparison.comparable && !comparison.volume_comparable && (
        <div className="training-block-comparison__notice">
          <strong>Объём записан не полностью</strong>
          <p>
            Нагрузка и повторения записаны для {baseline.volume_recorded_set_count} из{' '}
            {baseline.working_set_count} подходов исходного блока и {next.volume_recorded_set_count}{' '}
            из {next.working_set_count} следующего блока. Изменение объёма не рассчитано.
          </p>
        </div>
      )}
      {baseline.unverified_workout_count + next.unverified_workout_count > 0 && (
        <p className="training-block-comparison__description">
          Тренировок без подтверждённой принадлежности к блоку: исходный —{' '}
          {baseline.unverified_workout_count}, следующий — {next.unverified_workout_count}.
        </p>
      )}
      <p className="training-block-comparison__description">
        Учитываются подтверждённые завершённые рабочие подходы. Внешний объём — вес × повторы.
        Показатели описывают выполненную нагрузку.
      </p>
    </div>
  );
}

export function TrainingBlockComparison({
  programId,
  blocks,
}: {
  programId: number;
  blocks: TrainingBlock[];
}) {
  const id = useId();
  const [baselineId, setBaselineId] = useState<number>();
  const [comparisonId, setComparisonId] = useState<number>();
  const completed = blocks
    .filter((block) => block.status === 'completed')
    .sort((left, right) => left.start_date.localeCompare(right.start_date) || left.id - right.id);
  const baselineOptions = completed.slice(0, -1);
  const baseline =
    baselineOptions.find((block) => block.id === baselineId) ?? baselineOptions.at(-1);
  const baselineIndex = completed.findIndex((block) => block.id === baseline?.id);
  const comparisonOptions = baseline ? completed.slice(baselineIndex + 1) : [];
  const next = comparisonOptions.find((block) => block.id === comparisonId) ?? comparisonOptions[0];
  const query = useQuery({
    queryKey: ['assigned-program', programId, 'block-comparison', baseline?.id, next?.id],
    queryFn: () =>
      api<Comparison>(
        `/api/v1/programs/assigned/${programId}/blocks/comparison?baseline_block_id=${baseline!.id}&comparison_block_id=${next!.id}`,
      ),
    enabled: Boolean(baseline && next),
    staleTime: 0,
  });
  return (
    <section className="training-block-comparison" aria-labelledby={`${id}-heading`}>
      <header>
        <h5 id={`${id}-heading`}>Сравнить блоки</h5>
        <p className="training-block-comparison__description">
          Сопоставление завершённых блоков одной программы.
        </p>
      </header>
      {!baseline || !next ? (
        <div className="training-block-comparison__notice">
          <strong>Пока нечего сравнивать</strong>
          <p>
            Нужны два завершённых сопоставимых блока и как минимум две тренировки с рабочими
            подходами в каждом.
          </p>
        </div>
      ) : (
        <>
          <div className="training-block-comparison__fields">
            <Field label="Исходный блок" labelFor={`${id}-baseline`}>
              <Select
                id={`${id}-baseline`}
                value={baseline.id}
                onChange={(event) => {
                  setBaselineId(Number(event.target.value));
                  setComparisonId(undefined);
                }}
                aria-describedby={`${id}-baseline-period`}
              >
                {baselineOptions.map((block) => (
                  <option key={block.id} value={block.id}>
                    {block.title}
                  </option>
                ))}
              </Select>
              <span className="ui-field__hint" id={`${id}-baseline-period`}>
                {formatProgramDate(baseline.start_date)} — {formatProgramDate(baseline.end_date)} ·{' '}
                {baseline.duration_days} дн.
              </span>
            </Field>
            <Field label="Следующий блок" labelFor={`${id}-comparison`}>
              <Select
                id={`${id}-comparison`}
                value={next.id}
                onChange={(event) => setComparisonId(Number(event.target.value))}
                aria-describedby={`${id}-comparison-period`}
              >
                {comparisonOptions.map((block) => (
                  <option key={block.id} value={block.id}>
                    {block.title}
                  </option>
                ))}
              </Select>
              <span className="ui-field__hint" id={`${id}-comparison-period`}>
                {formatProgramDate(next.start_date)} — {formatProgramDate(next.end_date)} ·{' '}
                {next.duration_days} дн.
              </span>
            </Field>
          </div>
          {query.isFetching ? (
            <LoadingState label="Собираем историю выбранных блоков…" />
          ) : query.error ? (
            <ErrorState
              message="Не удалось загрузить сравнение."
              retry={() => void query.refetch()}
            />
          ) : query.data ? (
            <ComparisonResult comparison={query.data} />
          ) : null}
        </>
      )}
    </section>
  );
}
