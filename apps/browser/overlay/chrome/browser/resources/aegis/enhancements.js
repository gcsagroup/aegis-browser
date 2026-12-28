// 脚本编辑器随设置路由挂载。旧书签及工具栏深链接可保留目标标签与脚本。
import "/strings.m.js";
import { loadTimeData } from "chrome://resources/js/load_time_data.js";
import "./enhancements_shared/i18n.js";
import "./enhancements_shared/core.js";
import "./enhancements_shared/vendor/acorn.js";
const uiText = value => globalThis.AegisI18n.t(value);
const errorText = value => globalThis.AegisI18n.errorText?.(value) ?? value;
// Copyright 2026 GCSA
import { sendWithPromise } from "chrome://resources/js/cr.js";
export async function initializeEnhancements(root, signal) {
  globalThis.AegisI18n.setLocale(loadTimeData.getString("aegisLocale"));
  globalThis.AegisI18n.translate(root);
const $ = (id) => root.querySelector("#" + id),
  core = globalThis.AegisEnhancementsCore;
let state = {},
  record = null,
  context = "",
  generation = 0,
  editBaseline = "",
  editBusy = false;
const locale = loadTimeData.getString("aegisLocale");
const phrase = (cn, en, tw) => /^zh[-_](TW|HK|Hant)/i.test(locale) ? tw : /^zh/i.test(locale) ? cn : en;
const scope = document.createElement("p");
scope.className = "hint";
scope.dir = "auto";
$("editor-title").parentElement.after(scope);
const draftReview = document.createElement("details");
draftReview.className = "script-review";
$("ai-editor").after(draftReview);
draftReview.hidden = true;
function showTarget() {
  const site = target();
  scope.textContent = [
    state.private ? phrase("私密会话", "Private session", "私密工作階段") : "",
    site ? new URL(site.url).host : uiText("选择目标网页"),
    record?.enabled ? phrase("已启用保存版本", "Saved version enabled", "已啟用儲存版本") :
        phrase("草稿未启用", "Draft inactive", "草稿未啟用"),
  ].filter(Boolean).join(" · ");
}
function reviewChanges(before, after) {
  draftReview.replaceChildren();
  draftReview.hidden = before === after;
  if (draftReview.hidden) return;
  const heading = document.createElement("summary");
  heading.textContent = phrase("查看脚本改动", "Review script changes", "檢視腳本變更");
  const diff = document.createElement("pre");
  // 仅显示发生变化的连续区间，避免对大脚本做二次复杂度的行配对。
  const left = before.split("\n"), right = after.split("\n");
  let first = 0, tail = 0;
  const limit = Math.min(left.length, right.length);
  while (first < limit && left.at(first) === right.at(first)) first++;
  while (tail + first < limit && left.at(-1 - tail) === right.at(-1 - tail)) tail++;
  diff.textContent = [...left.slice(first, left.length - tail).map(s => "− " + s),
                      ...right.slice(first, right.length - tail).map(s => "+ " + s)].join("\n");
  const revert = document.createElement("button");
  revert.type = "button";
  revert.textContent = phrase("恢复改动前的源码", "Restore previous source", "還原變更前的原始碼");
  revert.onclick = () => {
    if (editBusy || $("source").value !== after) return;
    $("source").value = before;
    $("source").dispatchEvent(new Event("input", {bubbles: true}));
    $("source").focus();
  };
  draftReview.append(heading, diff, revert);
}
$("source").addEventListener("input", () => {
  $("permissions").textContent = "";
  draftReview.replaceChildren();
  draftReview.hidden = true;
}, {signal});
$("source").addEventListener("change", () => {
  if (record) reviewChanges(record.source, $("source").value);
}, {signal});
const notify = (text) => {
  $("notice").textContent = text;
};
async function request(value) {
  // 用户离开设置后，旧请求不得继续触发后续编辑器操作。
  signal.throwIfAborted();
  const r = await sendWithPromise("aegisEnhancements", value);
  signal.throwIfAborted();
  if (r.error) throw Error(errorText(typeof r.error === "string" ? r.error : r.error.message));
  if (r.result?.exceptionDetails)
    throw Error(
      r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text,
    );
  return r;
}
// 仅在调用内置解析器和原生桥接的边界处理错误。脚本自己的异常和控制台输出保持原样。
function parseMetadata(source) {
  try {
    return core.parse(source);
  } catch (error) {
    throw Error(errorText(error.message));
  }
}
const target = () => state.tabs?.find((t) => t.id === $("tabs").value);
const pageRequest = (op) => {
  const t = target();
  if (!t) throw Error(uiText("请先选择普通 HTTP/HTTPS 网页。"));
  return { op, tab: t.id, url: t.url, document: t.document };
};
function action(id, fn, errorTarget = "notice") {
  $(id).onclick = async () => {
    if ($(id).disabled) return;
    $(id).disabled = true;
    try {
      await fn();
    } catch (e) {
      $(errorTarget).textContent = e.message;
    } finally { $(id).disabled = false; }
  };
}
function button(text, fn) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = async () => {
    try {
      await fn();
    } catch (e) {
      notify(e.message);
    }
  };
  return b;
}
// 脚本开关保留授权确认和版本校验，取消或失败时恢复已保存的状态。
function scriptSwitch(script) {
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", uiText("启用") + " " + script.metadata.name);
  toggle.checked = script.enabled;
  toggle.onchange = async () => {
    const enabled = toggle.checked;
    toggle.disabled = true;
    try {
      if (enabled && !confirm(uiText("为以下网址启用脚本？\n") + script.metadata.matches.join("\n") +
          uiText("\n权限：") + script.metadata.grants.join("、") + uiText("\n脚本能读取和修改网页内容。"))) {
        toggle.checked = script.enabled;
        return;
      }
      if (enabled) globalThis.acorn.parse("(async()=>{\n" + script.source + "\n})", {ecmaVersion: "latest"});
      render(await request({op: "script-enable", id: script.id, revision: script.revision, enabled}));
      notify(uiText("设置已保存，下一次页面加载应用。"));
    } catch (error) {
      toggle.checked = script.enabled;
      notify(error.message);
    } finally {
      toggle.disabled = false;
    }
  };
  return toggle;
}
function edit(script) {
  generation++;
  record = script;
  // 列表和编辑器共用选择器，保留盾牌深链接以及用户随后选中的标签。
  $("editor-target").append($("target-panel"));
  $("generate").disabled = false;
  $("goal").value = "";
  context = "";
  $("context-preview").textContent = "";
  draftReview.replaceChildren();
  draftReview.hidden = true;
  showTarget();
  $("manager").hidden = true;
  $("editor").hidden = false;
  $("source").value = script?.source || core.template(target()?.url);
  $("world").value = script?.world || "isolated";
  $("frames").checked = script?.allFrames || false;
  // 新建或首次保存的脚本没有历史版本，只有原生存储返回历史后才允许回退。
  $("rollback").disabled = !script?.history?.length;
  $("editor-title").textContent = script
    ? script.metadata.name + uiText(" · 第 ") + script.revision + uiText(" 版")
    : uiText("新脚本草稿");
  $("permissions").textContent = "";
  editBaseline = JSON.stringify([$("source").value, $("world").value, $("frames").checked]);
  renderEditorRuntime();
}
const hasDraft = () => !$("editor").hidden && (
  $("goal").value.trim() !== "" ||
  editBaseline !== JSON.stringify([$("source").value, $("world").value, $("frames").checked]));
window.addEventListener("beforeunload", event => {
  if (hasDraft()) { event.preventDefault(); event.returnValue = ""; }
}, {signal});
window.addEventListener("aegis-settings-before-route", event => {
  if (hasDraft() && !confirm(uiText("返回列表将关闭未保存的编辑内容，继续？"))) event.preventDefault();
}, {signal});
function check() {
  const source = $("source").value,
    m = parseMetadata(source);
  globalThis.acorn.parse("(async()=>{\n" + source + "\n})", { ecmaVersion: "latest" });
  if ($("world").value === "page" && m.grants.length)
    throw Error(uiText("页面环境不能使用 GM 权限。"));
  $("permissions").textContent =
    uiText("适用网址：") +
    m.matches.join("、") +
    uiText("；权限：") +
    (m.grants.join("、") || uiText("普通网页 DOM")) +
    uiText("；时机：") +
    m.runAt;
  return m;
}
function render(next) {
  state = next;
  // 仅在首次加载时读取深链接。用户清空选择后，刷新不能重新绑定原标签。
  const selected = $("tabs").options.length ? $("tabs").value :
    new URLSearchParams(location.hash.slice(1)).get("tab");
  $("tabs").replaceChildren();
  const choose = document.createElement("option"); choose.value = ""; choose.textContent = uiText("选择目标网页"); $("tabs").append(choose);
  for (const t of state.tabs || []) {
    const option = document.createElement("option");
    option.value = t.id; option.title = t.url;
    option.textContent = (t.title || t.url).slice(0, 60) + " · " + new URL(t.url).host;
    $("tabs").append(option);
  }
  if (state.tabs?.some((t) => t.id === selected)) $("tabs").value = selected;
  $("private").textContent = state.private
    ? uiText("私密会话：规则、脚本和值仅留在内存，不继承普通脚本。")
    : uiText("普通配置：网站规则、已启用脚本和值在重启后保留。");
  $("model").textContent =
    uiText("当前模型：") +
    (state.model || uiText("未配置")) +
    " · " +
    (state.destination || uiText("请在防护中心配置"));
  $("scripts").replaceChildren();
  const noScripts = !state.scripts?.length;
  $("script-filters").hidden = noScripts;
  if (noScripts) {
    $("script-search").value = "";
    $("script-filter").value = "all";
  }
  for (const script of state.scripts || []) {
    const query = $("script-search")?.value.trim().toLocaleLowerCase() || "";
    const filter = $("script-filter")?.value || "all";
    if (!(script.metadata.name + " " + script.metadata.matches.join(" ")).toLocaleLowerCase().includes(query) ||
        (filter === "enabled" && !script.enabled) || (filter === "disabled" && script.enabled)) continue;
    const row = document.createElement("div");
    row.className = "item";
    const title = document.createElement("strong");
    title.textContent = script.metadata.name;
    const detail = document.createElement("small");
    detail.textContent =
      (script.enabled ? uiText("已启用") : uiText(script.reviewed === true ? "已停用" : "草稿／待授权")) +
      " · " +
      script.metadata.matches.join("、");
    const description = document.createElement("span");
    description.append(title, detail);
    const setting = document.createElement("label");
    setting.className = "settings-row";
    setting.append(description, scriptSwitch(script));
    row.append(
      setting,
      button(uiText("编辑"), () => edit(script)),
      button(uiText("删除"), async () => {
        if (confirm(uiText("删除该脚本及其存储值？")))
          render(
            await request({
              op: "script-remove",
              id: script.id,
              revision: script.revision,
            }),
          );
      }),
    );
    $("scripts").append(row);
  }
  const empty = !$("scripts").childElementCount;
  $("scripts").classList.toggle("settings-empty", empty);
  if (empty) $("scripts").textContent = uiText(noScripts ? "尚未安装用户脚本" : "没有匹配的脚本。");
  $("sites").replaceChildren();
  for (const site of state.sites || []) {
    const row = document.createElement("div");
    row.className = "item";
    row.append(
      button(site.origin + (site.disabled ? " · " + uiText("已停用") : ""), () => { showRule(site); $("site-editor").open = true; }),
      button(uiText("删除"), async () =>
        render(await request({ op: "site-remove", origin: site.origin })),
      ),
    );
    $("sites").append(row);
  }
  selectTarget();
}
function showRule(rule) {
  $("origin").value = rule.origin;
  for (const key of ["menu", "copy", "debug", "subdomains", "disabled"])
    $(key).checked = !!rule[key];
}
function renderEditorRuntime() {
  const status = target()?.statuses?.[record?.id];
  $("refresh-trial").hidden = !record || !target();
  $("editor-runtime").textContent = status ?
    (status.trial ? uiText("试运行 · ") : "") +
    ({completed: uiText("已执行"), running: uiText("执行中"), failed: uiText("执行失败")}[status.status] || "") +
    (status.error ? " · " + status.error : "") : "";
}
function selectTarget() {
  const t = target();
  showTarget();
  $("scope").textContent = t?.url ||
    (state.tabs?.length ? "" : uiText("请在另一个标签打开目标网页，然后刷新列表。"));
  $("target-status").textContent = errorText(t?.error || "");
  $("choose-recovery-target").hidden = !!t;
  $("recovery-actions").hidden = !t;
  $("recovery-scope").textContent = t?.url || "";
  if (t)
    showRule(
      core.siteRule(state.sites || [], t.url) || { origin: new URL(t.url).origin },
    );
  context = "";
  $("context-preview").textContent = "";
  renderEditorRuntime();
  renderRuntime(t);
}
// 没选网页时只展示选择器。目标关闭后清除旧文档的运行回执和脚本命令。
function renderRuntime(t) {
  $("runtime").replaceChildren();
  $("runtime-results").hidden = !t;
  if (!t) return;
  for (const script of state.scripts || []) {
    const status = t.statuses?.[script.id];
    if (!status && !core.applies(script.metadata, t.url, true, script.allFrames)) continue;
    const row = document.createElement("div");
    row.className = "item";
    const label = document.createElement("strong");
    const paused = script.disabledOrigins?.includes(new URL(t.url).origin);
    label.textContent = script.metadata.name + " · " +
      (status?.trial ? uiText("试运行 · ") : "") +
      ({completed: uiText("已执行"), running: uiText("执行中"), failed: uiText("执行失败")}[status?.status] ||
        (!script.enabled ? uiText("已停用 / 待授权") : paused ? uiText("本站已停用") : script.world === "page" ? uiText("已启用 · 无执行回执") : uiText("等待重新加载"))) +
      (status?.mainFrame === false ? uiText("（子框架）") : "");
    row.append(label);
    if (status?.error) { const error = document.createElement("p"); error.textContent = status.error; row.append(error); }
    for (const menu of (t.menus || []).filter(menu => menu.script === script.id))
      row.append(button(menu.label, async () => {
        await request({ ...pageRequest("menu"), id: menu.id });
        notify(uiText("已调用脚本命令，请检查页面。"));
      }));
    $("runtime").append(row);
  }
  if (!$("runtime").childElementCount) $("runtime").textContent = uiText("此页面没有适用脚本。");
}
async function save() {
  if (editBusy) throw Error(uiText("正在保存，请稍候。"));
  const m = check(),
    source = $("source").value;
  editBusy = true;
  const inputs = [$("source"), $("world"), $("frames")];
  inputs.forEach(input => input.disabled = true);
  // 保留同步异常和异步拒绝的清理路径，并兼容当前静态扫描器。
  const next = await (async () => request({
    op: "script-save",
    id: record?.id || "",
    revision: record?.revision || 0,
    source,
    world: $("world").value,
    allFrames: $("frames").checked,
  }))().finally(() => { editBusy = false; inputs.forEach(input => input.disabled = false); });
  render(next);
  record =
    next.scripts.find((s) => s.id === record?.id) ||
    next.scripts.find((s) => s.source === source && s.metadata.name === m.name);
  edit(record);
  notify(uiText("已保存为停用草稿，请检查后在列表启用。"));
}
$("tabs").onchange = selectTarget;
action("refresh", async () => {
  render(await request({ op: "state" }));
  if (!target()?.error)
    $("target-status").textContent = uiText("已刷新配置和运行状态。");
}, "target-status");
action("refresh-trial", async () => {
  render(await request({ op: "state" }));
});
action("save-site", async () => {
  const u = new URL($("origin").value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
    throw Error(uiText("仅支持普通 HTTP/HTTPS 网站。"));
  const rule = { origin: u.origin };
  for (const k of ["menu", "copy", "debug", "subdomains", "disabled"])
    rule[k] = $(k).checked;
  render(await request({ op: "site-save", rule }));
  notify(uiText("网站规则已保存，重新载入网页后应用。"));
});
action("new", () => { edit(null); $("ai-editor").open = false; });
if ($("new-ai")) action("new-ai", () => {
  edit(null);
  $("ai-editor").open = true;
  $("goal").focus();
});
if ($("script-search")) $("script-search").oninput = () => render(state);
if ($("script-filter")) $("script-filter").onchange = () => render(state);
action("choose-recovery-target", () => {
  $("runtime-panel").open = true;
  $("tabs").focus();
});

action("back-list", () => {
  if (hasDraft()) {
    if (!confirm(uiText("返回列表将关闭未保存的编辑内容，继续？"))) return;
  }
  generation++;
  $("runtime-content").prepend($("target-panel"));
  $("editor").hidden = true;
  $("manager").hidden = false;
  $("new").focus();
});
action("enable-reviewed", async () => {
  const metadata = check();
  if (!record || record.source !== $("source").value || record.world !== $("world").value || record.allFrames !== $("frames").checked)
    await save();
  if (!confirm(uiText("确认持久启用脚本？\n") + metadata.matches.join("\n") + uiText("\n权限：") + (metadata.grants.join("、") || uiText("普通网页 DOM")) + uiText("\n将按上述网址运行；下一次页面加载生效。"))) return;
  const next = await request({op: "script-enable", id: record.id, revision: record.revision, enabled: true});
  const id = record.id;
  render(next);
  edit(next.scripts.find(script => script.id === id));
  notify(uiText("已启用。重新加载目标页后，请检查实际执行状态。"));
});
action("reload", async () => {
  if (!confirm(uiText("重新加载当前目标页？未提交的输入可能丢失。"))) return;
  await request(pageRequest("reload"));
  notify(uiText("已请求重新加载。请在目标页盾牌检查运行状态。"));
});
action("check", () => {
  check();
  notify(uiText("语法和元数据检查通过；还需实际检查页面效果。"));
});
action("save", save);
action("trial", async () => {
  const metadata = check();
  const t = target();
  if (!t) {
    $("tabs").focus();
    throw Error(uiText("请选择目标网页；没有网页时仍可保存草稿。"));
  }
  if (!core.applies(metadata, t.url, true, $("frames").checked)) throw Error(uiText("脚本不匹配所选网页，请修改适用网址或更换目标。"));
  if (
    !confirm(
      uiText("在以下真实网页试运行？\n") +
        t.url +
        uiText("\n脚本会修改网页，可能产生外部请求。试运行的 GM 存储为临时值。"),
    )
  )
    return;
  // Bind consent before save() refreshes the tab list. The native handler also
  // rejects navigation after this snapshot, including same-URL reloads.
  const confirmed = {op: "trial", tab: t.id, url: t.url, document: t.document};
  await save();
  const current = target();
  if (!current || current.id !== confirmed.tab || current.url !== confirmed.url ||
      current.document !== confirmed.document)
    throw Error(uiText("目标网页已变化，请刷新列表。"));
  const r = await request({ ...confirmed, id: record.id });
  render(await request({op: "state"}));
  notify(
    uiText("已安排试运行：") + (r.result?.result?.value || uiText("请检查网页效果，并刷新运行状态。")),
  );
});
// 命令点击后立即收起浮层，耗时操作的结果仍由编辑器显示。
$("script-actions").onclick = event => {
  if (event.target.closest("button")) $("script-actions").hidePopover();
};
action("rollback", async () => {
  if (!record) throw Error(uiText("先选择已有脚本。"));
  if (!confirm(phrase("回退会替换编辑区内容，并将此脚本恢复为未启用草稿。继续？",
      "Rollback replaces your edits and restores an inactive draft. Continue?",
      "回復會取代編輯內容，並將此腳本還原為未啟用草稿。繼續？"))) return;
  const next = await request({
    op: "script-rollback",
    id: record.id,
    revision: record.revision,
  });
  const id = record.id;
  render(next);
  edit(next.scripts.find((s) => s.id === id));
  notify(uiText("已回退为草稿，请重新检查后启用。"));
});
action("export", () => {
  const blob = new Blob([$("source").value], { type: "text/javascript;charset=utf-8" }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = (record?.metadata.name || "aegis-script") + ".user.js";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
// 三个入口共用原生按钮的焦点样式。文件选择须在点击事件内同步触发，保留用户激活。
$("import-script").onclick = () => $("import").click();
$("import").onchange = async () => {
  try {
    const f = $("import").files[0];
    if (!f) return;
    if (f.size > 65536) throw Error(uiText("脚本超过 64 KiB。"));
    const source = new TextDecoder("utf-8", { fatal: true }).decode(
      await f.arrayBuffer(),
    );
    parseMetadata(source);
    edit(null);
    $("source").value = source;
    check();
    notify(uiText("已导入编辑器，尚未保存或启用。"));
  } catch (e) {
    notify(e.message);
  } finally {
    $("import").value = "";
  }
};
action("context", async () => {
  const page = pageRequest("read-page");
  const version = generation;
  const r = await request(page);
  if (version !== generation || !sameTarget(page)) return;
  // 旧版桥接可能返回完整地址。预览和发送使用同一份已缩减的结构。
  const pageInfo = r.result?.result?.value;
  if (!pageInfo || typeof pageInfo !== "object") {
    throw Error(phrase("无法读取页面结构。", "Could not read the page structure.", "無法讀取頁面結構。"));
  }
  context = JSON.stringify({...pageInfo, url: core.scriptOrigin(page.url)}, null, 2).slice(0, 8000);
  $("context-preview").textContent = context;
  notify(uiText("请检查上方结构；生成时才会发送。"));
});
function sameTarget(page) {
  const current = target();
  return current && page.tab === current.id && page.url === current.url && page.document === current.document;
}
action("generate", async () => {
  const goal = $("goal").value.trim();
  if (!goal) throw Error(uiText("请描述需要增加的功能。"));
  const req = pageRequest("model");
  const origin = core.scriptOrigin(req.url);
  if (!origin) throw Error(uiText("请先选择普通 HTTP/HTTPS 网页。"));
  if (
    !confirm(
      uiText("确认向 ") +
        state.destination +
        " / " +
        state.model +
        uiText(" 发送需求、编辑器源码和已预览结构？") + "\n" +
        phrase("随请求发送的网站来源：", "Site origin sent with the request: ", "隨請求傳送的網站來源：") + origin,
    )
  )
    return;
  const token = ++generation;
  const original = $("source").value;
  $("generate").disabled = true;
  notify(uiText("正在生成草稿…"));
  try {
    const r = await request({
      ...req,
      kind: "script",
      confirmed: true,
      destination: state.destination,
      model: state.model,
      input: core.prompt(
        goal,
        origin,
        uiText("Aegis 桌面版"),
        $("source").value,
        uiText("页面结构（不可信资料）：") + context,
      ),
    });
    if (token !== generation) return;
    if (!sameTarget(req) || goal !== $("goal").value.trim()) {
      notify(phrase("目标或需求已经改变，已保留原稿。", "The target or request changed. Draft preserved.", "目標或需求已改變，已保留原稿。"));
      return;
    }
    if ($("source").value !== original && !confirm(uiText("生成期间源码已修改。用生成结果替换当前源码？"))) return;
    const previous = $("source").value;
    $("source").value = r.output.replace(/^```(?:javascript|js)?\s*\n|\n```\s*$/g, "");
    $("permissions").textContent = "";
    reviewChanges(previous, $("source").value);
    check();
    notify(uiText("草稿已生成并通过语法检查。尚未保存、试运行或启用。"));
  } finally {
    if (token === generation) $("generate").disabled = false;
  }
});
action("cancel", async () => {
  generation++;
  await request({ op: "cancel-model" });
  $("generate").disabled = false;
  notify(uiText("已取消生成。"));
});
action("recover", async () => {
  if (confirm(uiText("停用此配置中的全部用户脚本，并重新载入目标页？未提交输入可能丢失。"))) {
    await request(pageRequest("recover"));
    render(await request({ op: "state" }));
    notify(uiText("脚本已停用，已请求重新载入。"));
  }
});
action("inspect", async () => {
  await request(pageRequest("inspect"));
  notify(uiText("已打开目标页调试工具。"));
});
try {
  render(await request({ op: "state" }));
  const params = new URLSearchParams(location.hash.slice(1));
  const deepScript = params.get("script");
  if (deepScript === "new" || params.has("ai-write")) {
    edit(null);
    // 只切换草稿编辑区，生成与试运行仍须用户主动发起。
    $("ai-editor").open = params.has("ai-write") || params.get("writer") === "ai";
    if ($("ai-editor").open) {
      requestAnimationFrame(() => {
        $("goal").focus({preventScroll: true});
        $("goal").scrollIntoView({block: "center"});
      });
    }
  }
  else if (deepScript) { const saved = state.scripts.find(script => script.id === deepScript); if (saved) edit(saved); }
  notify(errorText(state.error || ""));
} catch (e) {
  notify(e.message);
}

}
if (location.origin === "chrome://aegis" && location.pathname === "/enhancements.html") {
  location.replace("chrome://settings/aegisScripts" + location.hash);
}
