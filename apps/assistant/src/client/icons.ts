/** Fixed decorative glyphs, with names and interaction supplied by the control. */
export function icon(document: Document, name: 'search' | 'click' | 'copy' | 'edit' | 'retry' | 'capture' | 'check' | 'error' | 'sources' | 'page' | 'text' | 'download' | 'settings' | 'archive' | 'close' | 'chevron' | 'play' | 'delete' | 'up') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  svg.dataset.icon = name;
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', { search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.6-1.9L21 21', copy: 'M9 8V6a2.5 2.5 0 0 1 2.5-2.5h6A2.5 2.5 0 0 1 20 6v6a2.5 2.5 0 0 1-2.5 2.5H16M6.5 8H13a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H6.5A2.5 2.5 0 0 1 4 17v-6.5A2.5 2.5 0 0 1 6.5 8Z',
    click: 'm5 3 3.5 15 3-5 5.5-1L5 3Zm8 11 4 6',
    edit: 'm15 4 5 5M4 20l5-1L20 8a2.1 2.1 0 0 0-5-4L4 15Z', close: 'm6 6 12 12M18 6 6 18', chevron: 'm6 9 6 6 6-6',
    play: 'M8 5v14l12-7Z', up:'M12 20V4m-6 6 6-6 6 6',delete:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    archive: 'M4 8h16v12H4ZM3 4h18v4H3ZM9 12h6',
    settings: 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6',
    retry: 'M20 4v6h-6M19.2 10a7.5 7.5 0 1 0 .3 5',
    capture: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
    check: 'm5 12 4 4L19 6', error: 'M12 8v5m0 4h.01M10.3 4.2 2.2 18a1.3 1.3 0 0 0 1.1 2h17.4a1.3 1.3 0 0 0 1.1-2L13.7 4.2a2 2 0 0 0-3.4 0Z',
    sources: 'M9 15H6a4 4 0 0 1 0-8h4m4 0h4a4 4 0 0 1 0 8h-4M8 11h8',
    text: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h6',
    page: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3a17 17 0 0 0 0 18 17 17 0 0 0 0-18Z' }[name]);
  svg.append(path); return svg;
}

/** Keep each control's label, size and owner; share only the close glyph. */
export function setCloseIcon(button: HTMLButtonElement): void {
  button.classList.add('close-button'); button.replaceChildren(icon(button.ownerDocument, 'close'));
}
