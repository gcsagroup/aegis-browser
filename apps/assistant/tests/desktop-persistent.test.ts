import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright-core';

const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;

test('desktop browser can create its own page and reopen a persistent profile',
  {skip: !executablePath}, async t => {
    const profile = await mkdtemp(join(tmpdir(), 'aegis-persistent-'));
    t.after(() => rm(profile, {recursive:true, force:true, maxRetries:3}));
    const server = createServer((_, res) => {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      res.end(`<!doctype html><input type="search"><button>Save</button><output></output>
        <script>
          const show = () => document.querySelector('output').value = localStorage.query || '';
          document.querySelector('button').onclick = () => {
            localStorage.query = document.querySelector('input').value;
            show();
          };
          show();
        </script>`);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve);
    });
    t.after(() => { server.close(); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    for (const first of [true, false]) {
      const context = await chromium.launchPersistentContext(profile, {
        executablePath, chromiumSandbox:true, headless:true, timeout:15_000,
        // Playwright waits for its CLI about:blank before returning a persistent
        // context. Aegis only exposes blanks created by that same CDP client.
        // Use a private pipe, no startup tab, then create our own page below.
        ignoreDefaultArgs:true,
        args:['--headless', '--no-startup-window', '--remote-debugging-pipe',
          '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
          '--disable-background-networking'],
      });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        await page.goto('http://127.0.0.1:' + address.port);
        if (first) {
          assert.equal(await page.locator('output').innerText(), '');
          await page.getByRole('searchbox').fill('上海地铁');
          await page.getByRole('button').click();
        }
        assert.equal(await page.locator('output').innerText(), '上海地铁');
      } finally {
        await context.close();
      }
    }
  });
