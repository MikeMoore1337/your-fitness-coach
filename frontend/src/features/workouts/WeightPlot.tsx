import { useLayoutEffect, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react';
import { addCalendarDays, formatCalendarDate } from '../../shared/dateTime';
import { formatNumber } from './progressFormat';
import { inclusiveDays } from './progressPeriods';
import type { ApiSchemas } from '../../shared/api/types';
import s from './WeightTimeline.module.css';

type Point = ApiSchemas['BodyMetricPoint'];
type Range = ApiSchemas['ComparisonRange'];
const months = 'янв фев мар апр май июн июл авг сен окт ноя дек'.split(' ');
const shortDate = (day: string) => Number(day.slice(8)) + ' ' + months[Number(day.slice(5, 7)) - 1];
export const fullDate = (day: string) =>
  formatCalendarDate(day, { day: 'numeric', month: 'long', year: 'numeric' }).replace(
    /\s*г\.$/,
    '',
  );
export const weightLabel = (value: number) => formatNumber(value, 6) + ' кг';
export function periodLabel({ start, end }: Range) {
  if (start === end) return fullDate(start);
  const year = start.slice(0, 4) === end.slice(0, 4) ? '' : ' ' + start.slice(0, 4);
  return shortDate(start) + year + ' — ' + shortDate(end) + ' ' + end.slice(0, 4);
}

function weightScale(points: Point[]) {
  if (!points.length) return [];
  const values = points.map((p) => p.value);
  const min = Math.min(...values),
    max = Math.max(...values);
  const step =
    [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200].find((v) => v * 3 >= max - min + 0.2) ??
    Math.ceil((max - min) / 3);
  const bottom = Math.max(0, Math.round(((min + max) / 2 - 2 * step) / step) * step);
  return Array.from({ length: 5 }, (_, i) => Math.round((bottom + step * i) * 100) / 100);
}

function ticks({ start, end, days }: Range, span: number) {
  if (days === 1) return [start];
  const dates = [start];
  let last = 0;
  // Keep the boundary labels even when a month starts next to either one.
  for (let i = 1; i < days - 1; i++) {
    const offset = (i * span) / (days - 1);
    if (offset - last < 72 || span - offset < 70) continue;
    const day = addCalendarDays(start, i);
    if (day.endsWith('-01')) {
      dates.push(day);
      last = offset;
    }
  }
  if (days > 12 && dates.length === 1 && span > 160)
    dates.push(addCalendarDays(start, Math.floor(days / 2)));
  return [...dates, end];
}

export function WeightPlot({
  range,
  points,
  selected,
  select,
}: {
  range: Range;
  points: Point[];
  selected: string;
  select: (date: string) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, resize] = useState({ width: 331, height: 193 });
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (svg.clientWidth && svg.clientHeight)
        resize({ width: svg.clientWidth, height: svg.clientHeight });
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  const { start, end, days } = range;
  const crossYear = start.slice(0, 4) !== end.slice(0, 4);
  const scale = weightScale(points);
  const left = scale.length
    ? Math.max(52, ...scale.map((v) => formatNumber(v, 2).length * 9 + 10))
    : 10;
  const right = width - 12,
    top = 17,
    bottom = height - (crossYear ? 53 : 38);
  const span = right - left;
  const x = (day: string) =>
    days === 1 ? (left + right) / 2 : left + ((inclusiveDays(start, day) - 1) * span) / (days - 1);
  const low = scale[0] ?? 0,
    high = scale.at(-1) ?? 1;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const dots = points.map((p) => ({ ...p, x: x(p.measured_on), y: y(p.value) }));
  const picked = dots.find((p) => p.measured_on === selected);
  const last = dots.at(-1);
  const longGap =
    last && inclusiveDays(last.measured_on, end) - 1 > days / 2 && right - last.x > 125;
  const label = 'Вес по дням за период Б, ' + periodLabel(range);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let day: string;
    switch (event.key) {
      case 'Home':
        day = start;
        break;
      case 'End':
        day = end;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        day = addCalendarDays(selected, -1);
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        day = addCalendarDays(selected, 1);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (day >= start && day <= end) select(day);
  }
  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (!dots.length || !ref.current || span <= 0) return;
    const box = ref.current.getBoundingClientRect();
    const px = ((event.clientX - box.left) * width) / box.width,
      py = ((event.clientY - box.top) * height) / box.height;
    const distance = (p: (typeof dots)[number]) => Math.hypot(p.x - px, p.y - py);
    const nearest = dots.reduce((a, b) => (distance(a) < distance(b) ? a : b));
    const index = Math.round(((px - left) * (days - 1)) / span);
    const limit = Math.min(14, (span / Math.max(1, days - 1)) * 0.5 + 5);
    select(
      distance(nearest) <= limit
        ? nearest.measured_on
        : addCalendarDays(start, Math.max(0, Math.min(days - 1, index))),
    );
  }
  const controls = points.length
    ? {
        role: 'slider',
        tabIndex: 0,
        'aria-label': label,
        'aria-valuemin': 1,
        'aria-valuemax': days,
        'aria-valuenow': inclusiveDays(start, selected),
        'aria-valuetext':
          fullDate(selected) + ', ' + (picked ? weightLabel(picked.value) : 'нет замера'),
        onKeyDown,
        onClick,
      }
    : { role: 'img', 'aria-label': label + '. За период Б нет замеров веса.' };
  return (
    <div className={s.chart} {...controls}>
      <svg ref={ref} aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
        {scale.map((v) => (
          <g key={v}>
            <line x1={left} x2={right} y1={y(v)} y2={y(v)} />
            <text textAnchor="end" x={left - 10} y={y(v) + 4}>
              {formatNumber(v, 2)}
            </text>
          </g>
        ))}
        {!points.length && (
          <>
            <line x1={left} x2={right} y1={bottom} y2={bottom} />
            <text textAnchor="middle" x={width / 2} y={(bottom + top) / 2}>
              За период Б нет замеров веса.
            </text>
          </>
        )}
        {ticks(range, span).map((day) => {
          const atStart = days > 1 && day === start,
            atEnd = days > 1 && day === end;
          const position = atStart ? Math.max(2, left - 12) : atEnd ? width - 1 : x(day);
          return (
            <g key={day} textAnchor={atStart ? 'start' : atEnd ? 'end' : 'middle'}>
              <line x1={x(day)} x2={x(day)} y1={bottom} y2={bottom + 6} />
              <text className={s.tick} x={position} y={bottom + 28}>
                {shortDate(day)}
              </text>
              {crossYear && (atStart || atEnd || day.endsWith('-01-01')) && (
                <text x={position} y={height - 9}>
                  {day.slice(0, 4)}
                </text>
              )}
            </g>
          );
        })}
        {selected && points.length > 0 && (
          <line className={s.guide} x1={x(selected)} x2={x(selected)} y1={top} y2={bottom} />
        )}
        {dots.map((p, i) => {
          const previous = dots[i - 1];
          return (
            <g key={p.measured_on}>
              {previous && inclusiveDays(previous.measured_on, p.measured_on) === 2 && (
                <line className={s.segment} x1={previous.x} y1={previous.y} x2={p.x} y2={p.y} />
              )}
              <circle
                data-date={p.measured_on}
                cx={p.x}
                cy={p.y}
                r={dots.length > 30 ? 1.9 : 5.7}
                className={dots.length > 30 ? s.dense : s.dot}
              />
            </g>
          );
        })}
        {picked && (
          <>
            <circle cx={picked.x} cy={picked.y} r={9} className={s.ring} />
            <circle cx={picked.x} cy={picked.y} r={5} className={s.dense} />
          </>
        )}
        {longGap && (
          <g textAnchor="middle">
            <text x={(last.x + right) / 2} y={(top + bottom) / 2 - 4}>
              С {shortDate(addCalendarDays(last.measured_on, 1))}
            </text>
            <text x={(last.x + right) / 2} y={(top + bottom) / 2 + 15}>
              нет замеров
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
