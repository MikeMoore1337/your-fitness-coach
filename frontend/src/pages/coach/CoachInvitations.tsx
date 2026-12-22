import '../../styles/react.css';
import '../../styles/design-v2.css';
import '../../features/coach/coach-os.css';
import type { InviteLink } from '../../shared/api/types';
import { Button, Card } from '../../shared/ui/common';
export function CoachZeroState({
  inviteCreating,
  inviteDisabled,
  pendingCount,
  onInvite,
}: {
  inviteCreating: boolean;
  inviteDisabled?: boolean;
  pendingCount: number;
  onInvite: () => void;
}) {
  return (
    <section className="coach-zero-state" aria-labelledby="coach-zero-title">
      <div className="coach-zero-state__copy">
        <span className="eyebrow">Первый рабочий цикл</span>
        <h2 id="coach-zero-title">Добавьте первого клиента</h2>
        <p>
          После подключения здесь появятся программа, ближайшие тренировки, прогресс и разрешённые
          данные питания.
        </p>
        <button disabled={inviteCreating || inviteDisabled} onClick={onInvite} type="button">
          {inviteDisabled
            ? 'Приглашения недоступны в демо'
            : inviteCreating
              ? 'Создаём приглашение…'
              : 'Пригласить первого клиента'}
        </button>
      </div>
      <ol className="coach-onboarding-steps">
        <li className={pendingCount ? 'is-complete' : ''}>
          <span>01</span>
          <div>
            <strong>Отправьте приглашение</strong>
            <small>
              {pendingCount
                ? 'Приглашение ожидает подтверждения'
                : 'Ссылка работает в браузере и Telegram'}
            </small>
          </div>
        </li>
        <li>
          <span>02</span>
          <div>
            <strong>Клиент подтвердит связь</strong>
            <small>Доступ появится только после его согласия</small>
          </div>
        </li>
        <li>
          <span>03</span>
          <div>
            <strong>Назначьте программу</strong>
            <small>Используйте общий конструктор программ YFC</small>
          </div>
        </li>
        <li>
          <span>04</span>
          <div>
            <strong>Следите за фактами</strong>
            <small>Тренировки, результаты, замеры и соблюдение плана</small>
          </div>
        </li>
      </ol>
    </section>
  );
}

export function CoachInviteCard({
  inviteLink,
  inviteCreating,
  inviteDisabled,
  alwaysVisible = false,
  onCreate,
  onCopy,
}: {
  inviteLink: InviteLink | null;
  inviteCreating: boolean;
  inviteDisabled: boolean;
  alwaysVisible?: boolean;
  onCreate: () => void;
  onCopy: (value: string) => Promise<void>;
}) {
  return (
    <Card
      className={`coach-invite-panel${inviteLink || alwaysVisible ? ' is-visible' : ''}`}
      collapsible={false}
      title="Пригласить клиента"
      description="Клиент сначала увидит ваше имя и сам подтвердит подключение."
      actions={
        <Button
          className="coach-invite-panel__create"
          disabled={inviteCreating || inviteDisabled}
          onClick={onCreate}
          type="button"
        >
          {inviteCreating ? 'Создаём…' : 'Создать приглашение'}
        </Button>
      }
    >
      {inviteLink ? (
        <div className="auth-notice stack top-gap">
          {inviteLink.web_url && (
            <label className="field">
              <span>Ссылка для браузера и Telegram</span>
              <input
                readOnly
                value={inviteLink.web_url}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
          )}
          {inviteLink.telegram_url && (
            <label className="field">
              <span>Открыть внутри Telegram</span>
              <input
                readOnly
                value={inviteLink.telegram_url}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
          )}
          {inviteLink.code && (
            <label className="field">
              <span>Код приглашения</span>
              <input
                readOnly
                value={inviteLink.code}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
          )}
          <p className="muted">
            Действует до {new Date(inviteLink.expires_at).toLocaleString('ru-RU')}.
          </p>
          <div className="toolbar wrap">
            <button
              type="button"
              onClick={() =>
                void onCopy(
                  inviteLink.web_url || inviteLink.url || inviteLink.code || inviteLink.start_param,
                )
              }
            >
              Копировать
            </button>
            {inviteLink.web_url && typeof navigator.share === 'function' && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  void navigator
                    .share({
                      title: 'Приглашение тренера',
                      text: 'Откройте Your Fitness Coach и подтвердите подключение к тренеру.',
                      url: inviteLink.web_url!,
                    })
                    .catch(() => undefined)
                }
              >
                Поделиться
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="muted">
          Новая персональная ссылка появится здесь. До подтверждения клиента доступ к данным не
          открывается.
        </p>
      )}
    </Card>
  );
}
