import {uiText} from '../ui-locale.ts';
import {icon} from './icons.ts';
import type { AssistantHttpTransport } from './http-transport.ts';
import type { ActionApprovalQuestion, ActionApprovalSnapshot, ActionGrantScope, ApprovalPage } from '../browser/action-permission.ts';

const singleApproval = (question: ActionApprovalQuestion) =>
  question.submissionPreview || question.tabClosePreview || question.tabActivationPreview || question.linkedActionPreview || question.workspaceAction || question.browserTabsClose;

/** A live answerer, never a renderer of historical approval/asked events. */
export function createActionApprovalPanel(document: Document, options: {
  before: HTMLElement;
  http: Pick<AssistantHttpTransport, 'watchActionApprovals' | 'answerActionApproval' | 'closeActionApprovals' | 'endActionRequest'>;
  sessionId(): string | undefined;
  activePage?(): ApprovalPage | undefined;
  failed(message: string): void;
  watchChanged?(message?: string): void;
  signal: AbortSignal;
}) {
  if (options.before.ownerDocument !== document) throw new Error(uiText('approval.documentMismatch'));
  const panel = document.createElement('section'); panel.id = 'browser-action-approval'; panel.className = 'action-approval-panel'; panel.hidden = true;
  panel.setAttribute('role', 'region'); panel.setAttribute('aria-labelledby', 'action-approval-title'); panel.setAttribute('aria-describedby', 'action-approval-description');
  const header = document.createElement('details'), heading = document.createElement('summary');
  const title = document.createElement('h2'); title.id = 'action-approval-title'; title.setAttribute('aria-live', 'polite');
  const chevron = icon(document, 'chevron');
  const body = document.createElement('div'); body.className = 'approval-body';
  const description = document.createElement('p'); description.id = 'action-approval-description';
  const ownerNote = document.createElement('p'); ownerNote.textContent = uiText('approval.otherChat'); ownerNote.hidden = true;
  description.textContent = uiText('approval.sharedActions');
  const note = document.createElement('p'); note.textContent = uiText('approval.revokeHint');
  const preview = document.createElement('section'); preview.hidden = true; preview.className = 'submission-approval-preview';
  const destination = document.createElement('p'), fields = document.createElement('dl');
  preview.append(destination, fields);
  const actions = document.createElement('div'); actions.className = 'approval-actions';
  const button = (className: string) => {
    const control = document.createElement('button'); control.type = 'button'; control.className = className; return control;
  };
  body.append(ownerNote, header, description, preview); panel.append(body, actions); options.before.before(panel);
  const lifetime = new AbortController(), signal = AbortSignal.any([options.signal, lifetime.signal]);
  let snapshot: ActionApprovalSnapshot = { version: 0, pending: null }, answered: string | undefined;
  type Reply = { question: ActionApprovalQuestion; controller: AbortController; approvedActivation: boolean; ending?: Promise<void> };
  let reply: Reply | undefined;
  const resolved = Symbol('question-resolved'), stopped = Symbol('request-retired');
  let displayed: ActionApprovalQuestion | undefined;
  let controls: { deny: HTMLButtonElement; allow: HTMLButtonElement; session: HTMLButtonElement } | undefined;
  const hide = () => {
    displayed = undefined; controls = undefined; actions.replaceChildren(); panel.hidden = true; delete panel.dataset.approvalId;
  };
  const report = (error: unknown) => { if (!signal.aborted) options.failed(error instanceof Error ? error.message : uiText('approval.deliveryFailed')); };
  const reportReply = (row: Reply, error: unknown) => {
    // An empty ask is not a physical input-stop ACK. Report that failure while
    // idle, but never attach an old delivery error to a new pending question.
    if (!snapshot.pending || snapshot.pending.id === row.question.id) report(error);
  };
  const endReply = (row: Reply) => row.ending ??= options.http.endActionRequest(row.question.sessionId, row.question.requestId)
    .finally(() => row.controller.abort(stopped));
  const finishReply = (row: Reply) => { if (reply === row) { reply = undefined; panel.removeAttribute('aria-busy'); render(); } };
  const stopReply = (row: Reply) => {
    if (!row.ending) void endReply(row).catch(error => reportReply(row, error)).finally(() => finishReply(row));
  };
  const matchesPage = (page: ApprovalPage) => {
    const active = options.activePage?.();
    return active?.tabId === page.tabId && active.documentId === page.documentId;
  };
  const answer = (question: ActionApprovalQuestion, outcome: 'allowed-once' | 'rejected' | 'cancelled', grantScope?: ActionGrantScope) => {
    if (reply || signal.aborted || answered === question.id || snapshot.pending?.id !== question.id) return;
    if (outcome === 'allowed-once' && question.approvalPage && !matchesPage(question.approvalPage)) return;
    const row: Reply = { question, controller: new AbortController(),
      approvedActivation: outcome === 'allowed-once' && !!question.tabActivationPreview }; reply = row; answered = question.id;
    panel.setAttribute('aria-busy', 'true');
    if (controls) {
      controls.allow.disabled = true; controls.session.disabled = true; controls.deny.textContent = uiText('approval.stop');
    }
    const sending = options.http.answerActionApproval(question, outcome, grantScope, AbortSignal.any([signal, row.controller.signal]));
    if (outcome === 'cancelled') {
      // Cancellation must not wait for the approval HTTP response. End retires
      // this exact RID and lets the existing Host audit close the pending ask.
      void sending.catch(() => {});
      stopReply(row);
      return;
    }
    void sending.catch(async error => {
      if (signal.aborted || row.controller.signal.reason === resolved || row.controller.signal.reason === stopped) return;
      await endReply(row); throw error;
    }).catch(error => reportReply(row, error)).finally(() => finishReply(row));
  };
  function render() {
    const pending = snapshot.pending;
    if (signal.aborted || !pending || pending.id === answered && !reply) { hide(); return; }
    if (pending.approvalPage && !matchesPage(pending.approvalPage)) {
      const previouslyShown = displayed?.id === pending.id;
      hide();
      if (reply && !reply.approvedActivation) stopReply(reply);
      else if (previouslyShown && !reply) answer(pending, 'cancelled');
      return; // Native selection and approval updates may arrive in either order.
    }
    const differentChat = options.sessionId() !== pending.sessionId;
    if (differentChat && !pending.approvalPage) {
      hide();
      // The answered activation may already have consumed its challenge and
      // changed the active tab while the UI still sees the prior inbox cursor.
      if (reply && !reply.approvedActivation) stopReply(reply);
      else if (!reply) answer(pending, 'cancelled');
      return;
    }
    ownerNote.hidden = !differentChat;
    // The visible preview owns the answer. A poll may skip an intermediate
    // empty snapshot; never let the old card approve its replacement.
    if (displayed && displayed.id !== pending.id) hide();
    if (reply || !panel.hidden) return;
    // A pressed button must disappear with its question, even if a replacement
    // uses the same screen position before Chromium releases the pointer.
    const deny = button('action-deny'), allow = button('approval-primary'), session = button('approval-session');
    const displayedControls = { deny, allow, session };
    const isCurrent = () => controls === displayedControls && displayed === pending;
    deny.addEventListener('click', () => {
      if (!isCurrent()) return;
      if (reply?.question.id === pending.id) stopReply(reply);
      else answer(pending, 'rejected');
    });
    allow.addEventListener('click', () => {
      if (isCurrent()) answer(pending, 'allowed-once', singleApproval(pending) ? undefined : 'task');
    });
    session.addEventListener('click', () => {
      if (isCurrent() && !singleApproval(pending)) answer(pending, 'allowed-once', 'session');
    });
    session.textContent = uiText('approval.allowSession');
    const submission = pending.submissionPreview;
    const linkedTab = pending.linkedActionPreview;
    const tab = pending.tabClosePreview ?? pending.tabActivationPreview ?? linkedTab;
    const closesTab = pending.tabClosePreview !== undefined;
    const workspaceAction = pending.workspaceAction;
    const closeTabs=pending.browserTabsClose;
    const download = workspaceAction?.operation === 'download';
    panel.classList.toggle('download-approval', download);
    // Reset disclosure and content together when replacing a pending question.
    header.open = false;
    title.classList.toggle('sr-only', download);
    heading.replaceChildren(title, chevron);
    header.replaceChildren(heading, note);
    session.hidden = !!(submission || tab || workspaceAction || closeTabs);
    // Grant selectors stay stable; visual emphasis does not choose a scope.
    allow.classList.toggle('approval-emphasis', session.hidden);
    session.classList.toggle('approval-emphasis', !session.hidden);
    preview.hidden = !(submission || tab || workspaceAction || closeTabs); fields.replaceChildren();
    if(closeTabs){
      title.textContent=uiText('approval.closeTabs');description.textContent=uiText('approval.reviewTabs');destination.textContent='';
      for(const item of closeTabs.tabs){const name=document.createElement('dt'),origin=document.createElement('dd');name.textContent=item.title||item.origin;origin.textContent=item.origin;fields.append(name,origin);}
      note.textContent=uiText('approval.closeTabsScope');deny.textContent=uiText('approval.keepTabs');allow.textContent=uiText('approval.allowCloseTabs');
    } else if (workspaceAction) {
      title.textContent = download ? uiText('approval.downloadFile') : uiText('approval.singleAction');
      description.textContent = download ? '' : uiText('approval.verifyAction');
      destination.textContent = download ? '' : workspaceAction.operation;
      if (download) {
        const url = URL.parse(workspaceAction.detail);
        const name = document.createElement('strong'), origin = document.createElement('span');
        // Show the path leaf as a hint. Only the browser can determine the saved filename.
        name.textContent = url?.pathname.split('/').pop() || uiText('file.name');
        origin.textContent = url?.protocol === 'https:' ? url.host : url?.origin ?? workspaceAction.detail;
        heading.prepend(icon(document, 'download'), name, origin);
        note.before(workspaceAction.detail);
      } else {
        const detail = document.createElement('dd'); detail.textContent = workspaceAction.detail; fields.append(detail);
      }
      note.textContent = download ? uiText('approval.downloadScope') : uiText('approval.singleScope');
      deny.textContent = download ? uiText('approval.skipDownload') : uiText('approval.deny');
      allow.textContent = download ? uiText('download.file') : uiText('approval.allowOnce');
    } else if (submission) {
      const keyboardOnly = submission.method === 'ENTER';
      const enter = submission.trigger === 'enter';
      title.textContent = enter ? uiText('approval.enter') : uiText('approval.form');
      description.textContent = enter ? uiText('approval.enterHint')
        : uiText('approval.submissionScope', {'0': submission.submitterLabel || uiText('approval.submit')});
      destination.textContent = keyboardOnly ? uiText('approval.currentPage', {'0': submission.destination})
        : enter ? uiText('approval.declaredTarget', {'0': submission.method, '1': submission.destination})
          : uiText('approval.destination', {'0': submission.method, '1': submission.destination});
      for (const field of submission.fields) {
        const label = document.createElement('dt'), value = document.createElement('dd');
        label.textContent = field.label || uiText('approval.unnamedField'); value.textContent = field.value || uiText('approval.empty');
        fields.append(label, value);
      }
      note.textContent = uiText('approval.confirmChanges');
      deny.textContent = enter ? uiText('common.cancel') : uiText('approval.cancelSubmission');
      allow.textContent = enter ? uiText('approval.allowEnter') : uiText('approval.allowSubmission');
    } else if (tab) {
      title.textContent = linkedTab ? uiText('approval.otherWindow') : closesTab ? uiText('approval.closeTab') : uiText('approval.switchTab');
      description.textContent = linkedTab ? uiText('approval.backgroundHint')
        : closesTab ? uiText('approval.closeTabHint') : uiText('approval.switchTabHint');
      destination.textContent = tab.origin;
      if (tab.title) {
        const label = document.createElement('dt'), value = document.createElement('dd');
        label.textContent = uiText('approval.tabTitle'); value.textContent = tab.title;
        fields.append(label, value);
      }
      note.textContent = linkedTab ? uiText('approval.taskScope')
        : closesTab ? uiText('approval.closeScope') : uiText('approval.switchScope');
      deny.textContent = linkedTab ? uiText('approval.notNow') : closesTab ? uiText('approval.keepTabs') : uiText('approval.stay');
      allow.textContent = linkedTab ? uiText('approval.allowTask') : closesTab ? uiText('approval.allowClose') : uiText('approval.allowSwitch');
    } else {
      title.textContent = uiText('approval.askControl');
      description.textContent = pending.opensTaskTabs
        ? uiText('approval.sharingHint')
        : uiText('approval.sharingDetails');
      note.textContent = uiText('approval.taskExpires');
      deny.textContent = uiText('approval.deny'); allow.textContent = uiText('approval.allow');
    }
    actions.replaceChildren(deny, allow, session); controls = displayedControls;
    displayed = pending; panel.dataset.approvalId = pending.id; panel.hidden = false;
    body.scrollTop = 0;
  }
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !displayed && !reply) return;
    event.preventDefault(); event.stopPropagation();
    if (reply) stopReply(reply);
    else if (displayed) answer(displayed, 'cancelled');
  };
  document.addEventListener('keydown', escape, true);
  const watch = (async () => {
    let afterVersion = snapshot.version;
    while (!signal.aborted) {
      try {
        const next = await options.http.watchActionApprovals(afterVersion, signal); signal.throwIfAborted();
        if (next.version < snapshot.version) {
          snapshot = { version: snapshot.version, pending: null }; hide();
          options.watchChanged?.(uiText('approval.expired')); return;
        }
        snapshot = next;
        afterVersion = next.version;
        options.watchChanged?.();
        if (reply && snapshot.pending?.id !== reply.question.id) {
          const old = reply; old.controller.abort(resolved);
          // The server owns question replacement. A lost old End HTTP receipt
          // must not block its new question; Native still owns input-stop gates.
          finishReply(old);
        }
        render();
      } catch {
        if (signal.aborted) return;
        snapshot = { version: snapshot.version, pending: null }; afterVersion = 0; hide();
        // A failed observation is neither a user Stop nor a decision on its
        // last question. The server's next snapshot/lease remains authoritative.
        options.watchChanged?.(uiText('approval.reconnecting'));
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
          const timer = setTimeout(done, 500); signal.addEventListener('abort', done, { once: true });
          if (signal.aborted) done();
        });
      }
    }
  })();
  const abort = () => { hide(); };
  signal.addEventListener('abort', abort, { once: true });
  return { changed: render, async dispose() { lifetime.abort(); signal.removeEventListener('abort', abort); document.removeEventListener('keydown', escape, true); hide(); panel.remove(); await watch; } };
}
