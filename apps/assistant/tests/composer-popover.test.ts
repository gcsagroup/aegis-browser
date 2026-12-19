import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;

test('composer menus stay clickable above ordinary page layers and inside a resized viewport',
  { skip: !executablePath, timeout: 40_000 }, async t => {
    const browser = await chromium.launch({ executablePath, headless: true });
    t.after(() => browser.close());
    const html = await readFile(new URL('../browser/index.html', import.meta.url), 'utf8');
    const css = await readFile(new URL('../browser/app.css', import.meta.url), 'utf8');
    const module = await build({ entryPoints: [fileURLToPath(new URL('../src/client/composer-popover.js', import.meta.url))],
      bundle: true, format: 'iife', platform: 'browser', globalName: 'composerPopoverTest', write: false });
    for (const [width, height] of [[520, 760], [360, 760], [360, 320]]) {
      const page = await browser.newPage({ viewport: { width: width!, height: height! } });
      try {
        await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, ''));
        await page.addStyleTag({ content: css });
        await page.addScriptTag({ content: module.outputFiles[0]!.text });
        await page.evaluate(() => {
          document.body.className = '';
          document.getElementById('loading-state')!.hidden = true;
          document.getElementById('add-pages')!.removeAttribute('disabled');
          const blocker = document.createElement('div');
          blocker.id = 'ordinary-page-layer';
          blocker.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#fff';
          document.body.append(blocker);
        });
        for (const [menuId, sourceId] of [['page-picker', 'add-pages'], ['skill-picker', 'input']]) {
          await page.setViewportSize({ width: width!, height: height! });
          await page.evaluate(({ menuId, sourceId }) => {
            const menu = document.getElementById(menuId)!;
            const button = document.createElement('button');
            button.id = `${menuId}-test-choice`; button.textContent = '选择此项';
            button.onclick = () => { button.dataset.clicked = 'yes'; };
            menu.replaceChildren(button);
            (window as unknown as { composerPopoverTest: typeof import('../src/client/composer-popover.ts') })
              .composerPopoverTest.showComposerPopover(menu, document.getElementById(sourceId)!);
          }, { menuId: menuId!, sourceId: sourceId! });
          const before = await page.locator(`#${menuId}`).boundingBox();
          assert.ok(before && before.x >= 0 && before.y >= 0 && before.x + before.width <= width! && before.y + before.height <= height!,
            `${menuId} must fit ${width}x${height}`);
          if (height === 760) {
            const anchor = await page.locator(`#${sourceId}`).boundingBox();
            assert.ok(anchor && Math.abs(anchor.y - before.y - before.height) <= 12,
              'with enough space, a menu stays beside its control instead of jumping to the viewport fallback');
          }
          const resized = width === 520 ? { width: 360, height: 320 } : { width: 520, height: 760 };
          await page.setViewportSize(resized);
          // Wait for the resized surface to paint before dispatching a single physical click.
          await page.evaluate(() => new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const after = await page.locator(`#${menuId}`).boundingBox();
          assert.ok(after && after.x >= 0 && after.y >= 0 && after.x + after.width <= resized.width && after.y + after.height <= resized.height,
            'an open menu must remain usable after viewport resize');
          const choice = await page.locator(`#${menuId}-test-choice`).boundingBox();
          assert.ok(choice);
          assert.equal(await page.evaluate(c =>
            document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2)?.id, choice),
            `${menuId}-test-choice`);
          await page.mouse.click(choice.x + choice.width / 2, choice.y + choice.height / 2);
          assert.equal(await page.locator(`#${menuId}-test-choice`).getAttribute('data-clicked'), 'yes', 'ordinary layers must not intercept a menu choice');
          await page.evaluate(menuId => {
            const menu = document.getElementById(menuId)!;
            (window as unknown as { composerPopoverTest: typeof import('../src/client/composer-popover.ts') })
              .composerPopoverTest.hideComposerPopover(menu);
          }, menuId!);
          assert.equal(await page.locator(`#${menuId}`).evaluate(menu => menu.hasAttribute('hidden')), true);
          assert.equal(await page.locator(`#${menuId}`).evaluate(menu => menu.matches(':popover-open')), false, 'closing must remove the native top-layer surface');
        }
      } finally { await page.close(); }
    }
  });

test('reasoning tiers fit their popup and remain clickable without clipping labels that fit',
  { skip: executablePath ? false : 'Set AEGIS_TEST_PLAYWRIGHT_EXECUTABLE to run actual Chromium layout checks', timeout: 40_000 }, async t => {
    const browser = await chromium.launch({ executablePath, headless: true });
    t.after(() => browser.close());
    const html = await readFile(new URL('../browser/index.html', import.meta.url), 'utf8');
    const css = await readFile(new URL('../browser/app.css', import.meta.url), 'utf8');
    const module = await build({ entryPoints: [fileURLToPath(new URL('../src/client/reasoning-control.js', import.meta.url))],
      bundle: true, format: 'iife', platform: 'browser', globalName: 'reasoningRendererTest', write: false });
    const page = await browser.newPage();
    const tierSets = [['low', 'high'], ['off', 'low', 'high'], ['off', 'low', 'high', 'max'],
      ['off', 'minimal', 'low', 'medium', 'high', 'max']];
    // These are component container sizes, not a copy of the private picker
    // positioning algorithm. The generic two-tier range is not the binary switch.
    const sizes = [{viewport: 200, popup: 176}, {viewport: 224, popup: 200}, {viewport: 280, popup: 256},
      {viewport: 516, popup: 264}, {viewport: 1024, popup: 264}];
    for (const locale of ['zh-CN', 'en']) for (const size of sizes) for (const ids of tierSets) {
      const scenario = `${locale}, viewport ${size.viewport}, popup ${size.popup}, ${ids.length} tiers`;
      await page.setViewportSize({width: size.viewport, height: 848});
      await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, ''));
      await page.addStyleTag({content: css});
      await page.addScriptTag({content: module.outputFiles[0]!.text});
      await page.evaluate(async ({locale, width, ids}) => {
        document.documentElement.lang = locale; document.body.className = '';
        document.getElementById('loading-state')!.hidden = true;
        const panel = document.getElementById('model-picker')!;
        panel.hidden = false; panel.dataset.view = 'details';
        panel.style.width = `${width}px`; panel.style.right = '12px'; panel.style.bottom = '100px';
        const detail = document.createElement('div'); detail.id = 'model-details'; panel.replaceChildren(detail);
        const caption = document.createElement('button'); caption.id = 'model-select'; caption.className = 'model-select'; caption.type = 'button';
        const name = 'deepseek-v4.1-flash:1017', text = document.createElement('span'); text.textContent = name;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
        const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', 'm8 10 4 4 4-4');
        svg.append(path); caption.append(text, svg);
        const model = {id: name, name, reasoning: {efforts: ids.map(id => ({id, name: id}))}};
        const globals = window as unknown as {reasoningRendererTest: typeof import('../src/client/reasoning-control.ts'); reasoningChanges: string[]};
        globals.reasoningChanges = [];
        const control = globals.reasoningRendererTest.createReasoningControl({container: detail, caption,
          change(next) {globals.reasoningChanges.push(next.reasoningEffort!); control.update(next, model, false);}});
        control.update({provider: 'fixture', model: name}, model, false); control.open();
        await document.fonts.ready;
        await Promise.all(panel.getAnimations().map(animation => animation.finished));
      }, {locale, width: size.popup, ids});
      const geometry = await page.evaluate(() => {
        const box = (element: Element) => {
          const rect = element.getBoundingClientRect();
          return {left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height};
        };
        const panel = document.getElementById('model-picker')!, track = document.querySelector('.reasoning-track')!;
        return {panel: box(panel), clientWidth: panel.clientWidth, scrollWidth: panel.scrollWidth,
          ticks: [...document.querySelectorAll<HTMLButtonElement>('.reasoning-ticks>button')].map((button, index) => {
            const rect = box(button), marker = box(track.children[index]!);
            const range = document.createRange(); range.selectNodeContents(button); const text = range.getBoundingClientRect();
            const centerX = (rect.left + rect.right) / 2;
            return {...rect, centerX, markerCenterX: (marker.left + marker.right) / 2,
              textWidth: text.width, textCenterX: (text.left + text.right) / 2,
              clientWidth: button.clientWidth, scrollWidth: button.scrollWidth,
              hitAtCenter: button.contains(document.elementFromPoint(centerX, (rect.top + rect.bottom) / 2))};
          })};
      });
      assert.ok(geometry.panel.left >= 11.99 && geometry.panel.right <= size.viewport - 11.99, scenario);
      assert.ok(geometry.scrollWidth <= geometry.clientWidth, `${scenario}: popup must not scroll horizontally`);
      for (const tick of geometry.ticks) {
        assert.ok(tick.left >= geometry.panel.left - .01 && tick.right <= geometry.panel.right + .01,
          `${scenario}: endpoint hitboxes must stay inside the popup`);
        assert.ok(tick.width >= 23.99 && tick.height >= 23.99, `${scenario}: retain usable targets`);
        assert.equal(tick.hitAtCenter, true, `${scenario}: the visible center must hit its own button`);
        assert.ok(Math.abs(tick.centerX - tick.markerCenterX) < .1, `${scenario}: labels and stops must align`);
        if (tick.textWidth <= tick.width) {
          assert.ok(tick.scrollWidth <= tick.clientWidth, `${scenario}: do not clip text that fits its hitbox`);
          assert.ok(Math.abs(tick.textCenterX - tick.markerCenterX) < .5, `${scenario}: fitting text must stay centered`);
        }
      }
      for (const index of [0, ids.length - 1]) {
        const tick = geometry.ticks[index]!;
        await page.mouse.click(tick.centerX, (tick.top + tick.bottom) / 2);
      }
      const changes = await page.evaluate(() => (window as unknown as {reasoningChanges: string[]}).reasoningChanges);
      assert.deepEqual(changes, [ids[0], ids.at(-1)], `${scenario}: endpoint clicks retain the real control handlers`);
    }
  });

test('running composer paints a distinguishable stop glyph in both themes', {skip: !executablePath, timeout: 30000}, async t => {
  const browser = await chromium.launch({executablePath, headless: true});
  t.after(() => browser.close());
  const html = await readFile(new URL('../browser/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../browser/app.css', import.meta.url), 'utf8');
  for (const colorScheme of ['light','dark'] as const) {
    const page = await browser.newPage({colorScheme});
    await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, ''));
    await page.addStyleTag({content: css});
    await page.evaluate(() => {
      document.body.className = '';
      document.getElementById('loading-state')!.hidden = true;
      document.getElementById('send')!.hidden = true;
      document.getElementById('stop')!.hidden = false;
    });
    for (const width of [320, 520]) {
      await page.setViewportSize({width, height: 760});
      const button = page.locator('#stop');
      await page.mouse.move(0, 0);
      const png = await button.screenshot();
      const contrast = await page.evaluate(async data => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const luminance = (x: number) => {
          const rgb = ctx.getImageData(x, image.height / 2, 1, 1).data;
          return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
            const c = rgb[i]! / 255;
            return sum + weight * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
          }, 0);
        };
        const a = luminance(image.width / 2), b = luminance(image.width / 4);
        return (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
      }, png.toString('base64'));
      assert.ok(contrast >= 3, `stop glyph contrast ${contrast} at ${width}px in ${colorScheme}`);
      await button.click({trial: true, timeout: 3000});
    }
    await page.close();
  }
});
