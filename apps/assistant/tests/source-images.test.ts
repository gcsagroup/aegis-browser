import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import {PUBLIC_IMAGES_KIND, readPublicImages} from '../src/images/public-images.ts';
import {createToolResultMessage, ToolCallId} from '@deepseek-ai/dsh-llm';
import {SessionSeq, type SessionEvent} from '@deepseek-ai/dsh-session/types';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolveSourceImageCandidates, resolveSourceImages, selectSourceImages, sourceImageArgumentFeedback} from '../src/images/source-images.ts';

const PAGE = 'https://publisher.example/lake', PHOTO = 'https://cdn.example/lake.png', LOGO = 'https://cdn.example/logo.png';
const message = (markdown: string, extra: object = {}, metadata: unknown = {sourceURL: PAGE, title: '来源文章'}) =>
  ({isError: false, content: [{type: 'text', text: JSON.stringify({markdown, metadata, ...extra})}]});

test('only the selected real Markdown image token is returned, not the representative or ordinary links', () => {
  const read = message(`![站标](${LOGO})\n\n湖边摄影说明。\n\n![湖景](${PHOTO})\n\n[全文](https://other.example/image.png)`);
  assert.deepEqual(selectSourceImages(read, PAGE, [PHOTO]), {sourceUrl: PAGE, images: [{url: PHOTO, title: '湖景'}]});
  assert.equal(selectSourceImages(read, PAGE, ['https://other.example/image.png']), undefined);
  assert.equal(selectSourceImages(message('`![]('+PHOTO+')`'), PAGE, [PHOTO]), undefined);
  assert.equal(selectSourceImages(message('```md\n![]('+PHOTO+')\n```'), PAGE, [PHOTO]), undefined);
});

test('reference images use parsed definitions and HTML entities, never substring matching', () => {
  assert.deepEqual(selectSourceImages(message(`![湖景][p]\n\n[p]: ${PHOTO}\n`), PAGE, [PHOTO])?.images, [{url: PHOTO, title: '湖景'}]);
  const query = 'https://cdn.example/image.png?a=1&b=2';
  assert.equal(selectSourceImages(message('![湖景](https://cdn.example/image.png?a=1&amp;b=2)'), PAGE, [query])?.images[0]?.url, query);
  assert.equal(selectSourceImages(message(`![湖景](${PHOTO})`), PAGE, [PHOTO+'?different=1']), undefined);
});

test('missing or mismatched source metadata, failed or unknown reads never establish a source', () => {
  const body = `![湖景](${PHOTO})`;
  assert.equal(selectSourceImages({content: [{type: 'text', text: JSON.stringify({data: {markdown: body, metadata: {sourceURL: PAGE}}})}]}, PAGE, [PHOTO]), undefined, 'nested JSON is not a source document');
  assert.equal(selectSourceImages(message('![relative](/lake.png)'), PAGE, ['https://publisher.example/lake.png']), undefined, 'no base URL is guessed');
  for (const metadata of [undefined, {}, {sourceURL: 'https://other.example/page'}, {sourceURL: [PAGE]}, {sourceURL: 'javascript:bad()'}]) {
    const read = {content: [{type: 'text', text: JSON.stringify({markdown: body, ...metadata === undefined ? {} : {metadata}})}]};
    assert.equal(selectSourceImages(read, PAGE, [PHOTO]), undefined);
  }
  for (const read of [{...message(body), isError: true}, message(body, {blocked: true}), message(body, {blocked: null}), {content: [{type: 'text', text: '{cut'}]}]) {
    assert.equal(selectSourceImages(read, PAGE, [PHOTO]), undefined);
  }
});

test('selectors are a bounded unique set of complete public image URLs', () => {
  const body = message(`![湖景](${PHOTO})`);
  for (const urls of [[], [PHOTO, PHOTO], [PHOTO, LOGO, PHOTO, LOGO], ['data:image/png;base64,AAAA'], ['file:///C:/private.png'], [42], 'not-array']) {
    assert.equal(selectSourceImages(body, PAGE, urls), undefined);
  }
});

test('a truncated document retains images whose complete inline token precedes the cut line', () => {
  assert.equal(selectSourceImages(message(`![湖景](${PHOTO})\n\nunfinished prose`, {truncated: true}), PAGE, [PHOTO])?.images[0]?.url, PHOTO);
});

test('a truncated final reference definition cannot authorize its syntactically accepted but cut URL', () => {
  const cut = 'https://cdn.example/part';
  assert.equal(selectSourceImages(message(`![photo][p]\n[p]: ${cut}`, {truncated: true}), PAGE, [cut]), undefined);
  assert.equal(selectSourceImages(message(`![photo][p]\n\n[p]: ${cut}`, {truncated: true}), PAGE, [cut]), undefined);
  assert.equal(selectSourceImages(message(`![photo](${cut}`, {truncated: true}), PAGE, [cut]), undefined);
});


const callId = ToolCallId('read-source');
function proofEvents() {
  const call: SessionEvent<'tool/call'> = {type: 'tool/call', seq: SessionSeq(1), time: 1,
    data: {turn: 1, step: 1, callId, name: 'mcp__firecrawl-public__firecrawl_scrape', arguments: JSON.stringify({url: PAGE})}};
  const result: SessionEvent<'tool/result'> = {type: 'tool/result', seq: SessionSeq(2), time: 2, surfaceOp: 'append',
    data: {turn: 1, step: 1, message: createToolResultMessage({callId, isError: false,
      content: [{type: 'text', text: JSON.stringify({markdown: `![湖景](${PHOTO})`, metadata: {sourceURL: PAGE}})}]})}};
  return {call, result};
}
const project = (event: SessionEvent<'tool/result'>) => event.data.message;
test('source provenance requires one visible exact call/result pair before the selecting call', () => {
  const {call, result} = proofEvents(), visible = new Set([result.seq]), before = SessionSeq(4);
  const select = (events: SessionEvent[], shown = visible, end = before) => resolveSourceImages(events, shown, project, callId, [PHOTO], end);
  assert.equal(select([call, result])?.selection.images[0]?.url, PHOTO);
  assert.equal(select([call, result], new Set()), undefined, 'a hidden or replaced source cannot grant images');
  assert.equal(select([]), undefined, 'a different Session cut has no source authority');
  assert.equal(select([call, result], visible, result.seq), undefined, 'the source must precede this find_images');
  assert.equal(select([{...call, data: {...call.data, name: 'web_search'}}, result]), undefined);
  assert.equal(select([{...call, data: {...call.data, step: 2}}, result]), undefined);
  assert.equal(select([{...call, data: {...call.data, turn: 2}}, result]), undefined);
  assert.equal(select([call, {...call, seq: SessionSeq(0)}, result]), undefined, 'duplicate matching call is ambiguous');
  const duplicate = {...result, seq: SessionSeq(3)};
  assert.equal(select([call, result, duplicate], new Set([result.seq, duplicate.seq])), undefined, 'duplicate visible result ID is ambiguous');
});

test('official current projection is authoritative and a previous-turn visible source remains usable', () => {
  const {call, result} = proofEvents(), visible = new Set([result.seq]);
  assert.ok(resolveSourceImages([call, result], visible, project, callId, [PHOTO], SessionSeq(9)), 'no current-turn restriction is added');
  assert.equal(resolveSourceImages([call, result], visible, () => null, callId, [PHOTO], SessionSeq(9)), undefined);
  const projected = createToolResultMessage({callId, isError: false, content: [{type: 'text', text: JSON.stringify({markdown: `![别的图](${LOGO})`, metadata: {sourceURL: PAGE}})}]});
  assert.equal(resolveSourceImages([call, result], visible, () => projected, callId, [PHOTO], SessionSeq(9)), undefined, 'raw source content cannot revive a rewritten projection');
  const failed = {...result, data: {...result.data, message: {...result.data.message, isError: true}}};
  assert.equal(resolveSourceImages([call, failed], visible, project, callId, [PHOTO], SessionSeq(9)), undefined);
});


test('long emoji captions remain consumable by the existing UTF-16 receipt validator without split pairs', () => {
  const attachment = {attachmentId: AttachmentId('sha256:'+'a'.repeat(64)), mediaType: 'image/png', bytes: 30, width: 1, height: 1} as const;
  for (const alt of ['😀'.repeat(300), 'a'+'😀'.repeat(300)]) {
    const selected = selectSourceImages(message(`![${alt}](${PHOTO})`), PAGE, [PHOTO]); assert.ok(selected);
    const title = selected.images[0]!.title;
    const receipt = readPublicImages({kind: PUBLIC_IMAGES_KIND, provider: 'firecrawl', retrievedAt: '2026-11-29T00:00:00.000Z',
      images: [{attachment, sourceUrl: PAGE, title}], skipped: 0});
    assert.ok(receipt, 'a source caption must produce an actual consumable gallery receipt');
    assert.ok(title.length <= 512);
    assert.equal(title.isWellFormed(), true, 'the truncation boundary must not split a surrogate pair');
    assert.equal(title, alt.slice(0, alt[0] === 'a' ? 511 : 512));
  }
});

test('source feedback preserves complete query URLs while selection rejects changed query or host', () => {
  const full = PHOTO+'?source=public&crop=1', read = message(`![Actual photo](${full})`);
  assert.equal(selectSourceImages(read, PAGE, [full])?.images[0]?.url, full);
  for (const changed of [PHOTO, full.replace('cdn.example', 'other.example')]) assert.equal(selectSourceImages(read, PAGE, [changed]), undefined);
  const {call, result} = proofEvents();
  const sourceResult = {...result, data: {...result.data, message: createToolResultMessage({callId, isError: false,
    content: [{type: 'text', text: JSON.stringify({markdown: `![Actual photo](${full})`, metadata: {sourceURL: PAGE}})}]})}};
  const source = resolveSourceImageCandidates([call, sourceResult], new Set([result.seq]), project, callId, SessionSeq(4));
  assert.ok(source);
  assert.deepEqual(JSON.parse(sourceImageArgumentFeedback(callId, source.selection)), {parameter: 'image_urls', source_call_id: callId,
    reason: 'must-match-source-image-tokens', candidates: [{url: full, alt: 'Actual photo'}], total: 1, truncated: false});
  assert.equal(resolveSourceImageCandidates([], new Set(), project, callId, SessionSeq(4)), undefined);
  assert.equal(resolveSourceImageCandidates([call, sourceResult], new Set(), project, callId, SessionSeq(4)), undefined);
  assert.equal(resolveSourceImageCandidates([call, {...call, seq: SessionSeq(0)}, sourceResult], new Set([result.seq]), project, callId, SessionSeq(4)), undefined);
});

test('candidate feedback omits whole URLs at the item or UTF-8 budget and keeps well-formed short alt', () => {
  const first = PHOTO+'?first='+'a'.repeat(3400), second = PHOTO+'?second='+'b'.repeat(3400), last = PHOTO+'?last=1';
  const text = sourceImageArgumentFeedback(callId, {sourceUrl: PAGE, images: [first, second, last].map(url => ({url, title: 'a'+'😀'.repeat(120)}))});
  const value = JSON.parse(text) as {candidates: {url: string; alt: string}[]; total: number; truncated: boolean};
  assert.ok(Buffer.byteLength(text) <= 6000); assert.deepEqual(value.candidates.map(item => item.url), [first, last]);
  assert.equal(value.total, 3); assert.equal(value.truncated, true); assert.equal(text.includes(second), false);
  for (const candidate of value.candidates) {assert.ok(candidate.alt.length <= 160); assert.equal(candidate.alt.isWellFormed(), true);}
  const many = JSON.parse(sourceImageArgumentFeedback(callId, {sourceUrl: PAGE,
    images: Array.from({length: 8}, (_, n) => ({url: PHOTO+'?n='+n, title: 'photo'}))})) as {candidates: unknown[]; total: number; truncated: boolean};
  assert.equal(many.candidates.length, 6); assert.equal(many.total, 8); assert.equal(many.truncated, true);
});
