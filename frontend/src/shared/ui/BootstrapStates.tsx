import { Icon } from './Icon';

export function LoadingState({ label = 'Загрузка…' }: { label?: string }) {
  return (
    <div aria-busy="true" className="empty-state ui-state" role="status">
      <Icon className="ui-state__icon ui-state__icon--loading" name="loading" size={24} />
      <p className="ui-state__text">{label}</p>
    </div>
  );
}

export function CloseIcon({ className = '' }: { className?: string }) {
  return <Icon className={`ui-icon ${className}`.trim()} name="close" size={16} />;
}
