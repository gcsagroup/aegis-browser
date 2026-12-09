import {uiText} from '../ui-locale.ts';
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
  if (options.before.ownerDocument !== document) throw new Error('授权卡片与输入框必须属于同一页面。');
  const panel = document.createElement('section'); panel.id = 'browser-action-approval'; panel.className = 'action-approval-panel'; panel.hidden = true;
  panel.setAttribute('role', 'region'); panel.setAttribute('aria-labelledby', 'action-approval-title'); panel.setAttribute('aria-describedby', 'action-approval-description');
  const header = document.createElement('header'), title = document.createElement('h2'); title.id = 'action-approval-title'; title.textContent = uiText('允许助手操作网页？'); title.setAttribute('aria-live', 'polite'); header.append(title);
  const body = document.createElement('div'); body.className = 'approval-body';
  const description = document.createElement('p'); description.id = 'action-approval-description';
  const ownerNote = document.createElement('p'); ownerNote.textContent = uiText('此确认来自另一条会话中的网页任务。'); ownerNote.hidden = true;
  description.textContent = uiText('允许在已共享网页中查看、点击、拖放、滚动、切换和填写。页面信息会发送给模型服务。');
  const note = document.createElement('p'); note.textContent = uiText('可在设置中撤销网页操作权限。关闭浏览器后需要重新确认。');
  const preview = document.createElement('section'); preview.hidden = true; preview.className = 'submission-approval-preview';
  const destination = document.createElement('p'), fields = document.createElement('dl');
  preview.append(destination, fields);
  const actions = document.createElement('div'); actions.className = 'approval-actions';
  const button = (className: string) => {
    const control = document.createElement('button'); control.type = 'button'; control.className = className; return control;
  };
  body.append(ownerNote, description, preview, note); panel.append(header, body, actions); options.before.before(panel);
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
  const report = (error: unknown) => { if (!signal.aborted) options.failed(error instanceof Error ? error.message : uiText('网页操作确认未能送达，已请求停止原任务。')); };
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
      controls.allow.disabled = true; controls.session.disabled = true; controls.deny.textContent = uiText('停止本次操作');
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
    session.textContent = uiText('会话内允许');
    const submission = pending.submissionPreview;
    const linkedTab = pending.linkedActionPreview;
    const tab = pending.tabClosePreview ?? pending.tabActivationPreview ?? linkedTab;
    const closesTab = pending.tabClosePreview !== undefined;
    const workspaceAction = pending.workspaceAction;
    const closeTabs=pending.browserTabsClose;
    session.hidden = !!(submission || tab || workspaceAction || closeTabs);
    // Grant selectors stay stable; visual emphasis does not choose a scope.
    allow.classList.toggle('approval-emphasis', session.hidden);
    session.classList.toggle('approval-emphasis', !session.hidden);
    preview.hidden = !(submission || tab || workspaceAction || closeTabs); fields.replaceChildren();
    if(closeTabs){
      title.textContent=uiText('关闭这些标签页？');description.textContent=uiText('请核对要关闭的助手标签页。');destination.textContent='';
      for(const item of closeTabs.tabs){const name=document.createElement('dt'),origin=document.createElement('dd');name.textContent=item.title||item.origin;origin.textContent=item.origin;fields.append(name,origin);}
      note.textContent=uiText('此次许可只用于关闭列出的标签页。');deny.textContent=uiText('保留标签');allow.textContent=uiText('允许关闭');
    } else if (workspaceAction) {
      title.textContent = uiText('允许助手执行这一步网页操作？');
      description.textContent = uiText('请核对目标页面和操作内容。网页操作可能执行请求或发送数据。');
      destination.textContent = workspaceAction.operation;
      const detail = document.createElement('dd'); detail.textContent = workspaceAction.detail; fields.append(detail);
      note.textContent = uiText('仅批准这一步。按 Esc 可取消。');
      deny.textContent = uiText('拒绝'); allow.textContent = uiText('允许这一步');
    } else if (submission) {
      const keyboardOnly = submission.method === 'ENTER';
      const enter = submission.trigger === 'enter';
      title.textContent = enter ? uiText('允许在此输入框按回车？') : uiText('允许提交这份表单？');
      description.textContent = enter ? uiText('网页可能处理回车并发送数据。网页脚本也可以决定实际请求地址。')
        : uiText('请核对以下内容。批准仅用于本次“{0}”，不授予后续提交或支付权限。', {'0': submission.submitterLabel || uiText('提交')});
      destination.textContent = keyboardOnly ? uiText('当前网页：{0}', {'0': submission.destination})
        : enter ? uiText('表单声明的目标（{0}）：{1}', {'0': submission.method, '1': submission.destination})
          : uiText('提交到（{0}）：{1}', {'0': submission.method, '1': submission.destination});
      for (const field of submission.fields) {
        const label = document.createElement('dt'), value = document.createElement('dd');
        label.textContent = field.label || uiText('未命名字段'); value.textContent = field.value || uiText('（空）');
        fields.append(label, value);
      }
      note.textContent = uiText('页面或内容变化后需要重新确认。可按 Esc 取消网页操作。');
      deny.textContent = enter ? uiText('取消') : uiText('取消提交');
      allow.textContent = enter ? uiText('允许这次回车') : uiText('允许这次提交');
    } else if (tab) {
      title.textContent = linkedTab ? uiText('允许操作另一个窗口的标签页？') : closesTab ? uiText('关闭这个标签页？') : uiText('切到这个标签页？');
      description.textContent = linkedTab ? uiText('助手将在后台查看控件并填写普通文本框。页面信息会发送给模型服务。')
        : closesTab ? uiText('这个标签由本轮任务打开。关页可能丢失其中未保存的内容。') : uiText('助手需要将这个标签页切到前台。');
      destination.textContent = tab.origin;
      if (tab.title) {
        const label = document.createElement('dt'), value = document.createElement('dd');
        label.textContent = uiText('标签名称'); value.textContent = tab.title;
        fields.append(label, value);
      }
      note.textContent = linkedTab ? uiText('仅在本次任务中有效。可按 Esc 取消。')
        : closesTab ? uiText('此次许可只用于关闭这个标签。按 Esc 可取消。') : uiText('此次许可只用于切到这个标签。按 Esc 可取消。');
      deny.textContent = linkedTab ? uiText('暂不允许') : closesTab ? uiText('保留标签') : uiText('留在当前页');
      allow.textContent = linkedTab ? uiText('允许本次任务') : closesTab ? uiText('允许这次关闭') : uiText('允许切换');
    } else {
      title.textContent = uiText('允许助手操作网页？');
      description.textContent = pending.opensTaskTabs
        ? uiText('允许操作已共享的网页，包括填写和普通按键，也可按任务在后台打开同一网站的页面。网页可能发送请求，页面信息会发送给模型服务。')
        : uiText('允许在已共享网页中查看、点击、拖放、滚动、切换、填写和普通按键。网页可能发送请求，页面信息会发送给模型服务。');
      note.textContent = uiText('本次任务允许将在任务结束后失效。部分表单提交仍需确认，支付不开放。可按 Esc 取消。');
      deny.textContent = uiText('拒绝'); allow.textContent = uiText('允许');
    }
    actions.replaceChildren(deny, allow, session); controls = displayedControls;
    displayed = pending; panel.dataset.approvalId = pending.id; panel.hidden = false;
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
          options.watchChanged?.(uiText('网页操作确认状态已失效，请重新打开助手。')); return;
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
        options.watchChanged?.(uiText('网页操作确认连接中断，正在重连。'));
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
