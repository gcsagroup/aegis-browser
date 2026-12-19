import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {chromium} from 'playwright-core';

const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;

test('window.open returns to the initiating input and delivers just one committed child',
  {skip: !executablePath, timeout: 45_000}, async t => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      if (req.url === '/') {
        res.end(`<input><button>Open</button><script>
          function openChild() {
            window.open(document.querySelector('input').value, '_blank');
            document.title = 'returned';
          }
          document.querySelector('input').onkeydown = event => {
            if (event.key === 'Enter') openChild();
          };
          document.querySelector('button').onclick = openChild;
        </script>`);
      } else if (req.url?.startsWith('/result/')) {
        requests.push(req.url);
        res.end('<main>Result</main>');
      } else {
        res.writeHead(204).end();
      }
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    t.after(() => {server.closeAllConnections();server.close();});
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    const browser = await chromium.launch({executablePath, headless: true});
    t.after(() => browser.close());
    for (const method of ['enter', 'click']) {
      const context = await browser.newContext();
      const source = await context.newPage();
      await source.goto(origin);
      const url = origin + '/result/' + method;
      await source.fill('input', url);
      const [child] = await Promise.all([
        context.waitForEvent('page', {timeout: 8000}),
        method === 'enter' ? source.press('input', 'Enter', {timeout: 5000})
                           : source.click('button', {timeout: 5000}),
      ]);
      await child.waitForURL(url, {timeout: 5000});
      assert.equal(await child.locator('main').innerText({timeout: 2000}), 'Result');
      assert.equal(await child.evaluate('!!window.opener'), true);
      assert.equal(await source.title(), 'returned');
      assert.equal(context.pages().length, 2);
      await context.close();
    }
    assert.deepEqual(requests, ['/result/enter', '/result/click']);
  });
