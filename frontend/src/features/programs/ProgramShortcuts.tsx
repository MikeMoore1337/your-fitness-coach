import { AppLink } from '../../shared/navigation/router';
import { Icon } from '../../shared/ui/Icon';
import './programDiscovery.css';

export function ExerciseShortcut() {
  return (
    <AppLink className="discovery-link" to="/app?section=catalog">
      <Icon name="nav-exercise-catalog" size={20} />
      <span>
        Упражнения<small>Техника, мой прогресс и замены</small>
      </span>
      <Icon name="chevron-right" size={16} />
    </AppLink>
  );
}
export function ProgramShortcuts({ onCreate }: { onCreate?: () => void }) {
  return (
    <section className="discovery-links">
      <h3>Другие способы</h3>
      {(
        [
          ['create', 'edit', 'Создать вручную', 'Выбрать упражнения и собрать свой план'],
          ['templates', 'exercise', 'Все программы', 'Открыть библиотеку и свои шаблоны'],
          [
            'generator',
            'settings',
            'Составить по параметрам',
            'С учётом времени, места и инвентаря',
          ],
          ['import', 'download', 'Импортировать программу', ''],
        ] as const
      ).map(([start, icon, title, hint]) => (
        <AppLink
          key={start}
          onClick={start === 'create' ? onCreate : undefined}
          className="discovery-link"
          to={`/app?section=programs&start=${start}`}
        >
          <Icon name={icon} size={20} />
          <span>
            {title}
            {hint && <small>{hint}</small>}
          </span>
          <Icon name="chevron-right" size={16} />
        </AppLink>
      ))}
    </section>
  );
}
