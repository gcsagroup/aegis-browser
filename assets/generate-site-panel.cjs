// 在已安装 Playwright 和 Chromium 的环境中运行 node assets/generate-site-panel.cjs。
// 全局安装时可运行 NODE_PATH="$(dirname "$(command -v playwright)")/../lib/node_modules" node assets/generate-site-panel.cjs。
// 城市 ID 对应桌面端内置预设。数值是原型给城市副标题留出的宽度，画面本身不带字。
const { join } = require("node:path");
const { chromium } = require("playwright");

const cities = [
  ["device", 120], ["shanghai", 155], ["taipei", 129], ["tokyo", 129],
  ["seoul", 129], ["singapore", 120], ["london", 120], ["paris", 120],
  ["berlin", 120], ["cairo", 120], ["johannesburg", 129], ["new_york", 129],
  ["los_angeles", 120], ["mexico_city", 155], ["sydney", 129],
];

function landscape({ city, seed, edge, dark }) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  // 固定伪随机序列，让同一城市的窗口、山脊和树叶在重复导出时保持一致。
  const ink = (day, dusk) => dark ? dusk : day;
  const base = ink("#edf5ff", "#1c3250");
  const r = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  const w = 364, h = 114, k = 2;
  canvas.width = w * k;
  canvas.height = h * k;
  ctx.scale(k, k);

  function grad(x, y, xx, yy, ...stops) {
    const g = ctx.createLinearGradient(x, y, xx, yy);
    stops.forEach(([p, t]) => g.addColorStop(p, t));
    return g;
  }

  function rect(x, y, width, height, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, height);
  }

  function oval(x, y, rx, ry, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    ctx.fill();
  }

  function poly(points, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    points.forEach(p => ctx.lineTo(...p));
    ctx.closePath();
    ctx.fill();
  }

  function curve(start, bend, end, color, width) {
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.quadraticCurveTo(...bend, ...end);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // 天空、日月与远山。
  rect(0, 0, w, h, grad(0, 0, 0, h,
    [0, ink("#96c4f8", "#101e42")],
    [0.32, ink("#d3e6fa", "#304c82")],
    [0.57, ink("#ffe0c4", "#816080")],
    [1, ink("#f8ceb8", "#ac7d85")],
  ));
  const sx = city === "los_angeles" ? 221 : 214, sy = 48;
  const sun = ctx.createRadialGradient(sx, sy, 11, sx, sy, 64);
  sun.addColorStop(0, ink("#ffe8beed", "#9dbaff66"));
  sun.addColorStop(1, "#ffe7b000");
  rect(130, 0, 200, 114, sun);
  oval(sx, sy, 17.5, 17.5, grad(0, 31, 0, 65,
    [0, ink("#fff8d0", "#f3f7ff")],
    [1, ink("#ffb06e", "#b7d7ff")],
  ));
  if (dark) {
    for (let i = 0; i < 40; i++)
      oval(148 + r() * 216, r() * 45, 0.35 + r() * 0.45, 0.45, "#f5fdffd0");
  } else {
    [[177, 28, 35], [251, 17, 21], [284, 40, 25], [337, 24, 28], [210, 53, 24]].forEach(([x, y, l]) => {
      for (let i = 0; i < 10; i++)
        oval(x + r() * l, y - r() * 2, l * (0.06 + r() * 0.4), 0.3 + r() * 1.4, "#fffaf45c");
    });
  }
  const ridge = (nodes, fill, noise) => {
    const pts = [[120, 120]];
    for (let j = 1; j < nodes.length; j++) {
      const [x, y] = nodes[j - 1], [x1, y1] = nodes[j];
      for (let u = x; u < x1; u += 1.6)
        pts.push([u, y + (y1 - y) * (u - x) / (x1 - x) + (r() - 0.5) * noise]);
    }
    poly(pts.concat([[366, 120]]), fill);
  };
  ridge([
    [120, 71], [165, 62], [180, 52], [196, 58], [207, 56], [227, 65],
    [247, 57], [253, 59], [265, 54], [270, 55], [289, 46], [299, 48],
    [314, 44], [334, 55], [351, 49], [368, 40],
  ], ink("#afbddb", "#464b72"), 2.2);
  ridge([
    [120, 84], [170, 66], [204, 73], [223, 67], [237, 68], [267, 73],
    [286, 63], [298, 59], [320, 64], [340, 52], [368, 56],
  ], ink("#92aad1", "#343f69"), 2.3);

  // 近处的建筑与地标。
  function building(x, y, dx, color, glints = false) {
    rect(x, y, dx, h - y, color);
    rect(x, y, dx * 0.28, h - y, ink("#fff2de4d", "#a4c4ff23"));
    if (glints)
      for (let a = x + 1; a < x + dx - 1; a += 2.2)
        for (let b = y + 2; b < 101; b += 2.5) {
          if (r() > 0.63)
            rect(a, b, 1.1, 0.7, ink("#f6f8ff68", "#ffd68fbb"));
        }
  }
  if (city !== "device") {
    for (let i = 148; i < 366; i += 3 + r() * 5)
      building(i, 72 + r() * 17, 4 + r() * 10, ink("#839ec9", "#2b3659"));
    for (let i = 187; i < 357; i += 4 + r() * 5)
      building(i, 66 + r() * 23, 5 + r() * 7, ink("#6b8cbf", "#232e4c"));
    const mid = ink("#5578ac", "#172341"), near = ink("#45669c", "#15213b");
    if (city === "tokyo" || city === "paris") {
      const tc = city === "tokyo" ? ink("#cd6654", "#fcad85") : near;
      for (const sign of [1, -1]) {
        curve([262 + sign * 1, 36], [262 + sign * 3, 76], [262 + sign * 20, 97], tc, 3.4);
        curve([262, 40], [262 + sign * 2, 74], [262 + sign * 12, 94], tc, 1.4);
      }
      rect(261.2, 21, 1.6, 39, tc);
      rect(259.5, 32, 5, 5, tc);
      rect(255, 61, 14, 4, tc);
      rect(248, 77, 28, 4, tc);
      curve([248, 90], [262, 71], [276, 90], tc, 2.1);
    } else if (city === "cairo") {
      [[198, 51, 45], [277, 66, 26], [314, 73, 19]].forEach(([x, y, dx]) => {
        poly([[x, y], [x - dx, 94], [x + dx, 94]], ink("#e2b284", "#997375"));
        poly([[x, y], [x - dx * 0.28, 94], [x + dx, 94]], ink("#b88473", "#75515c"));
      });
    } else if (city === "shanghai") {
      rect(234, 30, 2, 65, near);
      rect(231, 86, 8, 12, near);
      for (const [y, rad] of [[51, 4], [68, 7], [82, 8]])
        oval(235, y, rad, rad, near);
      poly([[253, 91], [252, 44], [259, 38], [264, 94]], near);
      poly([[270, 94], [272, 32], [279, 30], [282, 91]], mid);
      building(290, 49, 10, mid, true);
    } else if (city === "los_angeles") {
      building(229, 63, 10, mid, true);
      building(246, 48, 10, near, true);
      building(248, 45, 7, near);
      rect(251, 35, 1, 10, near);
      building(262, 55, 10, mid, true);
      building(275, 42, 12, mid, true);
      building(277, 38, 8, mid);
      rect(278, 35, 6, 4, mid);
      rect(279, 34, 4, 2, mid);
      poly([[243, 62], [246, 46], [248, 45], [248, 66]], near);
      for (let y = 47; y < 80; y += 3.1)
        rect(275, y, 11.8, 0.5, "#cddff775");
      building(294, 59, 10, mid, true);
      building(309, 66, 15, near, true);
      building(215, 75, 8, mid, true);
      building(253, 68, 12, near, true);
      building(271, 65, 7, near, true);
      building(284, 73, 9, near, true);
      building(235, 68, 7, near, true);
    } else if (city === "taipei") {
      // 台北 101 的八段竹节。
      rect(275.4, 14, 1.2, 23, near);
      rect(273, 25, 6, 12, mid);
      for (let y = 32; y < 72; y += 5) {
        poly([[268, y], [284, y], [282, y + 5], [270, y + 5]], near);
        rect(269, y, 13, 0.7, ink("#ddebff85", "#ffe0aa8a"));
      }
      building(270, 72, 12, near, true);
      building(248, 59, 13, mid, true);
      building(302, 52, 10, mid, true);
    } else if (city === "seoul") {
      // 南山与首尔塔。
      poly([[200, 93], [246, 68], [273, 62], [289, 65], [330, 96]], mid);
      rect(273, 35, 4, 32, near);
      rect(269, 33, 12, 7, near);
      rect(269, 35, 12, 1, ink("#faf4eb", "#ffdf9f"));
      rect(274, 12, 2, 21, near);
      for (let y = 12; y < 32; y += 5)
        rect(274, y, 2, 2.5, ink("#dc8560", "#f5b897"));
      building(316, 56, 10, mid, true);
    } else if (city === "singapore") {
      // 滨海湾金沙的三座塔楼与顶部平台。
      for (const x of [249, 271, 293]) {
        building(x, 45, 10, mid, true);
        poly([[x + 4, 45], [x, 88], [x - 7, 88], [x, 45]], near);
      }
      poly([[240, 40], [315, 37], [309, 45], [248, 46]], near);
      rect(250, 38, 51, 1.5, mid);
      building(328, 54, 13, mid, true);
    } else if (city === "london") {
      // 伊丽莎白塔和伦敦眼。
      const glow = ink("#ffebbf", "#ffda92");
      building(254, 47, 14, near, true);
      rect(252, 45, 18, 15, near);
      oval(261, 52, 5, 5, glow);
      rect(260.5, 48, 1, 5, near);
      rect(261, 52, 3, 1, near);
      rect(256, 38, 10, 7, mid);
      poly([[253, 39], [261, 16], [269, 39]], near);
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12, x = 312 + 22 * Math.cos(a), y = 62 + 22 * Math.sin(a);
        oval(x, y, 1.3, 1.3, mid);
        curve([312, 62], [312, 62], [x, y], mid, 0.35);
      }
      ctx.beginPath();
      ctx.arc(312, 62, 22, 0, Math.PI * 2);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = mid;
      ctx.stroke();
      for (const x of [303, 321])
        curve([312, 62], [312, 62], [x, 89], near, 2);
    } else if (city === "berlin") {
      // 电视塔与勃兰登堡门。
      rect(302, 15, 2, 70, near);
      oval(303, 44, 7, 7, mid);
      rect(296, 44, 14, 2, near);
      for (let x = 236; x < 280; x += 8)
        rect(x, 62, 4, 30, near);
      rect(232, 58, 52, 8, near);
      rect(239, 55, 38, 4, mid);
      rect(251, 51, 14, 4, near);
      poly([[251, 45], [258, 50], [265, 45], [262, 52], [254, 52]], near);
    } else if (city === "johannesburg") {
      // 希尔布罗塔和圆筒形的庞特城大厦。
      rect(250, 18, 1.5, 25, near);
      rect(249, 37, 4, 50, near);
      for (let y = 39; y < 49; y += 3)
        rect(244, y, 14, 2.5, near);
      building(286, 47, 22, mid, true);
      rect(286, 45, 22, 5, ink("#c5726d", "#e9877c"));
      for (let y = 51; y < 83; y += 2.7)
        rect(286, y, 22, 0.6, near);
      building(314, 59, 10, near, true);
    } else if (city === "new_york") {
      // 帝国大厦的阶梯式尖顶与曼哈顿天际线。
      for (const [x, y, width] of [
        [228, 61, 10], [241, 47, 10], [254, 56, 14],
        [290, 52, 10], [303, 31, 11], [318, 50, 15], [338, 47, 12],
      ]) {
        building(x, y, width, mid, true);
      }
      rect(308, 20, 1, 16, mid);
      rect(277, 11, 1.5, 22, near);
      for (const [x, y, width] of [
        [275, 27, 6], [273, 32, 10], [271, 38, 14], [268, 53, 20],
      ]) {
        building(x, y, width, near, true);
      }
      for (let x = 271; x < 288; x += 4)
        rect(x, 54, 1, 29, ink("#ffffff47", "#bdceff42"));
    } else if (city === "mexico_city") {
      // 独立纪念柱与金色的胜利天使。
      const gold = ink("#ca873e", "#ffdb95");
      building(241, 46, 11, mid, true);
      building(315, 54, 13, mid, true);
      rect(278, 41, 6, 45, near);
      rect(275, 38, 12, 5, near);
      rect(272, 77, 18, 6, near);
      rect(269, 82, 24, 8, near);
      oval(281, 25, 2, 2, gold);
      poly([[281, 29], [269, 20], [272, 28], [279, 32], [278, 38], [284, 38], [283, 32], [290, 27], [293, 19]], gold);
    } else if (city === "sydney") {
      // 海港大桥与歌剧院的白色帆顶。
      curve([269, 81], [314, 1], [367, 81], near, 3);
      curve([269, 82], [314, 12], [367, 82], mid, 2);
      rect(269, 76, 95, 4, near);
      for (let x = 277; x < 363; x += 5)
        rect(x, 78, 1, -36 + (x - 317) ** 2 * 0.016, near);
      for (const x of [272, 351])
        rect(x, 58, 6, 30, near);
      for (const [x, y, size] of [[228, 49, 29], [244, 39, 36], [266, 51, 22], [292, 58, -23]]) {
        const end = x + size;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(end, y + 1, end, 79);
        ctx.lineTo(x + size * 0.43, 79);
        ctx.closePath();
        ctx.fillStyle = ink("#fffbec", "#c3dcfa");
        ctx.fill();
        poly([[x, y], [x + size * 0.43, 79], [x + size * 0.69, 79]], ink("#b4c1df", "#7295bc"));
      }
      rect(230, 79, 66, 6, near);
    }
    for (let i = 163; i < 366; i += 4 + r() * 9)
      building(i, 83 + r() * 13, 6 + r() * 13, ink("#456796", "#162339"), true);
  }
  rect(125, 74, 239, 40, grad(0, 74, 0, 114,
    [0, "#eaf6ff00"],
    [1, ink("#9bbfeaeb", "#30468182")],
  ));
  ridge([
    [120, 98], [170, 89], [202, 99], [229, 96], [248, 92], [274, 100],
    [310, 95], [328, 90], [368, 95],
  ], ink("#567bad", "#172747"), 3.5);
  ridge([
    [120, 108], [190, 98], [229, 110], [256, 104], [285, 108], [302, 102],
    [328, 98], [368, 81],
  ], ink("#345981", "#101e37"), 3.2);

  function palm(x, y, s, tilt, col) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    const trunk = new Path2D();
    trunk.moveTo(-0.8, 0);
    trunk.quadraticCurveTo(tilt, 40, tilt - 2.5, 96);
    trunk.lineTo(tilt + 3, 96);
    trunk.quadraticCurveTo(tilt + 1.8, 40, 0.7, 0);
    ctx.fillStyle = col;
    ctx.fill(trunk);
    for (let j = 0; j < 13; j++) {
      const theta = j / 13 * Math.PI * 2 + r() * 0.28, sz = 14 + r() * 11;
      const endX = Math.cos(theta) * sz, endY = Math.sin(theta) * sz * 0.8 + 6;
      const bendX = endX * 0.68, bendY = endY * 0.54 - 8 - r() * 6;
      const leaf = (t) => [2 * t * (1 - t) * bendX + t * t * endX, 2 * t * (1 - t) * bendY + t * t * endY];
      curve([0, 0], [bendX, bendY], [endX, endY], col, 0.75);
      for (let i = 2; i < 19; i++) {
        const t = i / 20, [a, b] = leaf(t), [u, v] = leaf(t + 0.12);
        const l = Math.sin(t * 3.14) * (2 + r() * 2.6);
        poly([[a, b], [u, v], [(a + u) / 2 - l * 0.22, (b + v) / 2 + l]], col);
        poly([[a, b], [u, v], [(a + u) / 2 + l * 0.56, (b + v) / 2 - l * 0.48]], col);
      }
    }
    ctx.restore();
  }
  if (city === "los_angeles") {
    const far = ink("#3c5d87", "#142344"), front = ink("#193f67", "#091931");
    palm(203, 77, 0.46, -6, far);
    palm(304, 63, 0.5, 5, far);
    palm(358, 39, 0.76, -8, far);
    palm(341, 54, 0.88, -8, front);
    palm(318, 26, 1.03, 9, front);
    palm(289, 90, 0.45, -8, front);
    palm(178, 67, 0.77, -7, far);
  }
  for (const [x, y, f] of [[247, 22, 0.78], [230, 16, 0.58], [201, 34, 0.62]]) {
    const bird = ink("#46628a", "#ccdafa");
    curve([x - 5 * f, y - 1 * f], [x - f, y - f], [x, y + 2 * f], bird, 0.85);
    curve([x, y + 2 * f], [x + f, y - f], [x + 5 * f, y - 3 * f], bird, 0.85);
  }

  // 左侧渐隐，给各平台单独绘制的城市名和副标题留出空间。
  rect(0, 0, w, h, grad(0, 0, w, 0,
    [0, base],
    [0.32, base],
    [Math.min(0.59, edge / w + 0.05), base + "ee"],
    [Math.min(0.64, edge / w + 0.16), base + "87"],
    [Math.min(0.77, edge / w + 0.29), base + "00"],
  ));
  document.body.replaceChildren(canvas);
}

async function generate() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [id, [city, edge]] of cities.entries()) {
      for (const mode of ["light", "dark"]) {
        await page.evaluate(landscape, { city, seed: 7483 + id * 197, edge, dark: mode === "dark" });
        // 直接捕获不透明画布，省去 PNG 里多余的透明通道。
        await page.locator("canvas").screenshot({
          path: join(__dirname, "site-panel", city + "-" + mode + ".png"),
        });
      }
    }
  } catch (error) {
    throw new Error("生成站点面板背景失败", { cause: error });
  } finally {
    await browser.close();
  }
}

generate();
