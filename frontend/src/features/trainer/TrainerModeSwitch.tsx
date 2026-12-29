import { AppLink, safeTrainerReturnPath } from '../../shared/navigation/router';
import { AppNavigationIcon } from '../../app/AppNavigationIcon';
import './trainer-capability.css';

export function TrainerModeSwitch({
  clientName,
  mode,
  returnTo,
  personalDestination,
  trainerDestination,
  sticky = false,
}: {
  clientName?: string;
  mode: 'personal' | 'clients';
  returnTo?: string;
  personalDestination?: string;
  trainerDestination?: string;
  sticky?: boolean;
}) {
  const safeReturnTo = safeTrainerReturnPath(returnTo) ?? '/coach';
  const personalPath = `/app?section=today&trainer_return=${encodeURIComponent(safeReturnTo)}`;
  return (
    <div className={`trainer-mode-context${sticky ? ' trainer-mode-context--sticky' : ''}`}>
      <div className="trainer-mode-context__copy">
        <span>Режим</span>
        <strong>
          {mode === 'clients' ? (
            <>
              <AppNavigationIcon name="coach" />
              Кабинет тренера
            </>
          ) : (
            'Для себя'
          )}
        </strong>
        {clientName && <small title={clientName}>Клиент: {clientName}</small>}
      </div>
      <nav className="trainer-mode-switch" aria-label="Режим работы">
        <AppLink
          className={mode === 'personal' ? 'is-active' : ''}
          aria-current={mode === 'personal' ? 'page' : undefined}
          data-yfc-choice="capsule"
          to={personalDestination ?? (mode === 'personal' ? '/app?section=today' : personalPath)}
        >
          Для себя
        </AppLink>
        <AppLink
          className={mode === 'clients' ? 'is-active' : ''}
          aria-current={mode === 'clients' ? 'page' : undefined}
          data-yfc-choice="capsule"
          to={mode === 'personal' ? (trainerDestination ?? safeReturnTo) : '/coach'}
        >
          {mode === 'personal' ? 'В кабинет тренера' : 'Клиенты'}
        </AppLink>
      </nav>
    </div>
  );
}
