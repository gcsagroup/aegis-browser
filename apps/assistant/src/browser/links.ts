/** User-clicked navigation only. This does not fetch, read or authorize a page. */
export function normalizeBrowserLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096
    || !/^https?:\/\//i.test(value) || value !== value.trim() || /[\u0000-\u001f\u007f-\u009f\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.href.length > 4096) return;
    return url.href;
  } catch { return; }
}
