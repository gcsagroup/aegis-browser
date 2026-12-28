import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createSessionStatistics } from '../src/client/session-statistics.ts';

// DOM and CSS contracts only; Native rendering is verified separately.
function mount() {
  const dom = new JSDOM('<div class="session-statistics"></div>');
  const root = dom.window.document.querySelector<HTMLElement>('.session-statistics')!;
  const meter = createSessionStatistics(root, {
    generation: { getSnapshot: () => undefined, subscribe: () => () => {} },
  });
  return { dom, root, dispose() { meter.dispose(); dom.window.close(); } };
}

test('context occupancy has a complete track independent of its progress arc', t => {
  const view = mount(); t.after(() => view.dispose());
  const svg = view.root.querySelector('[data-stat="context"] svg')!;
  const circles = svg.querySelectorAll('circle');
  assert.equal(circles.length, 2, 'a complete circle must remain behind the partial progress arc');
  assert.equal(svg.querySelectorAll('path').length, 0, 'the track must not be a permanently incomplete arc');
  const track = svg.querySelector('circle:not([pathLength])')!;
  const fill = svg.querySelector('circle[pathLength]')!;
  assert.ok(track); assert.ok(fill);
  assert.equal(track.hasAttribute('stroke-dasharray'), false, 'occupancy never cuts the track');
  for (const geometry of ['cx', 'cy', 'r']) assert.equal(track.getAttribute(geometry), fill.getAttribute(geometry));
});

test('statistics use compact centered readings without changing the composer controls', async t => {
  const view = mount(); t.after(() => view.dispose());
  const style = view.dom.window.document.createElement('style');
  style.textContent = await readFile(new URL('./src/client/app.css', import.meta.resolve('@gcsa-aegis/assistant/package.json')), 'utf8');
  view.dom.window.document.head.append(style);
  const computed = (node: Element) => view.dom.window.getComputedStyle(node);
  const strip = computed(view.root);
  assert.equal(strip.justifyContent, 'center');
  assert.equal(strip.gap, '12px');
  assert.equal(strip.minHeight, '22px');
  for (const key of ['speed', 'cache', 'context']) {
    const item = view.root.querySelector<HTMLElement>('[data-stat="' + key + '"]')!;
    item.hidden = false; // Exercise presentation without inventing projection data.
    const reading = computed(item);
    assert.equal(reading.paddingLeft, '4px');
    assert.equal(reading.paddingRight, '4px');
    assert.equal(reading.lineHeight, '20px');
    assert.equal(reading.fontSize, '12px');
    assert.equal(computed(item.querySelector('svg')!).width, '14px');
    assert.equal(computed(item.querySelector('svg')!).height, '14px');
    assert.equal(item.querySelector('svg')!.getAttribute('aria-hidden'), 'true');
  }
});
