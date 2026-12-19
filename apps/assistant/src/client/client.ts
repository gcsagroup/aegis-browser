import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client';
import type { FileUploadService } from '@deepseek-ai/dsh-client-file-upload/client';

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { assistantView: unknown }
}

export interface AssistantClientServices {
  readonly catalog: Context['remote']['models']['catalog'];
  readonly connection: ConnectionHandle;
  readonly sessions: ISessions;
  readonly fileUpload: FileUploadService;
}

declare module '@deepseek-ai/cordis' {
  interface Context { assistantClient: AssistantClientServices }
}

/** The official Client graph owns creation, activation, synchronization and teardown. */
export const inject = ['connection', 'sessions', 'fileUpload', 'remote', 'remote.models'];

/** Product entry loaded by DSH's official ModuleLoader, without a second Client root. */
export function apply(context: Context): void {
  const connection = context.get('connection') as unknown as ConnectionHandle | undefined;
  const sessions = context.get('sessions') as unknown as ISessions | undefined;
  const fileUpload = context.get('fileUpload') as unknown as FileUploadService | undefined;
  if (connection === undefined || sessions === undefined || fileUpload === undefined) {
    throw new Error('Assistant requires the official Client Connection and Session services');
  }
  context.provide('assistantClient', Object.freeze({ connection, sessions, fileUpload, catalog: () => context.remote.models.catalog() }));
}
