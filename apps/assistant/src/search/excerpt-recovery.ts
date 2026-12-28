import {AsyncLocalStorage} from 'node:async_hooks';

// Only the active search invocation can collect unpublished Exa index text.
// Never add it to the search DTO, display metadata or a process-wide URL cache.
export interface SearchExcerpt {
  tail: string;
  // Bound only by the opted-in gateway to a URL it returned, never by tool arguments.
  readPublicCopy?: (signal: AbortSignal) => Promise<string | undefined>;
}
export const searchTails = new AsyncLocalStorage<Map<string, SearchExcerpt>>();
