import {uiText, uiLocale} from '../ui-locale.ts';
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';

const excerpt = (text: string) => Array.from(text.trim().replace(/\s+/g, ' ')).slice(0, 72).join('');
/** Pure labels from official summaries and already-opened chats; never activates cold history. */
export function createHistoryLabels(sessions: ISessions) {
  const cache = new Map<SessionId, string>();
  const label = (id: SessionId) => {
    const row = sessions.list.getSnapshot().byId[id];
    const title = row?.projectionValues?.aegisTitle;
    if (title) return title.text || (row?.blank ? uiText('chat.new')
      : uiText('chat.named', {'0': new Date(row!.updatedAt).toLocaleString(uiLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}));
    return row?.title || cache.get(id) || (row?.blank ? uiText('chat.new') : row
      ? uiText('chat.named', {'0': new Date(row.updatedAt).toLocaleString(uiLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}) : uiText('chat.unreadable'));
  };
  function remember(id: SessionId, text: string) {
    const title = excerpt(text); if (!title) return;
    cache.delete(id); cache.set(id, title);
    while (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return { label, remember };
}
