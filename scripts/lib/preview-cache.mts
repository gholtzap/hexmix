// Captured preview files only change when Hexmix deploys, and Vercel clears its CDN cache on every deploy.
// The CDN keeps successful responses until then. Browsers recheck pages on each visit and keep other files for an hour.
export function previewCacheControl(method: string | undefined, status: number, type: string) {
  if (method !== 'GET' && method !== 'HEAD') return 'no-store';
  if (status === 206) return 'public, max-age=3600';
  if (status !== 200) return 'no-store';
  if (type.startsWith('text/html')) return 'public, max-age=0, s-maxage=31536000';
  return 'public, max-age=3600, s-maxage=31536000, stale-while-revalidate=86400';
}
