const parentOrigin = 'chrome://aegis-capture';
const assets = new URL('ocr_assets/', location.href);
const workerPath = new URL('worker.min.js', assets).href;

if (globalThis.trustedTypes) {
  globalThis.trustedTypes.createPolicy('default', {
    createScriptURL(value) {
      if (value === workerPath) return value;
      throw new TypeError('Unexpected OCR worker');
    },
  });
}

// 只处理能逐字对齐的印刷文字。切分不准时保留原识别结果。
function ink(context, width, height, smooth = false) {
  const {data} = context.getImageData(0, 0, width, height);
  const pixels = new Uint8Array(width * height);
  let min = 255, max = 0, total = 0;
  for (let y = 0; y < height; ++y) {
    const offset = y * width;
    const edge = y === 0 || y === height - 1;
    for (let x = 0; x < width; ++x) {
      const value = data[4 * (offset + x) + 1];
      min = Math.min(min, value);
      max = Math.max(max, value);
      if (edge) total += value;
      pixels[offset + x] = value;
    }
  }
  if (max - min < 64) return;
  const mid = (min + max) / 2;
  const light = total > mid * width * 2;
  if (!smooth) return pixels.map(p => (p < mid) === light ? 1 : 0);
  return pixels.map(p => {
    const strength = (light ? max - p : p - min) / (max - min);
    // 去掉低对比度的笔画边缘，防止抗锯齿像素的轻微变化挪动字框。
    return strength <= .25 ? 0 : 255 * strength;
  });
}

// 将字形归一为 12 × 12 的笔画密度，再统计每行、每列跨过的笔画数。
// 笔画只占较小权重，字体粗细有差异时仍以整体轮廓为主。
function shape(pixels, width, left, right) {
  let top = pixels.length, bottom = 0;
  for (let y = 0; y < pixels.length / width; ++y) {
    for (let x = left; x < right; ++x) {
      if (!pixels[y * width + x]) continue;
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  const result = new Float32Array(168);
  const scale = 144 / ((right - left) * (bottom - top));
  for (let y = top; y < bottom; ++y) {
    const row = Math.floor(12 * (y - top) / (bottom - top));
    for (let x = left; x < right; ++x) {
      const col = Math.floor(12 * (x - left) / (right - left));
      const i = y * width + x;
      if (!pixels.at(i)) continue;
      result[12 * row + col] += scale;
      if (y === top || !pixels[i - width]) result[144 + col] += 3 / (right - left);
      if (x === left || !pixels[i - 1]) result[156 + row] += 3 / (bottom - top);
    }
  }
  return result;
}

// 按灰度分配到最近的四个格点，归一化笔画密度，降低字号、粗细和起笔位置对字形比较的影响。
function density(pixels, width, left, right) {
  let top = pixels.length, bottom = 0;
  for (let y = 0; y < pixels.length / width; ++y) {
    for (let x = left; x < right; ++x) {
      if (!pixels[y * width + x]) continue;
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  const side = 12;
  const result = new Float32Array(side * side);
  const sx = (side - 1) / (right - left);
  const sy = (side - 1) / (bottom - top);
  for (let y = top; y < bottom; ++y) {
    const fy = (y - top + .5) * sy;
    const row = Math.floor(fy), dy = fy - row;
    for (let x = left; x < right; ++x) {
      if (!pixels[y * width + x]) continue;
      const fx = (x - left + .5) * sx;
      const col = Math.floor(fx), dx = fx - col;
      const offset = row * side;
      const weight = pixels[y * width + x] / 255;
      result[offset + col] += (1 - dy) * (1 - dx) * weight;
      result[offset + col + 1] += (1 - dy) * dx * weight;
      result[offset + col + side] += dy * (1 - dx) * weight;
      result[offset + col + side + 1] += dy * dx * weight;
    }
  }
  const norm = Math.sqrt(result.reduce((sum, d) => sum + d * d, 0));
  return result.map(d => d / norm);
}
function spans(pixels, width, count, digits = 0) {
  const runs = [];
  for (let x = 0; x < width; ++x) {
    let i = x;
    while (i < pixels.length && !pixels.at(i)) i += width;
    if (i >= pixels.length) continue;
    if (runs.at(-1)?.[1] === x) runs.at(-1)[1]++;
    else runs.push([x, x + 1]);
  }
  if (runs.length < count || runs.length > count * 3 + 16) return [];
  // 末尾的数字比汉字窄。先按首轮字数保留它们，避免将两个数字当作左右偏旁。
  const suffix = digits ? runs.splice(-digits) : [];
  count -= digits;
  // 偏旁之间也可能有空列，优先合并宽度较小且相邻的笔画。
  while (runs.length > count) {
    let best = Infinity, split = 0;
    for (let i = 1; i < runs.length; ++i) {
      const [left, right] = runs.at(i);
      const [start, end] = runs.at(i - 1);
      const score = right - start + 3 * (left - end);
      if (score < best) { best = score; split = i; }
    }
    runs.at(split - 1)[1] = runs.at(split)[1];
    runs.splice(split, 1);
  }
  return runs.concat(suffix);
}

// 二值化可能抹掉浅色标点，改查原像素。画布导出和重新取样各会引入
// 每通道最多 3 级的扰动，比较两处像素时需计入两次相反方向的偏移。
function blankGap(ctx, width, height, start, end) {
  const {data} = ctx.getImageData(0, 0, width, height);
  const tolerance = 2 * 2 * 3;
  const first = 4 * (start + 1);
  for (let y = 0; y < height; ++y) {
    for (let x = start + 1; x < end - 1; ++x) {
      const at = 4 * (y * width + x);
      for (let k = 0; k < 4; ++k) {
        if (Math.abs(data[at + k] - data[first + k]) > tolerance) return false;
      }
    }
  }
  return true;
}

async function compareScripts(image, data, simplified, traditional, reduced) {
  const rows = data.tsv.split('\n').filter(row => row.startsWith('4\t'));
  const lines = data.text.trim().split(/\n+/);
  const chars = s => Array.from(s.replace(/\s/g, ''));
  const variants = [simplified, traditional].map(s => s.trim().split(/\n+/));
  if ([rows, ...variants].some(a => a.length !== lines.length)) return data.text;
  const extra = reduced?.trim().split(/\n+/);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  const fonts = ['"Microsoft YaHei", "Heiti SC", sans-serif',
                 'SimSun, "Songti SC", serif', 'SimHei, "PingFang SC", sans-serif'];
  const models = new Map();
  function glyph(c, font, size, smooth = false) {
    const key = (smooth ? 'smooth' : '') + size + font + c;
    if (!models.has(key)) {
      canvas.width = canvas.height = 64;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = 'black';
      ctx.font = size + 'px ' + font;
      ctx.fillText(c, 6, 48);
      const pixels = ink(ctx, 64, 64, smooth);
      if (!pixels) return;
      const [span] = spans(pixels, 64, 1);
      if (span) models.set(key, (smooth ? density : shape)(pixels, 64, ...span));
    }
    return models.get(key);
  }
  // 连续等宽的汉字可能在词内切换简繁。直接按原字笔画决定，
  // 不让相邻字符的字库倾向覆盖它；带数字、标点或不等宽的行仍走保守路径。
  function matchRun(line, n, pixels, w, boxes, a, b, end) {
    const small = extra?.length === lines.length ?
        chars(extra.at(n).replace(/[^\p{Script=Han}]+$/u, '')) : [];
    const pitch = (boxes[end - 1][0] - boxes[0][0]) / (end - 1);
    const size = Math.min(48, Math.max(16, Math.round(pitch)));
    const sizes = new Set([size, size - 1, size + 1, size - 2, size + 2, 36, 48]);
    let i = -1;
    return line.replace(/\S/gu, c => {
      ++i;
      const [left, right] = boxes.at(i);
      const options = new Set([c]);
      for (const alt of [a, b, small]) {
        if (alt.length === end && /^\p{Script=Han}$/u.test(alt.at(i))) options.add(alt.at(i));
      }
      // 分词多出一个字时，仅允许前半段且笔画高度吻合的候选。
      const split = a.length === end + 1 ? a : b.length === end + 1 ? b : null;
      if (split && i < end / 2 && /^\p{Script=Han}$/u.test(split.at(i))) options.add(split.at(i));
      if (options.size === 1) return c;
      const input = density(pixels, w, left, right);
      const ranked = Array.from(options, letter => {
        let score = Infinity;
        for (const family of fonts) {
          for (const px of sizes) {
            const model = glyph(letter, family, px, true);
            if (!model) continue;
            const distance = model.reduce((sum, v, k) => sum + (input.at(k) - v) ** 2, 0);
            score = Math.min(score, distance);
          }
        }
        return {letter, score};
      }).sort((x, y) => x.score - y.score);
      const [best, next] = ranked;
      const margin = split && best.letter === split.at(i) ? .6 : .94;
      return best.score < next.score * margin ? best.letter : c;
    });
  }
  let row = 0;
  const bitmap = await createImageBitmap(image);
  try {
    return data.text.trim().replace(/[^\n]+/g, line => {
      const n = row++;
      const [x, y, w, h] = rows.at(n).split('\t').slice(6, 10).map(Number);
      const base = chars(line);
      // 复核时数字可能被读成多个符号。只对齐到最后一个汉字。
      const [a, b] = variants.map(lines => chars(lines.at(n).replace(/[^\p{Script=Han}]+$/u, '')));
      const end = chars(line.replace(/[^\p{Script=Han}]+$/u, '')).length;
      if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 ||
          x + w > bitmap.width || y + h > bitmap.height ||
          base.length > 160 || h < 16 || h > 200 || w > 8192 || w <= 0 || !/\p{Script=Han}/u.test(line)) return line;
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
      if (h >= 26 && end > 1 && base.every(c => /^\p{Script=Han}$/u.test(c)) &&
          (a.length === end || b.length === end)) {
        const smooth = ink(ctx, w, h, true);
        const cells = smooth && spans(smooth, w, end);
        if (cells?.length && cells.every(([l, r], i) => r - l >= h * .55 && r - l <= h * 1.3 &&
            (!i || l - cells[i - 1][1] < h * .3))) {
          return matchRun(line, n, smooth, w, cells, a, b, end);
        }
      }
      const pixels = ink(ctx, w, h);
      if (!pixels) return line;
      let boxes = spans(pixels, w, base.length, line.match(/\d+$/)?.[0].length);
      // 空白被误读为标点时，先用实际空列核实左右字形都占满一个字位。
      // 对可见的标点和错位的识别结果不作省略。
      const gap = base.findIndex(c => /^\p{P}$/u.test(c));
      if (!boxes.length && gap > 0 && gap + 1 < base.length &&
          base.every((c, i) => i === gap || /\p{Script=Han}/u.test(c))) {
        const words = spans(pixels, w, base.length - 1);
        const gapStart = words.at(gap - 1)?.[1];
        const gapEnd = words.at(gap)?.[0];
        if (words.length && gapEnd - gapStart > h * .8 &&
            words.every(([start, end]) => end - start > h * .6 && end - start < h * 1.3) &&
            blankGap(ctx, w, h, gapStart, gapEnd)) {
          // 其中一个字库可能已正确略去空白。为它补一个空位后再逐字比较。
          for (const variant of [a, b]) {
            if (variant.length === words.length && variant.every(c => /\p{Script=Han}/u.test(c)))
              variant.splice(gap, 0, '');
          }
          boxes = words;
          boxes.splice(gap, 0, [0, 0]);
        }
      }
      if (!boxes.length || a.length !== b.length || end !== a.length) return line;
      const compare = (i, size) => {
        const input = shape(pixels, w, ...boxes.at(i));
        const score = model => model?.reduce((sum, v, k) => sum + (input.at(k) - v) ** 2, 0);
        // 同一对候选用相同字体比对，避免字库风格差异盖过实际笔画。
        let s, t, best = Infinity;
        for (const family of fonts) {
          const first = score(glyph(a.at(i), family, size));
          const second = score(glyph(b.at(i), family, size));
          const distance = Math.min(first, second);
          if (distance < best) {
            best = distance;
            s = first;
            t = second;
          }
        }
        return (t - s) / (t + s) || 0;
      };
      const votes = base.map((c, i) => {
        const [left, right] = boxes.at(i);
        if (i >= end || right - left < h * .55 || right - left > h * 1.3 || a.at(i) === b.at(i) ||
            (c !== a.at(i) && c !== b.at(i)) || !/^\p{Script=Han}{2}$/u.test(a.at(i) + b.at(i))) return 0;
        return compare(i, 48);
      });
      let i = -1;
      return line.replace(/\S/gu, c => {
        ++i;
        if (i === gap && boxes.at(i)[1] === 0) return '';
        const current = votes.at(i);
        if (!current) return c;
        // 本字与某一候选明显更接近时，不能让左右相同的字形覆盖它。
        if (Math.abs(current) >= .2) return current > 0 ? a.at(i) : b.at(i);
        // 相邻异体字可辅助分辨细小笔画。遇到空隙或无分歧的字即停止，
        // 两侧字形一致时提高参考权重，不把整行套用为同一种字形。
        const nearby = k => {
          // 行首没有左邻字，负下标不能回绕到行尾。
          if (k < 0 || k >= votes.length) return 0;
          const gapWidth = boxes.at(Math.max(i, k))[0] - boxes.at(Math.min(i, k))[1];
          return gapWidth < h * .3 ? votes.at(k) : 0;
        };
        const left = nearby(i - 1), right = nearby(i + 1);
        const vote = current + (left * right > 0 ? .65 : .4) * (left + right);
        const next = vote > .05 ? a.at(i) : vote < -.05 ? b.at(i) : c;
        if (next === c || (Math.abs(current) > .05 && current * vote > 0)) return next;
        // 细笔画随字号变化。若另一字号支持首轮结果，避免仅因邻字而换字。
        const alternate = compare(i, 36);
        if (c === a.at(i) ? alternate > .1 : alternate < -.1) return c;
        return next;
      });
    });
  } catch {
    // 某行无法取样时保留完整首轮结果，避免拼入部分复核文字。
    return data.text;
  } finally {
    bitmap.close();
  }
}

// 单一字库保持原路径。混合模式只复核简繁字库有分歧的汉字，
// 不替换空白、数字或拉丁字母，也不将整行强制转换为同一字形。
async function checkMixed(worker, image, data) {
  const results = [];
  for (const lang of ['chi_sim', 'chi_tra']) {
    // 英文和数字沿用首轮。复核只加载一种中文字库，避免切换时
    // 重复初始化英文模型，也不让拉丁字母参与汉字的候选比较。
    await worker.reinitialize([lang], 1);
    const result = await worker.recognize(image);
    results.push(result.data.text);
  }
  // 大号繁体字的细笔画有时会粘连。取一份缩小的候选，仍然在原图上决定每个字。
  const lines = data.text.trim().split(/\n+/);
  const rows = data.tsv.split('\n').filter(row => row.startsWith('4\t'));
  if (rows.length === lines.length && rows.some((row, i) =>
      Number(row.split('\t')[9]) >= 26 && /^\p{Script=Han}{2,160}$/u.test(lines.at(i).replace(/\s/g, '')))) {
    const bitmap = await createImageBitmap(image);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * .75);
      canvas.height = Math.round(bitmap.height * .75);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const small = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (small) results.push((await worker.recognize(small)).data.text);
    } catch {
      return data.text;
    } finally {
      bitmap.close();
    }
  }
  return compareScripts(image, data, ...results);
}

async function recognize(event) {
  if (event.origin !== parentOrigin || event.source !== parent) return;
  const {image, script} = event.data ?? {};
  if (!(image instanceof Blob) || image.type !== 'image/png' ||
      image.size === 0 || image.size > 8 * 1024 * 1024) return;
  window.removeEventListener('message', recognize);
  // 同一行同时使用简繁两个字库时可能交替选字。含两种字形的原稿可选混合模式。
  const languages = script === 'traditional' ? ['chi_tra', 'eng'] :
      script === 'simplified' ? ['chi_sim', 'eng'] : ['chi_sim', 'eng', 'chi_tra'];
  let worker;
  try {
    let onWorkerError;
    const failed = new Promise((_, reject) => { onWorkerError = reject; });
    worker = await Promise.race([failed, globalThis.Tesseract.createWorker(languages, 1, {
      workerPath,
      workerBlobURL: false,
      corePath: new URL('tesseract-core-lstm.wasm.js', assets).href,
      langPath: assets.href,
      cacheMethod: 'none',
      errorHandler: onWorkerError,
    })]);
    const mixed = languages.length === 3;
    const output = mixed ? {text: true, tsv: true} : {text: true};
    const {data} = await Promise.race([failed, worker.recognize(image, {}, output)]);
    let text = data.text;
    if (mixed && data.tsv && text.length <= 2048 && /\p{Script=Han}/u.test(text)) {
      // 复核失败或超过预算时，仍可返回首次识别的结果。
      let timer;
      try {
        const limit = new Promise(resolve => { timer = setTimeout(() => resolve(text), 10000); });
        text = await Promise.race([failed, checkMixed(worker, image, data), limit]);
      } catch {
        text = data.text;
      } finally {
        clearTimeout(timer);
      }
    }
    parent.postMessage({type: 'result', text: text.trim()}, parentOrigin);
  } catch (_) {
    parent.postMessage({type: 'result', text: null}, parentOrigin);
  } finally {
    await worker?.terminate();
  }
}

if (parent !== window) {
  window.addEventListener('message', recognize);
  parent.postMessage({type: 'ready'}, parentOrigin);
}
