import type {Context} from '@deepseek-ai/cordis';
import {defineTool, ToolArgsError} from '@deepseek-ai/dsh-tools';
import type {SaveImageAttachment} from '@deepseek-ai/dsh-attachment/types';
import {resolveSourceImageCandidates, selectSourceImageUrls, sourceImageArgumentFeedback} from '../images/source-images.ts';
import {conversationSequences} from './conversation-visibility.ts';
import {IMAGE_INPUT_LIMITS, assistantImageMediaType} from '../images/policy.ts';
import {PUBLIC_IMAGES_KIND, type PublicImage} from '../images/public-images.ts';
import {fetchPublicImage, PublicImageError, type ImageFetchCode} from '../images/public-image-fetch.ts';

export type ImageRetriever = (url: string, signal: AbortSignal) => Promise<SaveImageAttachment>;
/** Images are selected from the exact Session's already returned public source material. */
export function installFindImages(ctx: Context, retrieve: ImageRetriever = fetchPublicImage): void {
  ctx.on('agent/created', ({agent}) => {
    agent.ctx.tools.register(defineTool({
      name: 'find_images',
      description: '取得并展示本会话已读取公开网页中的所选图片。source_call_id是成功Firecrawl scrape调用ID；image_urls为该正式正文Markdown中的完整图片地址，1至3项。保留来源，可点击放大；来源文字不证明图片内容或实拍真实性。',
      parameters: {source_call_id: {type: 'string', required: true}, image_urls: {type: 'array', items: {type: 'string'}, required: true}},
      output: {
        schema: {type: 'object', additionalProperties: false, properties: {
          kind: {type: 'string', required: true}, provider: {type: 'string', required: true}, retrievedAt: {type: 'string', required: true},
          images: {type: 'array', required: true, items: {type: 'object', additionalProperties: false, properties: {
            attachment: {type: 'object', required: true, additionalProperties: false, properties: {
              attachmentId: {type: 'string', required: true}, mediaType: {type: 'string', required: true}, bytes: {type: 'integer', required: true},
              width: {type: 'integer', required: true}, height: {type: 'integer', required: true}, name: {type: 'string'},
              originalDimensions: {type: 'object', additionalProperties: false, properties: {width: {type: 'integer', required: true}, height: {type: 'integer', required: true}}},
            }}, sourceUrl: {type: 'string', required: true}, title: {type: 'string', required: true},
          }}},
          skipped: {type: 'integer', required: true}, notice: {type: 'string', required: true},
          failures: {type: 'array', required: true, items: {type: 'object', additionalProperties: false, properties: {
            image_url: {type: 'string', required: true}, code: {type: 'string', required: true}, http_status: {type: 'integer'},
          }}},
        }},
        render: (_args, value) => {
          const result = value;
          return [{type: 'text' as const, text: JSON.stringify({images: result.images.map(image => ({title: image.title, source: image.sourceUrl})),
            skipped: result.skipped, failures: result.failures, notice: result.notice})}];
        },
        presentationMeta: (_args, value) => {
          const {notice: _notice, failures: _failures, ...receipt} = value; return receipt;
        },
      },
      presentCall: () => ({card: 'generic', kind: 'search', title: '查找图片'}),
      presentResult: () => ({card: 'generic', title: '图片查找'}),
      isConcurrencySafe: () => false,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted();
        const invalid = () => new Error('所选图片不属于当前会话已读取的公开来源。');
        if (!args.source_call_id || args.source_call_id.length > 256) throw invalid();
        const resolveSource = () => {
          const events = agent.session.snapshotEvents();
          const current = events.findLast(event => event.type === 'tool/call' && event.data.callId === exec.callId && event.data.name === 'find_images');
          if (!current) throw invalid();
          const proof = resolveSourceImageCandidates(events, conversationSequences(events), event => agent.session.deriveEventMessage(event),
            args.source_call_id, current.seq);
          if (!proof) throw invalid();
          return proof;
        };
        const source = resolveSource(), selection = selectSourceImageUrls(source.selection, args.image_urls);
        if (!selection) throw new ToolArgsError([sourceImageArgumentFeedback(args.source_call_id, source.selection)]);
        const deadline = AbortSignal.timeout(20_000), active = AbortSignal.any([exec.signal, deadline]);
        const images: PublicImage[] = []; let total = 0, skipped = 0, proxyBlocked = false;
        const failures: {image_url: string; code: ImageFetchCode | 'timeout' | 'storage'; http_status?: number}[] = [];
        for (const source of selection.images) {
          let stage: 'fetch' | 'store' = 'fetch';
          try {
            const input = await retrieve(source.url, active); active.throwIfAborted();
            if (!assistantImageMediaType(input.mediaType)) {skipped++; failures.push({image_url: source.url, code: 'format'}); continue;}
            if (input.data.byteLength > IMAGE_INPUT_LIMITS.maxImageBytes || total + input.data.byteLength > IMAGE_INPUT_LIMITS.maxMessageImageBytes) {
              skipped++; failures.push({image_url: source.url, code: 'too-large'}); continue;
            }
            stage = 'store';
            const [attachment] = await ctx.attachments.saveImages([input]); active.throwIfAborted();
            if (!attachment) throw new Error('Image storage did not publish a reference');
            total += input.data.byteLength;
            if (images.some(image => image.attachment.attachmentId === attachment.attachmentId)) continue;
            images.push({attachment, sourceUrl: selection.sourceUrl, title: source.title});
          } catch (error) {
            exec.signal.throwIfAborted();
            if (deadline.aborted) {skipped++; failures.push({image_url: source.url, code: 'timeout'}); break;}
            skipped++;
            failures.push({image_url: source.url, code: error instanceof PublicImageError ? error.code : stage === 'store' ? 'storage' : 'network',
              ...error instanceof PublicImageError && error.httpStatus !== undefined ? {http_status: error.httpStatus} : {}});
            proxyBlocked ||= error instanceof PublicImageError && error.code === 'proxy-unavailable';
          }
        }
        exec.signal.throwIfAborted();
        const latest = resolveSource();
        if (latest.resultSeq !== source.resultSeq || latest.callSeq !== source.callSeq || latest.material !== source.material) throw invalid();
        return {kind: PUBLIC_IMAGES_KIND, provider: 'firecrawl', retrievedAt: new Date().toISOString(), images, skipped, failures,
          notice: images.length ? (deadline.aborted ? '本次取图等待已结束，界面保留已取得图片，其余图片未取得。' : '已取得现成图片并提供附件，可在聊天中查看和放大；来源不等于图片内容已逐项验证。')
            : proxyBlocked ? '当前代理无法确认图片服务器的公开地址，尚未取得可展示图片。'
            : '未取得可展示的图片；不要把候选链接或模型生成的地址当作已展示图片。'};
      },
    }));
    return undefined;
  });
}
