export function sameOrigin(origin: string | null, host: string | null, protocol: string): boolean {
  if (!origin || !host || !['http:', 'https:'].includes(protocol)) return false;
  try { return origin === new URL(`${protocol}//${host}`).origin; } catch { return false; }
}
