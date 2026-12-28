import { Context, FiberState } from '@deepseek-ai/cordis';
import Loader from '@deepseek-ai/cordis-plugin-loader';
import type { DshWindow, ClientModuleLoader } from '@deepseek-ai/dsh-client-modules/client';
import type { ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client';
import type { AssistantClientServices } from './client.ts';
import { getAssistantStaticModules } from './platform.ts';
import { AssistantUiError, startupFailure } from './error-notice.ts';

export { applyIndexInjections } from '@deepseek-ai/dsh-client-web/injections';
export { ASSISTANT_PLATFORM_MODULES } from './platform.ts';

export interface AssistantPage {
  readonly services: AssistantClientServices;
  readonly modules: ClientModuleLoader;
  dispose(): Promise<void>;
}

/** Thin shell: bind the official module system to the official Loader and audit this graph. */
export async function bootAssistantPage(transport: ClientTransportHooks): Promise<AssistantPage> {
  const page = globalThis as unknown as DshWindow & { __DSH_TRANSPORT__?: ClientTransportHooks };
  if (page.__ModuleLoader__ === undefined || page.__DSH_BOOT__ === undefined) {
    throw new AssistantUiError('STARTUP_CLIENT_UNAVAILABLE');
  }
  const modules = page.__ModuleLoader__.create({
    boot: page.__DSH_BOOT__, staticModules: getAssistantStaticModules(),
    ...transport.loadBundle === undefined ? {} : { loadBundle: transport.loadBundle },
    ...transport.resolveAsset === undefined ? {} : { resolveAsset: transport.resolveAsset },
  });
  // The official facade rejects re-entry before this page-owned global may change.
  page.__DSH_TRANSPORT__ = transport;
  const context = new Context();
  try {
    await context.plugin(Loader);
    // Official bootClient uses this same seam: Loader's declaration describes Node backends.
    context.loader.internal = modules as never;
    await modules.entries.start(context.loader, modules.manifest);
    await context.loader.await();
    // Every selected row is required in this small product graph; don't silently degrade.
    const entries = [...context.loader.entries()];
    for (const row of modules.manifest.plugins) {
      const entry = entries.find(candidate => candidate.options.name === row.id);
      if (entry?.fiber?.state !== FiberState.ACTIVE) {
        throw new AssistantUiError('STARTUP_PLUGIN_UNAVAILABLE');
      }
    }
    const services = context.get('assistantClient');
    if (services === undefined) throw new AssistantUiError('STARTUP_PLUGIN_UNAVAILABLE');
    return { services, modules, dispose: () => context.fiber.dispose() };
  } catch (error) {
    await context.fiber.dispose();
    throw startupFailure(error, 'STARTUP_CLIENT_UNAVAILABLE');
  }
}
