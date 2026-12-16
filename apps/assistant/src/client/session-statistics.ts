import {uiText, uiLocale} from '../ui-locale.ts';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import type { ContextPressureProjection, TokenUsageProjection } from '@deepseek-ai/dsh-token-meter/client';
import type { SessionStatsProjection } from '@deepseek-ai/dsh-session-stats/client';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const duration = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Presentation of official whole-session projections. No token counting or stream timing here.
 * Sources: DSH rc.1 ui-chat/StatsPills and ui-conversation/context-occupancy.
 * https://github.com/deepseek-ai/deepseek-harness/tree/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client
 */
export function createSessionStatistics(root: HTMLElement, connection: Pick<ConnectionHandle, 'generation'>) {
  const document = root.ownerDocument;
  // Fixed regular glyphs from DSH rc.1 ui-primitives/src/icons/artwork.ts.
  function item(key: string, paths: readonly { d: string; filled?: boolean }[], viewBox = '0 0 16 16') {
    const node = document.createElement('span'); node.dataset.stat = key; node.hidden = true;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox); svg.setAttribute('aria-hidden', 'true');
    for (const { d, filled } of paths) {
      const shape = document.createElementNS(svg.namespaceURI, 'path'); shape.setAttribute('d', d);
      shape.setAttribute('stroke', filled ? 'none' : 'currentColor');
      if (filled) shape.setAttribute('fill', 'currentColor');
      svg.append(shape);
    }
    const label = document.createElement('span'); node.append(svg, label); root.append(node);
    return { node, label, svg };
  }
  const speed = item('speed', [
    {"d":"M3.4041 13.096C2.49514 12.187 1.87614 11.0288 1.62537 9.76798C1.37459 8.50716 1.50331 7.20028 1.99525 6.01261C2.48719 4.82494 3.32025 3.80981 4.3891 3.09557C5.45795 2.38134 6.71458 2.00008 8.0001 2C9.28563 2.00008 10.5423 2.38134 11.6111 3.09557C12.68 3.80981 13.513 4.82494 14.005 6.01261C14.4969 7.20028 14.6256 8.50716 14.3748 9.76798C14.1241 11.0288 13.5051 12.187 12.5961 13.096"},
    {"d":"M8 8.49994L11.6114 4.88855"},
    {"d":"M8 9.75C8.69036 9.75 9.25 9.19036 9.25 8.5C9.25 7.80964 8.69036 7.25 8 7.25C7.30964 7.25 6.75 7.80964 6.75 8.5C6.75 9.19036 7.30964 9.75 8 9.75Z","filled":true},
  ]);
  const cache = item('cache', [
    {"d":"M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z"},
    {"d":"M2 3.80371V11.7848"},
    {"d":"M14 3.80371V11.7848"},
    {"d":"M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396"},
    {"d":"M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847"},
  ]);
  const context = item('context', [], '0 0 14 14');
  // DSH ContextMeter: a complete track remains behind the independent progress arc.
  const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  for (const circle of [track, arc]) {
    circle.setAttribute('cx', '7'); circle.setAttribute('cy', '7'); circle.setAttribute('r', '5.5');
  }
  track.classList.add('context-track'); arc.classList.add('context-fill');
  arc.setAttribute('pathLength', '100'); arc.setAttribute('transform', 'rotate(-90 7 7)');
  context.svg.append(track, arc);
  let binding: SessionBinding | undefined, disposed = false, generation = 0;
  let releases: (() => void)[] = [];
  function show(item: typeof speed, text?: string, title = '') {
    item.node.hidden = text === undefined;
    if (item.label.textContent !== (text ?? '')) item.label.textContent = text ?? '';
    item.node.title = title;
  }
  function clear() { show(speed); show(cache); show(context); }
  function bind(next?: SessionBinding) {
    ++generation;
    for (const release of releases.splice(0)) release();
    binding = next; clear();
    if (!next || disposed) return;
    const owner = next, version = generation;
    const statsFace = owner.session.projections.faceOf('sessionStats');
    const usageFace = owner.session.projections.faceOf('tokenUsage');
    const pressureFace = owner.session.projections.faceOf('contextPressure');
    const render = () => {
      if (disposed || binding !== owner || version !== generation) return;
      clear();
      if (connection.generation.getSnapshot() === undefined) return;
      const stats = object(statsFace.getSnapshot()) as Partial<SessionStatsProjection> | undefined;
      if (duration(stats?.decodeMs) && stats.decodeMs > 0 && count(stats?.decodeTokens) && stats.decodeTokens > 0) {
        // These native fields share the same timed, usage-bearing samples.
        // TTFT and LLM totals include other samples and cannot replace this denominator.
        const tokensPerSecond = stats.decodeTokens / (stats.decodeMs / 1000);
        if (Number.isFinite(tokensPerSecond)) show(speed, `${Math.round(tokensPerSecond)} tok/s`,
          uiText('stats.outputSpeed'));
      }
      const usage = object(usageFace.getSnapshot()) as Partial<TokenUsageProjection> | undefined;
      if (count(usage?.uncachedInputTokens) && count(usage?.cacheReadTokens) && usage.cacheReadTokens > 0 && count(usage?.cacheWriteTokens)) {
        const prompt = usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
        if (Number.isSafeInteger(prompt) && prompt > 0) {
          const percent = Math.round(usage.cacheReadTokens / prompt * 100);
          const value = percent === 0 ? '<1' : percent === 100 && usage.cacheReadTokens !== prompt ? '<100' : String(percent);
          show(cache, uiText('stats.cachePercent', {'0': value}), uiText('stats.cacheRate'));
        }
      }
      const pressure = object(pressureFace.getSnapshot()) as Partial<ContextPressureProjection> | undefined;
      const used = pressure?.projectedTokens ?? pressure?.pressureTokens;
      // These public fields are deliberately independent, as in DSH's native
      // ContextMeter: this is a reference reading, never current-route admission.
      if (count(used) && count(pressure?.contextWindow) && pressure.contextWindow > 0) {
        const percent = Math.min(100, Math.round(used / pressure.contextWindow * 100));
        show(context, uiText('stats.contextPercent', {'0': percent}), `${used.toLocaleString(uiLocale())} / ${pressure.contextWindow.toLocaleString(uiLocale())} tokens`);
        arc.setAttribute('stroke-dasharray', `${percent} 100`);
      }
    };
    for (const face of [statsFace, usageFace, pressureFace, connection.generation]) releases.push(face.subscribe(render));
    render();
  }
  return { bind,
    dispose() { if (disposed) return; bind(); disposed = true; speed.node.remove(); cache.node.remove(); context.node.remove(); },
  };
}
