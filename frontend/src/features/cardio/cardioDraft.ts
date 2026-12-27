import { parseDecimalDraft } from '../../shared/numeric/decimalDraft';
import type { CardioSession, CardioSessionCreate } from '../../shared/api/types';
import { dateTimeInputValue } from '../../shared/dateTime';

type CardioActivityType = CardioSession['activity_type'];
type CardioStatus = CardioSession['status'];

export const activityLabels: Record<CardioActivityType, string> = {
  walking: 'Ходьба',
  running: 'Бег',
  elliptical: 'Эллиптический тренажёр',
  stationary_bike: 'Велотренажёр / велоэргометр',
  cycling: 'Велосипед',
  rowing: 'Гребной тренажёр',
  stepper: 'Степпер / лестница',
  swimming: 'Плавание',
  other: 'Другая активность',
};

let fallbackRequestCounter = 0;

export function requestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackRequestCounter += 1;
  const suffix = `${Date.now().toString(16)}${fallbackRequestCounter.toString(16)}`
    .padStart(12, '0')
    .slice(-12);
  return `00000000-0000-4000-8000-${suffix}`;
}

export interface CardioDraft {
  activityType: CardioActivityType;
  duration: string;
  distance: string;
  averageHeartRate: string;
  heartRateZone: string;
  note: string;
  scheduledAt: string;
  status: CardioStatus;
  clientRequestId: string;
}

export function emptyDraft(timeZone: string, initialDate?: string): CardioDraft {
  const currentDateTime = dateTimeInputValue(new Date(), timeZone);
  return {
    activityType: 'walking',
    duration: '',
    distance: '',
    averageHeartRate: '',
    heartRateZone: '',
    note: '',
    scheduledAt: initialDate ? `${initialDate}${currentDateTime.slice(10)}` : currentDateTime,
    status: 'completed',
    clientRequestId: requestId(),
  };
}

export function optionalNumber(value: string): number | null {
  return value.trim() === '' ? null : (parseDecimalDraft(value) ?? Number.NaN);
}

export function payloadFromDraft(draft: CardioDraft): CardioSessionCreate {
  return {
    client_request_id: draft.clientRequestId,
    activity_type: draft.activityType,
    duration_minutes: Number(draft.duration),
    distance_km: optionalNumber(draft.distance),
    average_heart_rate_bpm: optionalNumber(draft.averageHeartRate),
    heart_rate_zone: optionalNumber(draft.heartRateZone),
    note: draft.note.trim() || null,
    scheduled_at: draft.scheduledAt,
    status: draft.status,
  };
}
