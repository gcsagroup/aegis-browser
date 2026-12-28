/** Display-only cached native icons. Never fetch URLs or accept SVG/HTML here. */
export function faviconDataUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 11_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return;
  try {
    const encoded = value.slice(22), bytes = atob(encoded);
    if (bytes.length < 33 || bytes.length > 8192 || btoa(bytes) !== encoded
      || [...[137,80,78,71,13,10,26,10]].some((v, i) => bytes.charCodeAt(i) !== v)
      || bytes.slice(12,16) !== 'IHDR') return;
    const size = (offset: number) => [0,1,2,3].reduce((n, i) => n * 256 + bytes.charCodeAt(offset+i), 0);
    const width = size(16), height = size(20);
    return width > 0 && height > 0 && width <= 32 && height <= 32 ? value : undefined;
  } catch { return; }
}
