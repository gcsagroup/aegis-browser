export const STREAM_LIMIT = 12;
export const STREAM_RESPONSE_BYTES = 4 * 1024 * 1024;
/** Values one logical stream may carry in a single read response. */
export const STREAM_BATCH_MAX = 64;
/** Total opportunistic wait after the first ready packet, shared by this whole read. */
export const STREAM_BATCH_WINDOW_MS = 4;
export const BROWSER_STATE_STREAM = '$aegis.browser-watch';
export const ACTION_APPROVAL_STREAM = '$aegis.approval-watch';
