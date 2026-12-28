import {uiText} from '../ui-locale.ts';
/** Only trusted UI code creates these files; model prose never supplies a URL. */
export function createFileDownloads(document: Document) {
  const window = document.defaultView!;
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;
  const release = (url: string) => { window.URL.revokeObjectURL(url); clearTimeout(pending.get(url)); pending.delete(url); };
  return {
    save(blob: Blob, filename: string) {
      if (disposed) throw new Error(uiText('download.pageClosed'));
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = filename;
      link.hidden = true; document.body.append(link);
      // Keep the Blob alive until Chromium has taken the download. Revoking
      // synchronously can race its consumer; lifetime teardown still owns it.
      pending.set(url, setTimeout(() => release(url), 60_000));
      try { link.click(); } catch (error) { release(url); throw error; } finally { link.remove(); }
    },
    dispose() { disposed = true; for (const url of pending.keys()) release(url); },
  };
}
