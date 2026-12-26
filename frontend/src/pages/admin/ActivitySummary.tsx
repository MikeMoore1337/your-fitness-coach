import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ApiSchemas, AdminFunnel } from '../../shared/api/types';
import { Button } from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import './ActivitySummary.css';

function metric(n?: number | null, unit = '') {
  return n == null ? 'Нет данных' : n.toLocaleString('ru-RU') + unit;
}

export function AssistanceSummary() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const panel = useModalA11y<HTMLDivElement>(open, close, '#assistance-title');
  const activity = useQuery({
    queryKey: ['root-admin', 'assistance'],
    queryFn: ({ signal }) =>
      api<ApiSchemas['AdminAssistanceActivity']>('/api/v1/admin/assistance', { signal }),
    enabled: open,
    gcTime: 0,
    retry: false,
  });
  const data = activity.data;
  const counts = data?.counters ?? {};
  function local(event: string, includeExplanation = false) {
    return Object.entries(counts).reduce(
      (sum, [name, n]) =>
        sum +
        (name.startsWith('local.') &&
        name.endsWith('.' + event) &&
        (includeExplanation || !name.startsWith('local.explain.'))
          ? n
          : 0),
      0,
    );
  }
  const corrected = local('corrected');
  const accepted = local('confirmed') + corrected;
  const cancelled = local('cancelled');
  const decisions = accepted + cancelled;
  const previews = local('preview', true);
  const external = counts.success ?? 0;
  const share = (n: number, total: number) =>
    total ? metric(Math.round((n * 1000) / total) / 10, ' %') : 'Нет данных';
  return (
    <>
      <Button onClick={() => setOpen(true)}>Контекстная помощь</Button>
      {open &&
        createPortal(
          <div
            className="admin-activity-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              className="admin-activity-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="assistance-title"
              ref={panel}
            >
              <header>
                <span>Контекстная помощь</span>
                <h2 id="assistance-title" tabIndex={-1}>
                  За последние сутки
                </h2>
                <p>
                  {data?.provider
                    ? 'Разрешён провайдер ' + data.provider + ' · ' + data.model
                    : 'Разбор записей и подсказки работают без внешней модели. Провайдер не подключён.'}
                </p>
              </header>
              {activity.isError ? (
                <p role="alert">Не удалось загрузить показатели.</p>
              ) : activity.isFetching || !data ? (
                <p role="status">Загружаем показатели…</p>
              ) : (
                <>
                  <div>Учтено попыток по квоте · {metric(data.attempts)}</div>
                  <div>Завершено попыток · {metric(data.finalized)}</div>
                  <div>Среднее время · {metric(data.mean_ms, ' мс')}</div>
                  <div>95-й процентиль · {metric(data.p95_ms, ' мс')}</div>
                  <p>
                    Время считается от списания квоты до завершения попытки. Завершение не
                    подтверждает успех или сохранение.
                  </p>
                  <div>Успешные ответы · {metric(external)}</div>
                  <div>Ошибки провайдера · {metric(counts.error ?? 0)}</div>
                  <div>
                    Отказы по квоте · {metric((counts.quota ?? 0) + (counts.provider_limit ?? 0))}
                  </div>
                  <div>Учтено токенов · {metric(counts.tokens)}</div>
                  <div>
                    Оценка расходов ·{' '}
                    {data.provider || data.attempts ? 'Только бесплатный тариф' : '0 долларов'}
                  </div>
                  <p>
                    События за текущий и 23 предыдущих часа. Данные интерфейса могут быть неполными.
                  </p>
                  <div>
                    Локальные результаты · {metric(previews)} ·{' '}
                    {share(previews, previews + external)}
                  </div>
                  <div>Подтверждения · {share(accepted, decisions)}</div>
                  <div>Исправления среди подтверждений · {share(corrected, accepted)}</div>
                  <div>Отмены · {share(cancelled, decisions)}</div>
                  <p>
                    Доли подтверждений и отмен рассчитаны по явным решениям. Для программы
                    учитывается применение к черновику. Просмотр объяснения не требует решения.
                  </p>
                </>
              )}
              <Button variant="secondary" onClick={close}>
                Закрыть
              </Button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function ActivitySummary({ data }: { data: AdminFunnel }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const close = () => setOpen(false);
  const panel = useModalA11y<HTMLDivElement>(open, close, '#activity-title');
  const previews = data.program_import_metrics;
  const attempts = data.observed_import_metrics;
  const w = data.weekly_activity;
  const f = data.first_week_workouts;
  if (!w || !f) return null;
  const hasSample = w.monthly_active_users != null;
  return (
    <>
      <Button
        onClick={() => {
          setExpanded(false);
          setOpen(true);
        }}
      >
        Активность клиентов
      </Button>
      {open &&
        createPortal(
          <div
            className="admin-activity-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              className="admin-activity-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="activity-title"
              ref={panel}
            >
              <header>
                <span>Администратор</span>
                <h2 id="activity-title" tabIndex={-1}>
                  Активность клиентов
                </h2>
                <p>За полные дни по местному времени</p>
              </header>
              <div>За неделю · {metric(hasSample ? w.meaningful_active_users : null)}</div>
              <div>За 30 дней · {metric(w.monthly_active_users)}</div>
              <div>Доля активных за неделю · {metric(w.wau_mau_percent, ' %')}</div>
              <div>Регистрация · Нет данных</div>
              <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Скрыть формулы' : 'Посмотреть формулы'}
              </Button>
              {expanded && (
                <>
                  <p>
                    Доля активных — число уникальных пользователей с действием за 7 дней, делённое
                    на число за 30 дней. Один человек может попасть в несколько разделов.
                  </p>
                  <p>
                    Тренировки · {metric(w.training_action_users)}. Прогресс ·{' '}
                    {metric(w.progress_action_users)}. Питание ·{' '}
                    {metric(hasSample ? w.nutrition_logging_users : null)}.
                  </p>
                  <p>
                    Активные клиенты тренеров · {metric(w.active_coached_clients)} из{' '}
                    {metric(w.coached_clients)}.
                  </p>
                  <p>
                    Завершили тренировку за 72 часа ·{' '}
                    {hasSample ? (
                      <>
                        {metric(w.workouts_completed_within_72h)} из{' '}
                        {metric(w.workout_starts_evaluable)} стартов (
                        {metric(w.workout_completion_rate_percent, ' %')}).
                      </>
                    ) : (
                      'Нет данных'
                    )}
                  </p>
                  <p>
                    Первая неделя · {metric(f.eligible_accounts)} аккаунтов. Хотя бы одна тренировка
                    · {metric(f.completed_one_or_more)}. Две и более ·{' '}
                    {metric(f.completed_two_or_more)}. Доля среди завершивших первую ·{' '}
                    {metric(f.second_among_first_percent, ' %')}.
                  </p>
                  <p>
                    Импорт программ ·{' '}
                    {previews?.mature_previews ? (
                      <>
                        Подтверждено {metric(previews.confirmed_previews)} из{' '}
                        {metric(previews.mature_previews)} (
                        {metric(previews.confirmation_rate_percent, ' %')}).
                      </>
                    ) : (
                      'Нет данных.'
                    )}{' '}
                    Учитываются корректные файлы после окончания срока предпросмотра. Отклонённые
                    загрузки не входят в расчёт.
                  </p>
                  <p>
                    Импорт за 24 часа ·{' '}
                    {attempts?.mature_attempts ? (
                      <>
                        Завершено {metric(attempts.completed_attempts)} из{' '}
                        {metric(attempts.mature_attempts)} (
                        {metric(attempts.observed_completion_percent, ' %')}).
                      </>
                    ) : (
                      'Нет данных.'
                    )}{' '}
                    Видны только попытки с идентификатором, для которых прошли полные сутки. Охват
                    неполный.
                    {attempts?.sample_status === 'NOT_ENOUGH_DATA' &&
                      ' Для выводов пока мало наблюдений.'}
                  </p>
                  <p>
                    Зарегистрировались за {metric(data.period_days)} дн. ·{' '}
                    {metric(data.cohort_size)}. В выборке только клиенты без служебных и тестовых
                    аккаунтов. Конверсия из посещений в регистрации пока недоступна.
                  </p>
                  <Button variant="secondary" onClick={close}>
                    Закрыть
                  </Button>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
