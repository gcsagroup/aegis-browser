import { AssistantUiError, startupFailure, type StartupErrorCode } from './error-notice.ts';

/** Mark the product-owned startup boundary without changing execution or retry policy. */
export async function startupStep<T>(code: StartupErrorCode, operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error) { throw startupFailure(error, code); }
}

/** A page-initialization deadline, independent of all Host/model run lifetimes. */
export async function finishStartup(operation: (signal: AbortSignal) => Promise<void>, timeoutMs = 45_000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new AssistantUiError('STARTUP_TIMEOUT')), timeoutMs);
  let remove = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    const abort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', abort, { once: true });
    remove = () => controller.signal.removeEventListener('abort', abort);
  });
  try { await Promise.race([operation(controller.signal), cancelled]); }
  catch (error) { throw startupFailure(error); }
  finally { clearTimeout(timer); remove(); }
}
