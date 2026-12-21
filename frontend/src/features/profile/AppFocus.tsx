import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../../app/AuthProvider';
import { api } from '../../shared/api/client';
import type { User } from '../../shared/api/types';
import { useNavigation } from '../../shared/navigation/router';
import { Button } from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import './AppFocus.css';

type Focus = Exclude<User['app_focus'], 'pending' | null | undefined>;
const choices = [
  ['training', 'Тренировки'],
  ['nutrition', 'Питание'],
  ['both', 'Тренировки и питание'],
  ['guided', 'Работа с тренером'],
  ['coaching', 'Ведение клиентов'],
] as const;

export function AppFocus({ user, settings }: { user: User; settings: boolean }) {
  const { navigate } = useNavigation();
  const { reloadUser } = useAuth();
  const [open, setOpen] = useState(!settings && user.app_focus === 'pending');
  const current = choices.find(([id]) => id === user.app_focus);
  const [selected, setSelected] = useState<Focus>(current?.[0] ?? 'both');
  const save = useMutation({
    mutationFn: (focus: Focus) =>
      api<User>('/api/v1/me/app-focus', { method: 'PATCH', body: { app_focus: focus } }),
    onSuccess: async (_, focus) => {
      const currentUser = await reloadUser();
      if (
        currentUser?.id === user.id &&
        currentUser.is_coach &&
        focus === 'coaching' &&
        !settings
      ) {
        navigate('/coach');
      }
      setOpen(false);
    },
  });
  const close = () => {
    if (!save.isPending) setOpen(false);
  };
  const panel = useModalA11y<HTMLDivElement>(open, close, '#app-focus-title');
  return (
    <>
      {settings && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            save.reset();
            setSelected(current?.[0] ?? 'both');
            setOpen(true);
          }}
        >
          Приоритеты приложения{current ? ' · ' + current[1] : ''}
        </Button>
      )}
      {open &&
        createPortal(
          <div
            className="app-focus-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              className="app-focus-panel"
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby="app-focus-title"
              aria-describedby="app-focus-hint"
              tabIndex={-1}
            >
              <header>
                <span>Настройки</span>
                <h2 tabIndex={-1} id="app-focus-title">
                  Что для вас важнее?
                </h2>
                <p id="app-focus-hint">
                  Выбор можно изменить в профиле. Доступ к разделам сохранится.
                </p>
              </header>
              {choices.map(([id, label]) => (
                <Button
                  type="button"
                  fullWidth
                  key={id}
                  variant="secondary"
                  data-yfc-choice="compact"
                  aria-pressed={selected === id}
                  disabled={save.isPending}
                  onClick={() => setSelected(id)}
                >
                  {label}
                </Button>
              ))}
              {save.isError && (
                <p role="alert">Выбор не сохранён. Проверьте соединение и попробуйте ещё раз.</p>
              )}
              <Button
                type="button"
                fullWidth
                disabled={save.isPending}
                onClick={() => save.mutate(selected)}
              >
                {save.isPending ? 'Сохраняем…' : 'Сохранить выбор'}
              </Button>
              <Button
                type="button"
                fullWidth
                variant="secondary"
                disabled={save.isPending}
                onClick={() => (settings ? close() : save.mutate('skipped'))}
              >
                {settings ? 'Отмена' : 'Пропустить'}
              </Button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
