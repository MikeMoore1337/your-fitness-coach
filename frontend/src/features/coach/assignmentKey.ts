export function createIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `rollout-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
