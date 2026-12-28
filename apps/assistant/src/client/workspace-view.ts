import {uiText} from '../ui-locale.ts';
import type {NativeConversationView} from '../browser/conversation-view.ts';

/** Read-back of Native routing facts; no optimistic local chat assignment. */
export async function confirmWorkspaceView(port: {
  selectConversation(sessionId: string, expectedStamp: string): Promise<NativeConversationView>;
  conversationView(): Promise<NativeConversationView>;
}, sessionId: string, expectedStamp: string): Promise<NativeConversationView> {
  try {
    const result = await port.selectConversation(sessionId, expectedStamp);
    if (result.sessionId !== sessionId) throw Error(uiText('workspace.chatUnconfirmed'));
    return result;
  } catch (error) {
    // A lost ACK may follow a committed selection. Never repeat or roll it back.
    const current = await port.conversationView();
    if (current.sessionId !== sessionId) throw error;
    return current;
  }
}
