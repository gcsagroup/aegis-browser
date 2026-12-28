import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitForAbort } from '../src/abort.ts';

test('cancellation ends a stalled loader wait and still observes its late rejection', async () => {
  const late = Promise.withResolvers<string>(), controller = new AbortController(), reason = new Error('caller canceled');
  const wait = waitForAbort(late.promise, controller.signal); controller.abort(reason); await assert.rejects(wait, error => error === reason);
  late.reject(new Error('late loader failure')); await new Promise(resolve => setImmediate(resolve));
});
test('pre-abort wins before a settled value, while ordinary values and failures pass through', async () => {
  const controller = new AbortController(); controller.abort('stop'); await assert.rejects(waitForAbort(Promise.resolve(1), controller.signal), error => error === 'stop');
  assert.equal(await waitForAbort(Promise.resolve(42), new AbortController().signal), 42);
  const error = new Error('loader'); await assert.rejects(waitForAbort(Promise.reject(error), new AbortController().signal), e => e === error);
});
