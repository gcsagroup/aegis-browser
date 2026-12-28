import { TEXT_DRAFT_LIMITS } from '../text-drafts.ts';
import { parseBrowserSelection, parseBrowserSelections, type BrowserSelection } from '../browser/selection.ts';
interface Draft { readonly revision: string; readonly text: string; readonly selections: readonly BrowserSelection[]; readonly handledSelections: readonly string[] }
type DraftStorage = Pick<Storage, 'getItem' | 'setItem'>;
const key = (id: string) => `aegis.draft.${id}`;

/** Product editor state only; a send receipt may clear only the captured draft revision. */
export function readDraft(storage: DraftStorage, id: string): Draft {
  try {
    const value = JSON.parse(storage.getItem(key(id)) ?? 'null') as (Draft & { selection?: BrowserSelection }) | null;
    if (value && typeof value.revision === 'string' && typeof value.text === 'string' && value.text.length <= TEXT_DRAFT_LIMITS.characters) {
      let selections: readonly BrowserSelection[] = [];
      try { selections = parseBrowserSelections(value.selections ?? (value.selection ? [value.selection] : []), id); } catch { /* Preserve valid question text. */ }
      const handledSelections = Array.isArray(value.handledSelections) ? value.handledSelections.filter(item => typeof item === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(item)).slice(-128) : [];
      return { revision: value.revision, text: value.text, selections, handledSelections };
    }
  } catch { /* Unavailable/corrupt optional UI storage does not prevent chatting. */ }
  return { revision: '', text: '', selections: [], handledSelections: [] };
}
export function writeDraft(storage: DraftStorage, id: string, text: string, selections?: readonly BrowserSelection[] | null, handledSelections?: readonly string[]): Draft {
  const previous = readDraft(storage, id);
  const quotes = selections === undefined ? previous.selections : parseBrowserSelections(selections ?? [], id);
  const handled = handledSelections ?? previous.handledSelections;
  if (previous.text === text && JSON.stringify(previous.selections) === JSON.stringify(quotes) && JSON.stringify(previous.handledSelections) === JSON.stringify(handled)) return previous;
  const draft = { revision: crypto.randomUUID(), text, selections: quotes, handledSelections: handled.slice(-128) };
  try { storage.setItem(key(id), JSON.stringify(draft)); } catch { /* Optional storage. */ }
  return draft;
}
/** A user's successful attachment edit also owns a newer local editor revision. */
export function touchDraft(storage: DraftStorage, id: string): Draft {
  const draft = { ...readDraft(storage, id), revision: crypto.randomUUID() };
  try { storage.setItem(key(id), JSON.stringify(draft)); } catch { /* Optional storage. */ }
  return draft;
}
/** Native intent identity is also retained after removal/send, until its bounded delivery window expires. */
export function appendDraftSelection(storage: DraftStorage, id: string, text: string, selection: BrowserSelection): Draft {
  const quote = parseBrowserSelection(selection, id); const previous = readDraft(storage, id);
  if (previous.handledSelections.includes(quote.selectionId) || previous.selections.some(item => item.selectionId === quote.selectionId)) return previous;
  return writeDraft(storage, id, text, [...previous.selections, quote], [...previous.handledSelections, quote.selectionId]);
}
export function acceptDraft(storage: DraftStorage, id: string, sent: Draft): boolean {
  const current = readDraft(storage, id);
  if (current.revision !== sent.revision || current.text !== sent.text) return false;
  writeDraft(storage, id, '', null);
  return true;
}
