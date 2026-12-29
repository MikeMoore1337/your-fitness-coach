// These existing poster sets depict a different position or implement.
// Keep verified text available until the corresponding asset is corrected.
const mismatchedPosters = new Set([
  'squat',
  'leg-curl',
  'goblet-squat',
  'donkey-calf-raise',
  'assisted-dips',
  'plank',
  'jackknife-sit-up',
]);
export function hasMismatchedPoster(url?: string | null) {
  const slug = url?.match(/\/exercise-guides\/exercises-media\/([^/]+)\/poster-/)?.[1];
  return Boolean(slug && mismatchedPosters.has(slug));
}
