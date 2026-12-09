/** Layout policy only. Sessions, submissions and messages remain official Client facts. */
export interface ViewportUserRow { key: string; requestId?: string; element: HTMLElement; hasOutput: boolean }
export function questionViewportLayout(questionTop: number, contentHeight: number, viewportHeight: number, inset = 24,
  pixels = { ratio: 1, viewportHeight }) {
  const question = Math.max(0, questionTop - inset);
  const needed = Math.max(0, question + viewportHeight - contentHeight);
  // The scroll destination and visible extent can each round up in the browser.
  // Reserve their pixel-aligned bounds, then round the minimum space upward too.
  // Using a rounded clientHeight or only rounding the space can leave the actual
  // destination out of range, causing a clamp/restore loop at fractional scales.
  const upperPixel = (value: number) => Math.ceil(value * pixels.ratio) / pixels.ratio;
  const padding = needed > 0 ? upperPixel(Math.max(0, upperPixel(question) + upperPixel(pixels.viewportHeight) - contentHeight)) : 0;
  return { padding, top: needed > 0 ? question : Math.max(question, contentHeight - viewportHeight) };
}

export function createConversationViewport(viewport: HTMLElement, onPosition?: (atLatest: boolean) => void) {
  const document = viewport.ownerDocument;
  const tail = document.createElement('div'); tail.className = 'conversation-tail'; tail.setAttribute('aria-hidden', 'true');
  const pending = new Map<string, { requestId: string; gesture: number }>();
  let currentSession = '', anchor: HTMLElement | undefined, manual = false, gesture = 0, disposed = false;
  let towardLatest = false;
  let scrollPosition = viewport.scrollTop;
  let anchorHasOutput = false;
  let scheduled: number | undefined;
  const window = document.defaultView!;
  const edges = () => {
    const scrollable = viewport.scrollHeight > viewport.clientHeight + 2;
    viewport.style.setProperty('--edge-top', scrollable && viewport.scrollTop > 2 ? '24px' : '0px');
    viewport.style.setProperty('--edge-bottom', scrollable && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 2 ? '32px' : '0px');
    onPosition?.(!scrollable || viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4);
  };
  const layout = (previousTop = viewport.scrollTop) => {
    if (disposed) return;
    viewport.append(tail);
    if (viewport.clientHeight <= 0) { edges(); return; }
    if (anchor?.isConnected && viewport.contains(anchor)) {
      const bounds = viewport.getBoundingClientRect();
      const top = anchor.getBoundingClientRect().top - bounds.top + viewport.scrollTop;
      // scrollHeight is clamped to at least clientHeight even for short chats.
      // Measure the tail's actual start so the very first short send anchors too.
      const naturalHeight = tail.getBoundingClientRect().top - bounds.top
        + viewport.scrollTop + (Number.parseFloat(window.getComputedStyle(viewport).paddingBottom) || 0);
      const planned = questionViewportLayout(top, naturalHeight, viewport.clientHeight, 24,
        { ratio: window.devicePixelRatio, viewportHeight: bounds.height });
      const height = `${planned.padding}px`;
      if (tail.style.height !== height) tail.style.height = height;
      // Sources, activity and empty answer containers can change layout before
      // any output. The rendered question/version facts decide when to follow.
      viewport.scrollTop = manual ? previousTop : anchorHasOutput ? planned.top : Math.max(0, top - 24);
    } else {
      anchor = undefined; tail.style.height = '0px';
      viewport.scrollTop = manual ? previousTop : viewport.scrollHeight;
    }
    scrollPosition = viewport.scrollTop; edges();
  };
  const nestedScroller = (target: EventTarget | null) => {
    for (let node = target instanceof window.Element ? target : null; node && node !== viewport; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (node.scrollHeight > node.clientHeight + 2 && ['auto','scroll','overlay'].includes(style.overflowY || style.overflow)) return true;
    }
    return false;
  };
  const userGesture = (event?: Event) => {
    ++gesture; towardLatest = false;
    // Clicking a visible preview/link is an interaction, not a scroll-reading
    // request. It still invalidates a late submission anchor.
    if (event?.type === 'pointerdown' && event.target instanceof window.Element
        && event.target.closest('button,a,[role="button"]')) {scrollPosition = viewport.scrollTop;return;}
    if (event?.type === 'wheel' && !nestedScroller(event.target) && !manual
        && !(event as WheelEvent).ctrlKey && (event as WheelEvent).deltaY > 0
        && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4) return;
    manual = true; scrollPosition = viewport.scrollTop;
    if (event?.type === 'touchmove' || event?.type === 'pointerdown' && event.target === viewport) towardLatest = true;
    if (event?.type === 'wheel') towardLatest = !(event as WheelEvent).ctrlKey && (event as WheelEvent).deltaY > 0;
    if (event?.type === 'keydown') {
      const key = event as KeyboardEvent;
      towardLatest = ['ArrowDown','PageDown','End',' '].includes(key.key) && !(key.key === ' ' && key.shiftKey);
    }
  };
  // Programmatic focus on the reading surface is a safe return target when a
  // transient button disappears. Focusing an actual message link still wins.
  const focus = (event: FocusEvent) => {
    if (event.target === viewport) return;
    const control = event.target instanceof window.Element ? event.target.closest('button,a,[role="button"]') : null;
    if (control && viewport.scrollTop === scrollPosition) {
      const bounds=viewport.getBoundingClientRect(),target=control.getBoundingClientRect();
      if (!bounds.height || target.top >= bounds.top && target.bottom <= bounds.bottom) {
        ++gesture;towardLatest=false;return;
      }
    }
    userGesture(event);
  };
  const key = (event: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) userGesture(event); };
  const scroll = () => {
    // Nested scrolls can consume the gesture without moving this viewport.
    // A later passive clamp toward a shorter document must never unlock it.
    if (manual && towardLatest && viewport.scrollTop > scrollPosition && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4) manual = false;
    scrollPosition = viewport.scrollTop;
    towardLatest = false;
    edges();
  };
  const resized = () => {
    if (scheduled !== undefined || disposed) return;
    scheduled = window.requestAnimationFrame(() => { scheduled = undefined; layout(); });
  };
  viewport.addEventListener('wheel', userGesture, { passive: true });
  viewport.addEventListener('touchmove', userGesture, { passive: true });
  viewport.addEventListener('pointerdown', userGesture);
  viewport.addEventListener('focusin', focus);
  viewport.addEventListener('keydown', key);
  viewport.addEventListener('scroll', scroll, { passive: true });
  const observer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(resized) : undefined;
  observer?.observe(viewport); window.addEventListener('resize', resized);
  const content = new Set<Element>();
  return {
    refresh() { if (!disposed) edges(); },
    revisit(sessionId: string, question: HTMLElement) {
      if (disposed || sessionId !== currentSession || !viewport.contains(question)) return;
      ++gesture; anchor = question; anchorHasOutput = false; manual = false; layout();
    },
    followLatest() {
      if (disposed) return;
      // This is a reading gesture, not a submission or session mutation.
      ++gesture; anchor = undefined; anchorHasOutput = false; manual = false;
      tail.style.height = '0px'; layout();
    },
    reset(sessionId: string) { currentSession = sessionId; anchor = undefined; anchorHasOutput = false; manual = false; tail.style.height = '0px'; },
    expect(sessionId: string, requestId: string) {
      pending.delete(sessionId); pending.set(sessionId, { requestId, gesture });
      while (pending.size > 64) pending.delete(pending.keys().next().value!);
    },
    rejected(sessionId: string, requestId: string | undefined) {
      if (requestId && pending.get(sessionId)?.requestId === requestId) pending.delete(sessionId);
    },
    render(sessionId: string, rows: readonly ViewportUserRow[], previousTop: number) {
      if (currentSession !== sessionId) { currentSession = sessionId; anchor = undefined; anchorHasOutput = false; manual = false; }
      const expected = pending.get(sessionId);
      const posted = expected && rows.find(row => row.requestId === expected.requestId);
      if (posted) {
        pending.delete(sessionId);
        if (expected!.gesture === gesture) { anchor = posted.element; manual = false; }
      }
      const anchored = rows.find(row => row.element === anchor);
      if (anchored) anchorHasOutput = anchored.hasOutput;
      for (const node of content) if (!viewport.contains(node)) { observer?.unobserve(node); content.delete(node); }
      for (const node of viewport.children) if (node !== tail && !content.has(node)) { observer?.observe(node); content.add(node); }
      layout(previousTop);
    },
    dispose() {
      disposed = true; observer?.disconnect(); if (scheduled !== undefined) window.cancelAnimationFrame(scheduled);
      window.removeEventListener('resize', resized);
      viewport.removeEventListener('wheel', userGesture); viewport.removeEventListener('touchmove', userGesture);
      viewport.removeEventListener('pointerdown', userGesture); viewport.removeEventListener('focusin', focus);
      viewport.removeEventListener('keydown', key); viewport.removeEventListener('scroll', scroll);
      pending.clear(); tail.remove();
    },
  };
}
