import type {NativeSurfaceState} from './session-contract.ts';

/** Encoding only. Membership and document authority remain in Native state. */
export const BROWSER_STATE_FORMAT_HEADER = 'x-aegis-browser-state-format';
export const COMPACT_BROWSER_STATE_FORMAT = 'compact-v1';

export function browserSurfaceWire(state: NativeSurfaceState, compact: boolean): unknown {
  if (!compact) return state;
  const {sharedTabs: _redundant, ...fields} = state;
  return {...fields, browserStateFormat: COMPACT_BROWSER_STATE_FORMAT};
}
