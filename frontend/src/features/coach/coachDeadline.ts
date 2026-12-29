import { addCalendarDays, dateInputValue, formatCalendarDate } from '../../shared/dateTime';

export function appointmentLabel(value: string, zone: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function deadlineLabel(value: string | null | undefined, zone: string, now: Date) {
  if (!value) return 'Без срока';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Срок недоступен';
  const localDay = dateInputValue(date, zone);
  const today = dateInputValue(now, zone);
  const time = new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  const dateLabel = formatCalendarDate(localDay, {
    day: 'numeric',
    month: 'short',
    year: localDay.slice(0, 4) !== today.slice(0, 4) ? 'numeric' : undefined,
  });
  const day =
    localDay === today ? 'Сегодня' : localDay === addCalendarDays(today, 1) ? 'Завтра' : dateLabel;
  return (date < now ? 'Просрочено · ' : '') + day + ', ' + time;
}
