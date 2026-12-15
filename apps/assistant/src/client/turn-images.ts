import {uiText} from '../ui-locale.ts';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import type {TurnImage} from '../images/public-images.ts';
import {createImageView} from './image-view.ts';

/** Disposable presentation of the exact turn's Host-published images; no URL fetches here. */
export function createTurnImages(document: Document, read: (image: ImageAttachmentRef) => Promise<Blob>, openSource: (url: string) => void) {
  const element = document.createElement('div'); element.className = 'message-images public-images'; element.hidden = true;
  const views = new Map<string, {figure: HTMLElement; view: ReturnType<typeof createImageView>}>();
  let key = '';
  return {element,
    update(images: readonly TurnImage[]) {
      const next = JSON.stringify(images); if (key === next) return; key = next; element.hidden = images.length === 0;
      const identity = (image: TurnImage) => JSON.stringify([image.callId, image.step, image.attachment, image.sourceUrl, image.title]);
      const wanted = new Set(images.map(identity));
      for (const [id, item] of views) if (!wanted.has(id)) {item.view.dispose(); item.figure.remove(); views.delete(id);}
      let cursor = element.firstChild;
      for (const image of images) {
        const id = identity(image);
        let item = views.get(id);
        if (!item) {
          const figure = document.createElement('figure'), caption = document.createElement('figcaption'), source = document.createElement('a');
          const view = createImageView(document, image.title, () => read(image.attachment));
          source.textContent = image.title || uiText('evidence.sourcePage'); source.href = image.sourceUrl; source.title = image.sourceUrl;
          source.addEventListener('click', event => {event.preventDefault(); openSource(image.sourceUrl);});
          caption.append(source); figure.append(view.element, caption); item = {figure, view}; views.set(id, item);
        }
        // Appending another tool result must not detach the old image or close its lightbox.
        if (item.figure !== cursor) element.insertBefore(item.figure, cursor);
        cursor = item.figure.nextSibling;
      }
    },
    dispose() {key = ''; for (const item of views.values()) item.view.dispose(); views.clear(); element.replaceChildren(); element.hidden = true;},
  };
}
