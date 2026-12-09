/** Safe launch facts for the existing local startup timeline. Never error text,
 * configuration, endpoints, environment variables, stack traces or credentials. */
export type StartupPhase = 'entry' | 'modules' | 'configuration' | 'host' | 'listener' | 'readiness';
const systemCodes = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'EADDRINUSE', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND',
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT']);
export function startupDiagnostic(phase: StartupPhase, error: unknown): { phase: StartupPhase; code: string; systemCode?: string } {
  let systemCode: string | undefined, current = error;
  for (let depth = 0; depth < 4; depth++) {
    try {
      if (!current || typeof current !== 'object') break;
      const row = current as { code?: unknown; cause?: unknown };
      const candidate = row.code;
      if (typeof candidate === 'string' && systemCodes.has(candidate)) { systemCode = candidate; break; }
      current = row.cause;
    } catch { break; }
  }
  const code = phase === 'configuration' ? systemCode === 'ENOENT' ? 'MODEL_CONFIG_NOT_FOUND'
    : systemCode === 'EACCES' || systemCode === 'EPERM' ? 'MODEL_CONFIG_ACCESS_DENIED' : 'MODEL_CONFIG_INVALID'
    : phase === 'modules' ? 'RUNTIME_MODULES_UNAVAILABLE' : phase === 'listener' ? 'LOCAL_LISTENER_UNAVAILABLE'
      : phase === 'readiness' ? 'STARTUP_RECEIPT_UNAVAILABLE'
      : phase === 'host' ? 'HOST_INITIALIZATION_FAILED' : 'STARTUP_FAILED';
  return { phase, code, ...systemCode ? { systemCode } : {} };
}
