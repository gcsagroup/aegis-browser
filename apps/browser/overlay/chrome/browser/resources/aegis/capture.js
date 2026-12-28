import {sendWithPromise} from 'chrome://resources/js/cr.js';

const locale = navigator.language.toLowerCase();
const language = /^zh-(tw|hk|mo|hant)/.test(locale) ? 2 : locale.startsWith('zh') ? 1 : 0;
const copy = new Map(Object.entries({
  scriptLabel: ['Recognition languages', '识别语言', '辨識語言'],
  mixedScript: ['Mixed Chinese + English', '简繁混合 + English', '簡繁混合 + English'],
  screenshot: ['Full page screenshot', '整页截图', '整頁截圖'],
  recognize: ['Recognize image text', '识别图片文字', '辨識圖片文字'],
  unavailable: ['The page could not be captured.', '无法截取这个网页。', '無法截取這個網頁。'],
  large: ['The page exceeds the capture size limit.', '网页超出整页截图的大小上限。', '網頁超出整頁截圖的大小上限。'],
  crop: ['Crop', '裁剪', '裁剪'],
  mask: ['Redact', '遮盖', '遮蓋'],
  maskDone: ['Finish redacting', '完成遮盖', '完成遮蓋'],
  undoMask: ['Undo redaction', '撤销遮盖', '復原遮蓋'],
  maskHelp: ['Drag to cover sensitive content before sharing.', '拖动遮盖敏感内容，确认后再分享。', '拖曳遮蓋敏感內容，確認後再分享。'],
  localRetry: ['Recognize on device', '在本机重新识别', '在本機重新辨識'],
  cropDone: ['Done cropping', '完成裁剪', '完成裁剪'],
  select: ['Drag to select what to keep.', '拖动选取要保留的区域。', '拖曳選取要保留的區域。'],
  reset: ['Reset crop', '恢复整张', '還原整張'],
  zoom: ['Zoom', '缩放', '縮放'],
  copy: ['Copy image', '复制图片', '複製圖片'],
  save: ['Save PNG', '保存 PNG', '儲存 PNG'],
  share: ['Share image', '分享图片', '分享圖片'],
  shareFailed: ['Could not share. Try saving the image.', '分享失败，可以保存图片。', '分享失敗，可以儲存圖片。'],
  copied: ['Copied', '已复制', '已複製'],
  copyFailed: ['Could not copy. Try saving the image.', '复制失败，可以保存图片。', '複製失敗，可以儲存圖片。'],
  output: ['Recognized text', '识别出的文字', '辨識出的文字'],
  copyText: ['Copy all text', '复制全部文字', '複製全部文字'],
  server: ['Recognize on server', '用服务器识别', '用伺服器辨識'],
  confirm: ['Send this image?', '确认发送图片', '確認傳送圖片'],
  send: ['Send and recognize', '发送并识别', '傳送並辨識'],
  cancel: ['Cancel', '取消', '取消'],
  local: ['Recognizing on this device…', '正在本机识别…', '正在本機辨識…'],
  empty: ['No text found on this device.', '本机未识别到文字。', '本機未辨識到文字。'],
  noLocal: ['Text recognition is unavailable on this device.', '本机识别不可用。', '本機辨識無法使用。'],
  sending: ['Recognizing on server…', '服务器正在识别…', '伺服器正在辨識…'],
  retry: ['Server recognition failed. You can retry.', '服务器识别失败，可以重试。', '伺服器辨識失敗，可以重試。'],
  noText: ['The server found no text in the image.', '服务器未识别到文字。', '伺服器未辨識到文字。'],
  remoteDone: ['Recognized on server.', '已用服务器识别。', '已用伺服器辨識。'],
  settingsChanged: ['Server settings changed. Open the upload preview again.', '服务器设置已变更，请重新打开上传预览。', '伺服器設定已變更，請重新開啟上傳預覽。'],
  limited: ['Crop to a smaller area to send it.', '请裁成更小的区域后发送。', '請裁成更小的區域後傳送。'],
}));

const $ = id => document.getElementById(id);
const t = key => copy.get(key).at(language);
const status = key => { $('status').textContent = key ? t(key) : ''; };
const source = $('source');
const paper = $('paper');
const dialog = $('confirmation');
let selection;
let masking = false;
let imageRevision = 0;
let localRequest = 0;
let cancelOffline;
let offlineImage;
let languageTimer;
function cancelLocalRecognition() {
  ++localRequest;
  if (languageTimer !== undefined) {
    clearTimeout(languageTimer);
    languageTimer = undefined;
  }
  cancelOffline?.();
}
const masks = [];
function invalidateResults() {
  ++imageRevision;
  cancelLocalRecognition();
  offlineImage = undefined;
  requestImage = undefined;
  setText('');
}
function renderMasks() {
  const layer = $('masks');
  layer.replaceChildren();
  for (const area of masks) {
    const mark = document.createElement('div');
    mark.style.inset = `${area.top * 100}% ${(1 - area.right) * 100}% ${(1 - area.bottom) * 100}% ${area.left * 100}%`;
    layer.append(mark);
  }
  updateEditButtons();
}

// 工具栏可能换行。开始拖动前就给撤销和重置留出位置，避免首次拖动时画布跳动。
function updateEditButtons() {
  $('undo-mask').hidden = false;
  $('undo-mask').disabled = !masks.length;
  $('reset').hidden = false;
  $('reset').disabled = !selection;
}

let start;
let cropped = false;
let requestImage;
let remoteBusy = false;
let remoteStarted = false;

function resize() {
  const width = Math.max(1, Math.min(source.naturalWidth, $('preview').clientWidth - 24));
  source.style.width = `${width * Number($('zoom').value) / 100}px`;
}

function renderSelection() {
  const outline = $('outline');
  outline.hidden = !selection;
  if (!selection) return;
  const {left, top, right, bottom} = selection;
  outline.style.inset = `${top * 100}% ${(1 - right) * 100}% ${(1 - bottom) * 100}% ${left * 100}%`;
}

function position(event) {
  const rect = source.getBoundingClientRect();
  const clamp = n => Math.min(1, Math.max(0, n));
  return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
}

function capturePNG(ocr = false, local = false) {
  const {left, top, right, bottom} = selection || {left: 0, top: 0, right: 1, bottom: 1};
  const x = Math.floor(left * source.naturalWidth), y = Math.floor(top * source.naturalHeight);
  const width = Math.ceil(right * source.naturalWidth) - x;
  const height = Math.ceil(bottom * source.naturalHeight) - y;
  if (!width || !height || (ocr && (width > 8192 || height > 8192 || width * height > 12000000))) {
    return Promise.resolve(null);
  }
  // 本机整图识别直接读取原来的 PNG，避免画布再次编码改变细笔画。
  // 有裁剪、遮盖时仍从合成后的画布取图，复制、保存和外发也保持原路径。
  const prefix = 'data:image/png;base64,';
  if (local && ocr && !selection && !masks.length && source.src?.startsWith(prefix) &&
      source.src.length - prefix.length <= 4 * Math.ceil(8 * 1024 * 1024 / 3)) {
    const bytes = Uint8Array.fromBase64(source.src.slice(prefix.length));
    return Promise.resolve(new Blob([bytes], {type: 'image/png'}));
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve(null);
  context.drawImage(source, x, y, width, height, 0, 0, width, height);
  // 遮盖范围按原图像素向外取整。仅本机识字用白色实心块，避免黑块被读成文字。
  // 预览、保存、复制和外发仍使用黑色，任何路径都不从被遮盖区取样。
  for (const area of masks) {
    const left = Math.floor(area.left * source.naturalWidth);
    const top = Math.floor(area.top * source.naturalHeight);
    context.fillStyle = local && ocr ? '#fff' : '#000';
    context.fillRect(left - x, top - y, Math.ceil(area.right * source.naturalWidth) - left,
        Math.ceil(area.bottom * source.naturalHeight) - top);
  }
  // 仅为本机裁图识字留出边距。先裁剪和遮盖，填充只使用选区内的底色。
  // 不扩大原图取样范围，保存、复制和预览发送的像素保持不变。
  if (local && selection && width + 32 <= 8192 && height + 32 <= 8192 &&
      (width + 32) * (height + 32) <= 12000000) {
    const padded = document.createElement('canvas');
    padded.width = width + 32;
    padded.height = height + 32;
    const buffer = padded.getContext('2d');
    if (buffer) {
      const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
      buffer.fillStyle = alpha === 255 ? 'rgb(' + [r, g, b].join(',') + ')' : '#fff';
      buffer.fillRect(0, 0, padded.width, padded.height);
      buffer.drawImage(canvas, 16, 16);
      return new Promise(resolve => padded.toBlob(resolve, 'image/png'));
    }
  }
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

function setText(text) {
  // 只拼合汉字间被识别器插入的空格，保留换行、制表符和混排边界。
  $('text').value = text.replace(/(\p{Script=Han})\p{Zs}+(?=\p{Script=Han})/gu, '$1');
  $('copy-text').hidden = false;
  $('copy-text').disabled = !text;
}

async function localRecognition() {
  if (remoteBusy) return;
  const revision = imageRevision;
  cancelLocalRecognition();
  const attempt = localRequest;
  const stale = () => remoteStarted || attempt !== localRequest || revision !== imageRevision;
  remoteStarted = false;
  status('local');
  try {
    const image = offlineImage ?? await capturePNG(true, true);
    if (stale()) return;
    if (!image || image.size > 8 * 1024 * 1024) { status('limited'); return; }
    // 语言选择器只在本机系统识别已切换到离线字库后显示。
    // 同一选区只生成一次本机图片，不重复编码或再次请求系统识别。
    let result;
    if ($('ocr-script').hidden) {
      const encoded = await base64Image(image);
      if (stale()) return;
      result = await sendWithPromise('aegisCaptureLocalOCR', encoded);
      if (stale()) return;
    }
    if (!result?.available) {
      offlineImage = image;
      result = {available: true, text: await recognizeOffline(image)};
    }
    if (stale()) return;
    if (result.text) setText(result.text);
    status(result.text ? '' : result.available ? 'empty' : 'noLocal');
  } catch (_) {
    if (!stale()) status('noLocal');
  }
}

function recognizeOffline(image) {
  const origin = 'chrome-untrusted://aegis-ocr';
  const picker = $('ocr-script');
  if (picker.hidden) {
    picker.value = ['mixed', 'simplified', 'traditional'].at(language);
    picker.setAttribute('aria-label', t('scriptLabel'));
    picker.options[2].text = t('mixedScript');
    picker.hidden = false;
  }
  const script = picker.value;
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = origin + '/';
    const timer = setTimeout(() => finish(null), 30000);
    // 每个离线页面独占识别工作线程。换图或换字库时立即拆除旧页面。
    cancelOffline = finish;
    function finish(text) {
      if (cancelOffline !== finish) return;
      cancelOffline = undefined;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove();
      if (typeof text === 'string') resolve(text);
      else reject(new Error('Offline recognition unavailable'));
    }
    function onMessage(event) {
      if (event.source !== frame.contentWindow || event.origin !== origin) return;
      const message = event.data;
      if (message?.type === 'ready') {
        frame.contentWindow.postMessage({image, script}, origin);
      } else if (message?.type === 'result') {
        finish(message.text);
      }
    }
    window.addEventListener('message', onMessage);
    document.body.append(frame);
  });
}

function base64Image(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function refreshRemoteAvailability() {
  try {
    $('server').hidden = !await sendWithPromise('aegisCaptureGetRemoteDestination');
  } catch (error) {
    $('server').hidden = true;
  }
}

function addEvents() {
  let dragPointer;
  function setMode(crop, mask) {
    endDrag();
    cropped = crop;
    masking = mask;
    paper.classList.toggle('cropping', cropped || masking);
    $('crop').textContent = t(cropped ? 'cropDone' : 'crop');
    $('mask').textContent = t(masking ? 'maskDone' : 'mask');
    $('crop').setAttribute('aria-pressed', String(cropped));
    $('mask').setAttribute('aria-pressed', String(masking));
    updateEditButtons();
    status(masking ? 'maskHelp' : cropped ? 'select' : '');
  }
  $('crop').onclick = () => {
    setMode(!cropped, false);
    if (!cropped && selection && !$('ocr').hidden && !$('text').value) void localRecognition();
  };
  $('mask').onclick = () => setMode(false, !masking);
  $('undo-mask').onclick = () => {
    const count = masks.length;
    endDrag();
    // 未画出面积的临时遮盖已被清理，不能再删除前一块。
    if (masks.length !== count) return;
    masks.pop();
    renderMasks();
    invalidateResults();
  };
  // 先清除旧结果，连续按键时只为最后选择的字库启动识别线程。
  const picker = $('ocr-script');
  picker.oninput = picker.onchange = () => {
    if (remoteBusy) return;
    cancelLocalRecognition();
    setText('');
    status('local');
    languageTimer = setTimeout(localRecognition, 140);
  };
  window.addEventListener('pagehide', () => {
    cancelLocalRecognition();
    offlineImage = undefined;
  });
  $('local-retry').onclick = localRecognition;
  $('reset').onclick = () => {
    endDrag();
    selection = undefined;
    invalidateResults();
    updateEditButtons();
    renderSelection();
    if (!$('ocr').hidden) void localRecognition();
  };
  $('zoom').oninput = resize;
  new ResizeObserver(resize).observe($('preview'));
  source.onpointerdown = event => {
    if ((!cropped && !masking) || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (start && dragPointer !== event.pointerId) return;
    endDrag(event);
    try {
      source.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    dragPointer = event.pointerId;
    start = position(event);
    if (masking) masks.push({left: start[0], top: start[1], right: start[0], bottom: start[1]});
  };
  function updateSelection(event) {
    if (!start || event.pointerId !== dragPointer) return;
    const [x, y] = position(event);
    if (Math.abs(x - start[0]) * source.naturalWidth < 2 ||
        Math.abs(y - start[1]) * source.naturalHeight < 2) return;
    const area = {left: Math.min(x, start[0]), right: Math.max(x, start[0]),
                  top: Math.min(y, start[1]), bottom: Math.max(y, start[1])};
    invalidateResults();
    if (masking) {
      masks[masks.length - 1] = area;
      renderMasks();
    } else {
      selection = area;
      renderSelection();
    }
  }
  source.onpointermove = event => {
    if (source.hasPointerCapture(event.pointerId)) updateSelection(event);
  };
  // 桌面鼠标可能在松开前失去捕获，或完全没有捕获通知。
  // 只接受原指针在图片上的松开位置，落在外面的松开仅结束手势。
  source.onpointerup = event => {
    updateSelection(event);
    endDrag(event);
  };
  function endDrag(event) {
    if (!start || (event?.pointerId !== undefined && event.pointerId !== dragPointer)) return;
    dragPointer = undefined;
    const last = masks.at(-1);
    if (masking && last && last.left === last.right) {
      masks.pop();
      renderMasks();
    }
    start = undefined;
    updateEditButtons();
  }
  source.onlostpointercapture = event => {
    if (event?.pointerType !== 'mouse') endDrag(event);
  };
  window.addEventListener('pointerup', endDrag);
  source.onpointercancel = endDrag;
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', endDrag);
  window.addEventListener('resize', endDrag);
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png': capturePNG()})]);
      status('copied');
    } catch (_) { status('copyFailed'); }
  };
  $('save').onclick = async () => {
    const blob = await capturePNG();
    if (!blob) { status('large'); return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Aegis.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  };
  $('share').onclick = async () => {
    const blob = await capturePNG();
    if (!blob) { status('large'); return; }
    const files = [new File([blob], 'Aegis.png', {type: 'image/png'})];
    if (!navigator.canShare?.({files})) { status('shareFailed'); return; }
    try { await navigator.share({files}); }
    catch (error) { if (error.name !== 'AbortError') status('shareFailed'); }
  };
  $('copy-text').onclick = async () => {
    try { await navigator.clipboard.writeText($('text').value); status('copied'); }
    catch (_) { $('text').select(); status('copyFailed'); }
  };
  $('server').onclick = async () => {
    if (dialog.open || $('server').disabled || start) return;
    const revision = imageRevision;
    $('server').disabled = true;
    try {
      const blob = await capturePNG(true);
      if (!blob || blob.size > 8 * 1024 * 1024) { status('limited'); return; }
      requestImage = await base64Image(blob);
      const destination = await sendWithPromise('aegisCapturePrepareRemoteRequest');
      if (revision !== imageRevision) {
        requestImage = undefined;
        status('retry');
        return;
      }
      if (!destination) {
        requestImage = undefined;
        $('server').hidden = true;
        status('settingsChanged');
        return;
      }
      $('confirmed-image').src = 'data:image/png;base64,' + requestImage;
      $('destination').textContent = destination;
      dialog.returnValue = '';
      dialog.showModal();
    } catch (_) {
      status('retry');
    } finally {
      $('server').disabled = false;
    }
  };
  dialog.onclose = () => {
    $('confirmed-image').removeAttribute('src');
    requestImage = undefined;
  };
  $('send').onclick = async event => {
    event.preventDefault();
    if (!event.isTrusted || !requestImage || remoteBusy) return;
    const captured = requestImage;
    const revision = imageRevision;
    dialog.close();
    remoteBusy = true;
    $('ocr-script').disabled = true;
    remoteStarted = true;
    cancelLocalRecognition();
    offlineImage = undefined;
    $('server').disabled = true;
    status('sending');
    try {
      const result = await sendWithPromise('aegisCaptureRemoteOCRRequiringGesture', captured);
      if (revision !== imageRevision) return;
      if (result.text) setText(result.text);
      status(result.settingsChanged ? 'settingsChanged' :
          result.ok ? result.text ? 'remoteDone' : 'noText' : 'retry');
      if (result.settingsChanged) void refreshRemoteAvailability();
    } catch (_) {
      status('retry');
    } finally {
      remoteBusy = false;
      $('ocr-script').disabled = false;
      $('server').disabled = false;
    }
  };
}

async function startPreview() {
  for (const [id, key] of Object.entries({
    mask: 'mask', 'undo-mask': 'undoMask', 'local-retry': 'localRetry',
    crop: 'crop', reset: 'reset', 'zoom-text': 'zoom', copy: 'copy', save: 'save', share: 'share',
    'copy-text': 'copyText', server: 'server', 'confirmation-title': 'confirm', send: 'send', cancel: 'cancel',
  })) $(id).textContent = t(key);
  $('text').setAttribute('aria-label', t('output'));
  const result = await sendWithPromise('aegisCaptureTakeImage');
  const isOCR = result.ocr === true;
  const title = t(isOCR ? 'recognize' : 'screenshot');
  document.title = title;
  $('title').textContent = title;
  if (!result.image) { status(result.large ? 'large' : 'unavailable'); return; }
  source.src = 'data:image/png;base64,' + result.image;
  await source.decode();
  $('preview').hidden = false;
  $('actions').hidden = false;
  $('copy').hidden = isOCR;
  $('save').hidden = isOCR;
  $('share').hidden = isOCR || !navigator.share;
  $('ocr').hidden = !isOCR;
  addEvents();
  updateEditButtons();
  setText('');
  resize();
  if (isOCR) {
    void localRecognition();
    void refreshRemoteAvailability();
    window.addEventListener('focus', refreshRemoteAvailability);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void refreshRemoteAvailability();
    });
  }
}

startPreview().catch(() => status('unavailable'));
