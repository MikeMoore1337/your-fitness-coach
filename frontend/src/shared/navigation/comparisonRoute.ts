import { hasNoDuplicateParams } from './routeParams';

const boundaries = ['previous_from', 'previous_to', 'current_from', 'current_to'] as const;
const pages = [
  'overview',
  'week',
  'summary',
  'periods',
  'weight',
  'training',
  'nutrition',
  'events',
  'insights',
] as const;

export function calendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0002-01-01') return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

// Only calendar coordinates and UI state can cross the report boundary.
export function comparisonContext(search: string) {
  const params = new URLSearchParams(search);
  const target = new URLSearchParams();
  if (
    !hasNoDuplicateParams(params, [...boundaries, 'compare', 'point', 'position', 'event_source'])
  )
    return target;
  const page = pages.find((name) => name === params.get('compare'));
  if (!page) return target;
  target.set('compare', page);
  if (boundaries.some((key) => params.has(key))) {
    for (const key of boundaries) {
      const day = params.get(key) ?? '';
      if (!calendarDay(day)) return new URLSearchParams();
      target.set(key, day);
    }
    if (
      target.get('previous_from')! > target.get('previous_to')! ||
      target.get('current_from')! > target.get('current_to')!
    )
      return new URLSearchParams();
    const point = params.get('point');
    if (
      point &&
      calendarDay(point) &&
      point >= target.get('current_from')! &&
      point <= target.get('current_to')!
    )
      target.set('point', point);
  }
  const source = params.get('event_source');
  if (source && ['nutrition', 'program', 'goal', 'adaptation'].includes(source))
    target.set('event_source', source);
  const position = params.get('position');
  if (position && /^\d{1,6}$/.test(position)) target.set('position', position);
  return target;
}

export function personalLocation(search: string) {
  const params = comparisonContext(search);
  const page = pages.findIndex((name) => name === params.get('compare'));
  const query = new URLSearchParams();
  for (const key of boundaries) if (params.has(key)) query.set(key, params.get(key)!);
  return {
    page: Math.max(page, 0),
    query: query.size ? '?' + query.toString() : '',
    position: Number(params.get('position')),
    point: params.get('point'),
  };
}

export function comparisonPath(
  page: number,
  query: string,
  point?: string | null,
  position?: number,
  eventSource?: string,
) {
  const params = new URLSearchParams(query);
  params.set('compare', pages[page] ?? 'overview');
  if (eventSource) params.set('event_source', eventSource);
  if (point) params.set('point', point);
  if (position) params.set('position', String(Math.round(position)));
  return '/app?section=progress&' + comparisonContext(params.toString()).toString();
}
