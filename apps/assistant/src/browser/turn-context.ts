/** Shared data contract only. Native authority and model execution live elsewhere. */
export const BROWSER_TURN_SECTION = 'aegis.browser-turn-context';
export const BROWSER_TURN_SCHEMA = 'aegis.browser-turn-context.v1';
/** Full capture provenance is log/UI data, not model evidence or authority. */
export const BROWSER_CAPTURE_RECEIPT = 'aegis.browser-capture-receipt.v1';
export const BROWSER_EVIDENCE_PROJECTION = 'aegis.browser-evidence-projection.v1';

export interface BrowserLinkedSource {
  readonly id: string;
  readonly documentId: string;
  readonly url: string;
  readonly title: string;
}

export interface BrowserTurnSource extends BrowserLinkedSource {
  readonly capturedAt: string;
  readonly text: string;
  /** A paragraph excerpt contained in text; empty means no semantic preview. */
  readonly preview?: string;
  readonly truncated: boolean;
}

export interface BrowserTurnContext {
  /** Frozen readable-source metadata; only live tools can resolve its identities. */
  readonly sourceDirectory?: import('./source-directory.ts').BrowserSourceDirectoryDescriptor;
  /** Native-frozen candidate identity, not body or input authority. */
  readonly workspaceCurrentSource?: import('./workspace.ts').WorkspaceCurrentSource;
  /** Legacy narrowing scopes, retained for old clients and persisted turns. */
  readonly inputScope?: 'selection-only' | 'attachments-only';
  readonly status: 'unavailable' | 'not-shared' | 'ready';
  readonly sources: readonly BrowserTurnSource[];
  /** Verified ordinary page identities after interrupted extraction; never body evidence. */
  readonly observationSources?: readonly BrowserLinkedSource[];
  /** User-selected documents, supplied as references until a tool obtains actual text. */
  readonly linkedSources?: readonly BrowserLinkedSource[];
  /** The authorized source batch could not be extracted; no body was delivered. */
  readonly preparationError?: 'unsupported-page' | 'scope-changed' | 'read-interrupted';
  /** The tab at submission time. Omit private URL/title when it is unshared. */
  readonly messagePage?: {
    readonly tabId: string;
    readonly shared: boolean;
    readonly readable: boolean;
  };
}

/** Ordinary targets only; linked references have a separate authorization path. */
export function browserSourceReferences(context: BrowserTurnContext): readonly BrowserLinkedSource[] {
  return context.observationSources ?? context.sources;
}

export interface BrowserTurnPayload extends BrowserTurnContext {
  readonly schema: typeof BROWSER_TURN_SCHEMA;
  readonly requestId: string | null;
  readonly capabilities: {
    readonly webpage: boolean;
    readonly selection: boolean;
    readonly screenshot: boolean;
    readonly webSearch: boolean;
    readonly pageActions: boolean;
    readonly linkedActions?: true;
    readonly pageRead?: boolean;
  };
}
