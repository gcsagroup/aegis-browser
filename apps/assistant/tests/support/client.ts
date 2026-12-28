/** Node-only assembly of official services. Production uses the official Client graph. */
import { Context } from '@deepseek-ai/cordis';
import * as TypertRegistry from '@deepseek-ai/dsh-typert-registry/client';
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client';
import { installConnection, type ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client';
import type * as FileUpload from '@deepseek-ai/dsh-client-file-upload/client';
import type * as SessionController from '@deepseek-ai/dsh-api-session-controller/client';
import settingsRemote from '@deepseek-ai/dsh-api-settings-controller/remote';
import sessionRemote from '@deepseek-ai/dsh-api-session-controller/remote';
import commandsRemote from '@deepseek-ai/dsh-commands/remote';
import subagentsRemote from '@deepseek-ai/dsh-subagent/remote';
import fileUploadsRemote from '@deepseek-ai/dsh-client-file-upload/remote';
import * as AssistantClientPlugin from '../../src/client/client.ts';
import type { AssistantClientServices } from '../../src/client/client.ts';
import type { AssistantHttpTransport } from '../../src/client/http-transport.ts';
import type { ActionApprovalQuestion } from '../../src/browser/action-permission.ts';

/** An initial empty snapshot seeds the observer; it is not a pending approval. */
export async function waitForActionApproval(http: Pick<AssistantHttpTransport, 'watchActionApprovals'>,
  afterVersion: number, signal: AbortSignal): Promise<ActionApprovalQuestion> {
  for (;;) {
    const snapshot = await http.watchActionApprovals(afterVersion, signal);
    if (snapshot.pending) return snapshot.pending;
    afterVersion = snapshot.version;
  }
}

export interface AssistantClientModules {
  readonly fileUpload: typeof FileUpload;
  readonly sessionController: typeof SessionController;
}

export interface TestAssistantClient extends AssistantClientServices {
  readonly context: Context;
  dispose(): Promise<void>;
}

export async function createTestClient(transport: ClientTransportHooks, modules: AssistantClientModules): Promise<TestAssistantClient> {
  const context = new Context();
  try {
    installConnection(context, { interactions: 'answer', transport });
    await context.plugin(TypertRegistry);
    await context.plugin(Gateway);
    for (const remote of [sessionRemote, settingsRemote, commandsRemote, subagentsRemote, fileUploadsRemote]) {
      const release = await context.remote.$mount(remote);
      context.effect(() => release, 'test: official Remote descriptor');
    }
    await context.plugin(modules.fileUpload);
    await context.plugin(modules.sessionController);
    await context.plugin(AssistantClientPlugin);
    const services = context.get('assistantClient');
    if (services === undefined) throw new Error('Product Client plugin did not activate');
    return { context, catalog: services.catalog, connection: services.connection, sessions: services.sessions, fileUpload: services.fileUpload,
      dispose: () => context.fiber.dispose() };
  } catch (error) {
    await context.fiber.dispose();
    throw error;
  }
}
