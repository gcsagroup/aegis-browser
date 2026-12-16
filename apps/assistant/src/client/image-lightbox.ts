import {uiText} from '../ui-locale.ts';
import {icon, setCloseIcon} from './icons.ts';

/** Local picture viewport only; the caller owns the Blob URL and its lifetime. */
export function createImageLightbox(document: Document, name: string, url: string, opener: HTMLElement) {
  const dialog = document.createElement('dialog'); dialog.className = 'image-lightbox image-preview-dialog'; dialog.setAttribute('aria-label', uiText('image.preview', {'0': name}));
  const header = document.createElement('div'); header.className = 'image-lightbox-header';
  const title = document.createElement('span'); title.textContent = name;
  const close = document.createElement('button'); close.className = 'icon-button'; close.type = 'button'; setCloseIcon(close); close.setAttribute('aria-label', uiText('image.close'));
  close.addEventListener('click', () => dialog.close()); header.append(title, close);
  const surface = document.createElement('div'); surface.className = 'image-lightbox-surface';
  const picture = document.createElement('img'); picture.src = url; picture.alt = name; picture.draggable = false; surface.append(picture);
  const controls = document.createElement('div'); controls.className = 'image-zoom-controls';
  const percent = document.createElement('output'); percent.setAttribute('aria-label', uiText('image.scale'));
  function button(label: string, content: string | SVGSVGElement, action: () => void) {
    const result = document.createElement('button'); result.type = 'button'; result.className = 'icon-button'; result.setAttribute('aria-label', label); result.title = label;
    result.append(content); result.addEventListener('click', action); return result;
  }
  let zoom: number | undefined, disposed = false;
  const fit = () => picture.naturalWidth && picture.naturalHeight && surface.clientWidth && surface.clientHeight
    ? Math.min(1, surface.clientWidth / picture.naturalWidth, surface.clientHeight / picture.naturalHeight) : 1;
  const current = () => zoom ?? fit();
  function render() {
    if (disposed || !dialog.open) return;
    const scale = current();
    if (picture.naturalWidth && picture.naturalHeight && surface.clientWidth && surface.clientHeight) {
      picture.style.width = `${picture.naturalWidth * scale}px`; picture.style.height = `${picture.naturalHeight * scale}px`;
    }
    percent.value = `${Math.round(scale * 100)}%`;
    smaller.disabled = scale <= Math.min(.1, fit()); larger.disabled = scale >= 4;
  }
  function resize() {render();}
  function setZoom(next: number | undefined) {
    const old = current();
    // Keep the image's center in view as its scrollable area grows or shrinks.
    const x = picture.naturalWidth * old > surface.clientWidth ? (surface.scrollLeft + surface.clientWidth / 2) / (picture.naturalWidth * old) : .5;
    const y = picture.naturalHeight * old > surface.clientHeight ? (surface.scrollTop + surface.clientHeight / 2) / (picture.naturalHeight * old) : .5;
    zoom = next === undefined ? undefined : Math.max(Math.min(.1, fit()), Math.min(4, next)); render();
    surface.scrollLeft = next === undefined ? 0 : x * picture.naturalWidth * current() - surface.clientWidth / 2;
    surface.scrollTop = next === undefined ? 0 : y * picture.naturalHeight * current() - surface.clientHeight / 2;
  }
  const smaller = button(uiText('image.zoomOut'), '−', () => setZoom(current() / 1.25));
  const larger = button(uiText('image.zoomIn'), '+', () => setZoom(current() * 1.25));
  const reset = button(uiText('image.fit'), icon(document, 'capture'), () => setZoom(undefined));
  controls.append(smaller, percent, larger, reset); dialog.append(header, surface, controls); document.body.append(dialog);
  picture.addEventListener('load', resize);
  surface.addEventListener('wheel', event => {
    if (!dialog.open || !picture.naturalWidth || !surface.clientWidth || !event.deltaY) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1);
    setZoom(current() * Math.exp(-Math.max(-1000, Math.min(1000, delta)) * .0015));
  }, {passive:false});
  const Resize = document.defaultView?.ResizeObserver;
  const observer = Resize ? new Resize(resize) : undefined;
  const stopObserving = () => {observer?.disconnect(); document.defaultView?.removeEventListener('resize', resize);};
  dialog.addEventListener('close', () => {
    stopObserving();
    if (!disposed && opener.isConnected) opener.focus({preventScroll:true});
  });
  return {
    open() {
      if (disposed || dialog.open) return;
      zoom = undefined; dialog.showModal(); observer?.observe(surface); document.defaultView?.addEventListener('resize', resize); setZoom(undefined);
    },
    dispose() {
      if (disposed) return; disposed = true; stopObserving();
      if (dialog.open) dialog.close(); dialog.remove(); picture.removeAttribute('src');
    },
  };
}
