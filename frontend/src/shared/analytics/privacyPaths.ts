export function redactPublicCapabilityPath(path: string): string {
  if (path.startsWith('/join/')) return '/join';
  if (path.startsWith('/share/')) return '/share';
  return path;
}
