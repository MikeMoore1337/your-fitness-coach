import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { AdminFunnel } from '../../shared/api/types';
import { Button } from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import './ActivitySummary.css';

function metric(n?: number | null, unit = '') {
  return n == null ? 'Нет данных' : n.toLocaleString('ru-RU') + unit;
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
