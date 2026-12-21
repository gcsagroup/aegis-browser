// Copyright 2026 GCSA
// 浏览器进程验收：真实文档注入、授权撤销与无特权 Markdown 渲染。
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/files/scoped_temp_dir.h"
#include "base/functional/callback_helpers.h"
#include "base/functional/bind.h"
#include "base/test/bind.h"
#include "base/test/run_until.h"
#include "base/test/test_future.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/file_preview.h"
#include "chrome/browser/aegis/enhancements/enhancement_store.h"
#include "chrome/browser/aegis/enhancements/enhancement_tab_helper.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/common/drop_data.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "content/public/test/test_devtools_protocol_client.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/dns/mock_host_resolver.h"
#include "net/base/filename_util.h"
#include "net/test/embedded_test_server/http_response.h"
#include "url/origin.h"

#include "base/threading/thread_restrictions.h"
#include "base/time/time.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/reload_type.h"
#include "content/public/test/test_navigation_observer.h"
#include "content/public/test/test_utils.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/base/window_open_disposition.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"

namespace aegis {
class EnhancementBrowserTest : public InProcessBrowserTest {
 protected:
  void SetUpCommandLine(base::CommandLine* command_line) override {
    command_line->AppendSwitch("site-per-process");
  }
  void SetUpOnMainThread() override {
    host_resolver()->AddRule("frame.test", "127.0.0.1");
    embedded_test_server()->RegisterRequestHandler(base::BindLambdaForTesting(
        [this](const net::test_server::HttpRequest& request)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response =
              std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_content_type("text/html");
          response->set_content(
              "<!doctype "
              "html><script>document.dispatchEvent(new "
              "Event('aegis-probe'));window.early=document.documentElement."
              "dataset."
              "early==='yes';window.addEventListener('contextmenu',e=>e."
              "preventDefault(),true)</script><h1>原文</h1><aside>侧栏</"
              "aside>");
          if (request.relative_url == "/frames")
            response->set_content(
                "<h1>框架验收</h1><iframe src='/frame'></iframe><iframe src='" +
                embedded_test_server()->GetURL("frame.test", "/frame").spec() +
                "'></iframe>");
          return response;
        }));
    ASSERT_TRUE(embedded_test_server()->Start());
    store_ = EnhancementStore::Get(browser()->GetProfile());
    ASSERT_TRUE(base::test::RunUntil([&] { return store_->ready(); }));
  }
  void TearDownOnMainThread() override {
    if (markdown_directory_.IsValid()) {
      base::ScopedAllowBlockingForTesting allow_blocking;
      EXPECT_TRUE(markdown_directory_.Delete());
    }
    // Profile 随浏览器关闭而销毁，测试夹具必须提前释放对其存储的引用。
    store_ = nullptr;
    InProcessBrowserTest::TearDownOnMainThread();
  }
  content::WebContents* contents() {
    return browser()->GetTabStripModel()->GetActiveWebContents();
  }
  std::string Mutate(base::DictValue request) {
    base::test::TestFuture<std::string> result;
    store_->Mutate(request, result.GetCallback());
    return result.Get();
  }
  std::string Save(std::string code,
                   std::string grants = "none",
                   std::string when = "document-end",
                   bool all_frames = false) {
    const auto source =
        "// ==UserScript==\n// @name 浏览器验收\n// @match "
        "http://127.0.0.1/*\n// @run-at " +
        when + "\n// @grant " + grants + "\n// ==/UserScript==\n" + code;
    EXPECT_EQ(Mutate(base::DictValue()
                         .Set("op", "script-save")
                         .Set("source", source)
                         .Set("world", "isolated")
                         .Set("allFrames", all_frames)),
              "");
    return EnhancementField(
        store_->state().FindList("scripts")->back().GetDict(), "id");
  }
  enum class DropTarget { kPage, kToolbar, kViewer };

  void DropLocalFile(const base::FilePath& path,
                     DropTarget target = DropTarget::kPage) {
    auto* frame = contents()->GetPrimaryMainFrame();
    if (target == DropTarget::kViewer) {
      frame = content::ChildFrameAt(frame, 0);
      ASSERT_TRUE(frame);
    }
    auto* widget = frame->GetRenderWidgetHost();
    const auto bounds = widget->GetView()->GetViewBounds();
    const gfx::PointF client(bounds.width() / 2,
                             target == DropTarget::kToolbar ? 18 : bounds.height() / 2);
    const gfx::PointF screen(bounds.x() + client.x(), bounds.y() + client.y());
    content::DropData data;
    data.operation = ui::mojom::DragOperation::kCopy;
    data.filenames.emplace_back(path, path.BaseName());
    widget->FilterDropData(&data);
    base::test::TestFuture<ui::mojom::DragOperation, bool> entered;
    widget->DragTargetDragEnter(data, client, screen,
        blink::DragOperationsMask::kDragOperationEvery, 0, entered.GetCallback());
    ASSERT_TRUE(entered.Wait());
    base::test::TestFuture<ui::mojom::DragOperation, bool> moved;
    widget->DragTargetDragOver(client, screen,
        blink::DragOperationsMask::kDragOperationEvery, 0, moved.GetCallback());
    ASSERT_TRUE(moved.Wait());
    widget->DragTargetDrop(data, client, screen, 0, base::DoNothing());
  }
  void ExpectMarkdownPreview() {
    ASSERT_TRUE(base::test::RunUntil([&] {
      return contents()->GetLastCommittedURL() ==
                 GURL("chrome://aegis/markdown.html") &&
             !contents()->IsLoading();
    }));
    auto* frame = content::ChildFrameAt(contents()->GetPrimaryMainFrame(), 0);
    ASSERT_NE(frame, nullptr);
    EXPECT_EQ(true, content::EvalJs(frame, R"JS(
      new Promise(resolve => {
        const check = () => {
          if (document.querySelector('#document h1')?.textContent === '首次打开')
            resolve(true);
          else requestAnimationFrame(check);
        };
        check();
      })
    )JS"));
    EXPECT_EQ("undefined", content::EvalJs(frame, "typeof window.unsafe"));
  }
  base::ScopedTempDir markdown_directory_;
  raw_ptr<EnhancementStore> store_ = nullptr;
};
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       EarlyRulesIsolationStorageAndRevocation) {
  const auto url = embedded_test_server()->GetURL("/page");
  ASSERT_EQ(
      Mutate(base::DictValue()
                 .Set("op", "site-save")
                 .Set("rule",
                      base::DictValue()
                          .Set("origin", url::Origin::Create(url).Serialize())
                          .Set("menu", true)
                          .Set("copy", true)
                          .Set("debug", true)
                          .Set("subdomains", false)
                          .Set("disabled", false))),
      "");
  auto early = Save(
      "document.addEventListener('aegis-probe',()=>document.documentElement."
      "dataset.early='yes');",
      "none", "document-start");
  ASSERT_EQ(Mutate(base::DictValue()
                       .Set("op", "script-enable")
                       .Set("id", early)
                       .Set("revision", 1)
                       .Set("enabled", true)),
            "");
  auto id = Save(
      "globalThis.secret='hidden';await GM.setValue('count',(await "
      "GM.getValue('count',0))+1);GM_registerMenuCommand('测试菜单',()=>"
      "document.body.dataset.menu='called');document.body.dataset.done='yes';",
      "GM.getValue\n// @grant GM.setValue\n// @grant GM_registerMenuCommand");
  ASSERT_EQ(Mutate(base::DictValue()
                       .Set("op", "script-enable")
                       .Set("id", id)
                       .Set("revision", 1)
                       .Set("enabled", true)),
            "");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return store_->Value(id, "count") == base::Value(1); }));
  EXPECT_EQ(true, content::EvalJs(contents(), "window.early"));
  EXPECT_EQ("undefined", content::EvalJs(contents(), "typeof window.secret"));
  EXPECT_EQ(true,
            content::EvalJs(contents(),
                            "window.dispatchEvent(new "
                            "MouseEvent('contextmenu',{cancelable:true}))"));
  EXPECT_EQ(42, content::EvalJs(contents(), "Function('return 42')()"));
  content::TestDevToolsProtocolClient debugger;
  debugger.AttachToWebContents(contents());
  debugger.SendCommandSync("Debugger.enable");
  debugger.SendCommandAsync(
      "Runtime.evaluate", base::DictValue().Set("expression", "debugger; 42"));
  auto pause = debugger.WaitForNotification("Debugger.paused", true);
  EXPECT_FALSE(pause.empty());
  debugger.SendCommandSync("Debugger.resume");
  debugger.DetachProtocolClient();
  auto* helper = EnhancementTabHelper::FromWebContents(contents());
  ASSERT_NE(helper, nullptr);
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return !helper->Snapshot().FindList("menus")->empty(); }));
  const auto menu = EnhancementField(
      helper->Snapshot().FindList("menus")->front().GetDict(), "id");
  base::test::TestFuture<base::DictValue> called;
  helper->RunMenu(menu, called.GetCallback());
  EXPECT_FALSE(called.Get().Find("error"));
  EXPECT_EQ("called",
            content::EvalJs(contents(), "document.body.dataset.menu"));
  ASSERT_EQ(Mutate(base::DictValue().Set("op", "disable-all")), "");
  base::test::TestFuture<base::DictValue> revoked;
  helper->RunMenu(menu, revoked.GetCallback());
  EXPECT_TRUE(revoked.Get().Find("error"));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  EXPECT_EQ("undefined",
            content::EvalJs(contents(), "typeof document.body.dataset.done"));
  EXPECT_EQ(store_->Value(id, "count"), base::Value(1));
}
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       TrialDoesNotPersistAndPrivateProfileStartsEmpty) {
  const auto id =
      Save("await GM.setValue('trial',42);document.body.dataset.trial='yes';",
           "GM.setValue");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), embedded_test_server()->GetURL("/page")));
  auto* helper = EnhancementTabHelper::FromWebContents(contents());
  base::test::TestFuture<base::DictValue> trial;
  helper->Trial(id, trial.GetCallback());
  EXPECT_FALSE(trial.Get().Find("error"));
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(contents(), "document.body.dataset.trial||''")
               .ExtractString() == "yes";
  }));
  EXPECT_FALSE(store_->Value(id, "trial"));
  EXPECT_EQ(store_->Script(id)->FindBool("enabled"), false);
  auto* private_store = EnhancementStore::Get(
      browser()->GetProfile()->GetPrimaryOTRProfile(true));
  EXPECT_TRUE(private_store->state().FindList("scripts")->empty());
}
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       CrossProcessFramesAreMatchedIndividually) {
  auto id = Save(
      "GM_registerMenuCommand(window===top?'主页面':'同源框架',()=>{});"
      "document.body.dataset.script='matched';",
      "GM_registerMenuCommand", "document-end", true);
  ASSERT_EQ(Mutate(base::DictValue()
                       .Set("op", "script-enable")
                       .Set("id", id)
                       .Set("revision", 1)
                       .Set("enabled", true)),
            "");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), embedded_test_server()->GetURL("/frames")));
  auto* main = contents()->GetPrimaryMainFrame();
  auto* same = content::ChildFrameAt(main, 0);
  auto* other = content::ChildFrameAt(main, 1);
  ASSERT_NE(same, nullptr);
  ASSERT_NE(other, nullptr);
  EXPECT_NE(main->GetProcess(), other->GetProcess());
  auto* helper = EnhancementTabHelper::FromWebContents(contents());
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return helper->Snapshot().FindList("menus")->size() == 2; }));
  EXPECT_EQ("matched", content::EvalJs(main, "document.body.dataset.script"));
  EXPECT_EQ("matched", content::EvalJs(same, "document.body.dataset.script"));
  EXPECT_EQ("undefined",
            content::EvalJs(other, "typeof document.body.dataset.script"));
  const auto menu = EnhancementField(
      helper->Snapshot().FindList("menus")->front().GetDict(), "id");
  ASSERT_EQ(Mutate(base::DictValue().Set("op", "disable-all")), "");
  base::test::TestFuture<base::DictValue> denied;
  helper->RunMenu(menu, denied.GetCallback());
  EXPECT_TRUE(denied.Get().Find("error"));
}
// 从实际响应识别原文；HTML 的文件名和查询参数都不能单独触发阅读入口。
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest, MarkdownReaderSourceResponses) {
  net::EmbeddedTestServer server;
  server.RegisterRequestHandler(base::BindLambdaForTesting(
      [](const net::test_server::HttpRequest& request)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        const std::string& path = request.relative_url;
        if (path.starts_with("/plain/"))
          response->set_content_type("text/plain");
        else if (path == "/raw")
          response->set_content_type("text/markdown");
        else if (path == "/legacy")
          response->set_content_type("text/markdown; charset=GBK");
        else if (path == "/alternate")
          response->set_content_type("text/x-markdown");
        else
          response->set_content_type("text/html");
        response->set_content(path == "/legacy" ? "# \xD6\xD0\xCE\xC4"
                                                : "# 中文");
        return response;
      }));
  ASSERT_TRUE(server.Start());
  for (const auto& [path, readable] : {
           std::pair{"/plain/README.MD?version=1", true},
           std::pair{"/plain/notes.markdown", true}, std::pair{"/raw", true},
           std::pair{"/alternate", true}, std::pair{"/legacy", true},
           std::pair{"/rendered/README.md", false},
           std::pair{"/plain/notes.txt?name=README.md", false}}) {
    SCOPED_TRACE(path);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server.GetURL(path)));
    auto* helper = EnhancementTabHelper::FromWebContents(contents());
    ASSERT_TRUE(helper);
    if (readable) {
      EXPECT_EQ("# 中文",
                content::EvalJs(contents(), "document.body.textContent"));
      ASSERT_TRUE(base::test::RunUntil(
          [&] { return helper->MarkdownReaderURL().is_valid(); }));
    } else {
      EXPECT_TRUE(helper->MarkdownReaderURL().is_empty());
    }
  }
}

// 使用真实文件和浏览器导航，不能仅向预览框架直接注入待渲染文本。
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       MarkdownFirstBrowserOpenRendersWithoutReload) {
  base::FilePath path;
  {
    base::ScopedAllowBlockingForTesting allow_blocking;
    ASSERT_TRUE(markdown_directory_.CreateUniqueTempDir());
    path = markdown_directory_.GetPath().AppendASCII("first.MARKDOWN");
    ASSERT_TRUE(base::WriteFile(path,
        "# 首次打开\n\n<script>window.unsafe=1</script>"));
  }
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), net::FilePathToFileURL(path)));
  ExpectMarkdownPreview();
}
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       MarkdownFirstLocalLinkRendersWithoutReload) {
  base::FilePath path;
  base::FilePath page;
  {
    base::ScopedAllowBlockingForTesting allow_blocking;
    ASSERT_TRUE(markdown_directory_.CreateUniqueTempDir());
    path = markdown_directory_.GetPath().AppendASCII("first.md");
    page = markdown_directory_.GetPath().AppendASCII("open.html");
    ASSERT_TRUE(base::WriteFile(path, "# 首次打开"));
    ASSERT_TRUE(base::WriteFile(page,
        "<!doctype html><a id='open' href='first.md'>打开</a>"));
  }
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), net::FilePathToFileURL(page)));
  ASSERT_TRUE(content::ExecJs(contents(), "document.querySelector('#open').click()"));
  ExpectMarkdownPreview();
  auto* helper = EnhancementTabHelper::FromWebContents(contents());
  ASSERT_TRUE(helper);
  EXPECT_TRUE(helper->TakeMarkdown().empty());
  ASSERT_TRUE(content::HistoryGoBack(contents()));
  EXPECT_EQ(net::FilePathToFileURL(page), contents()->GetLastCommittedURL());
  EXPECT_TRUE(helper->TakeMarkdown().empty());
  // 前进和刷新只恢复原预览，不重新读取已变化的本地文件。
  {
    base::ScopedAllowBlockingForTesting allow_blocking;
    ASSERT_TRUE(base::WriteFile(path, "# 文件已变化"));
  }
  ASSERT_TRUE(content::HistoryGoForward(contents()));
  ExpectMarkdownPreview();
  content::TestNavigationObserver reload(contents());
  contents()->GetController().Reload(content::ReloadType::NORMAL, false);
  reload.Wait();
  ExpectMarkdownPreview();
  // 手选另一份文档只在当前页面显示，不能让刷新再次显示上一份原文。
  EXPECT_EQ("second.md", content::EvalJs(contents(), R"JS(
    (async () => {
      const input = document.getElementById('file');
      const data = new DataTransfer();
      data.items.add(new File(['# 第二份'], 'second.md'));
      input.files = data.files;
      await input.onchange();
      return document.getElementById('document-title').textContent;
    })()
  )JS"));
  EXPECT_EQ("#file", content::EvalJs(contents(), "location.hash"));
  content::TestNavigationObserver after_switch(contents());
  contents()->GetController().Reload(content::ReloadType::NORMAL, false);
  after_switch.Wait();
  EXPECT_TRUE(helper->TakeMarkdown().empty());
  EXPECT_EQ(true, content::EvalJs(contents(), R"JS(
    !document.getElementById('start').hidden &&
        document.getElementById('workspace').hidden
  )JS"));
  ASSERT_TRUE(content::HistoryGoBack(contents()));
  EXPECT_EQ(net::FilePathToFileURL(page), contents()->GetLastCommittedURL());
}
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       MarkdownFirstFileDropRendersWithoutReload) {
  base::FilePath path;
  {
    base::ScopedAllowBlockingForTesting allow_blocking;
    ASSERT_TRUE(markdown_directory_.CreateUniqueTempDir());
    path = markdown_directory_.GetPath().AppendASCII("first.md");
    ASSERT_TRUE(base::WriteFile(path, "# 首次打开"));
  }
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), embedded_test_server()->GetURL("/page")));
  DropLocalFile(path);
  ExpectMarkdownPreview();
}
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest,
                       MarkdownUntrustedFrameRendersAndBlocksExecutableHTML) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), GURL("chrome://aegis/markdown.html")));
  auto* frame = content::ChildFrameAt(contents()->GetPrimaryMainFrame(), 0);
  ASSERT_NE(frame, nullptr);
  ASSERT_EQ(frame->GetLastCommittedURL(),
            GURL("chrome-untrusted://aegis-markdown/viewer.html"));
  EXPECT_EQ("undefined", content::EvalJs(frame, "typeof chrome.send"));
  EXPECT_EQ(
      true,
      content::EvalJs(
          frame,
          "AegisMarkdown.load({text:'# "
          "验收\\n\\n<script>window.unsafe=1</script>\\n\\n![外图](https://"
          "invalid.local/a.png)',title:'验收'})"));
  EXPECT_EQ("验收",
            content::EvalJs(
                frame, "document.querySelector('#document h1').textContent"));
  EXPECT_EQ(0,
            content::EvalJs(
                frame, "document.querySelectorAll('#document script').length"));
  EXPECT_EQ("undefined", content::EvalJs(frame, "typeof window.unsafe"));
  EXPECT_EQ("",
            content::EvalJs(
                frame,
                "document.querySelector('#document img').getAttribute('src')"));
  EXPECT_EQ(true, content::EvalJs(
                      frame, "AegisMarkdown.load({text:'# 长文\\n\\n' + "
                             "'x'.repeat(3 * 1024 * 1024) + "
                             "'\\n\\n## 末尾'})"));
  EXPECT_EQ("末尾", content::EvalJs(
                        frame, "document.querySelector('#document h2').textContent"));
  EXPECT_EQ(false, content::EvalJs(
                       frame, "AegisMarkdown.load({text:'é'.repeat(8 * 1024 * "
                              "1024) + 'x'})"));
  EXPECT_EQ(true, content::EvalJs(
                      frame, "document.getElementById('notice').textContent"
                             ".includes('16 MiB')"));
}

// Use the in-process browser test's trusted WebContents access. The production
// remote-CDP policy intentionally excludes chrome:// WebUI targets.
class EnhancementTrialConsentBrowserTest
    : public EnhancementBrowserTest,
      public testing::WithParamInterface<std::string> {
 protected:
  void CaptureEvidence(content::WebContents* page, const std::string& change) {
    const auto directory =
        base::CommandLine::ForCurrentProcess()->GetSwitchValuePath(
            "aegis-native-evidence-dir");
    if (directory.empty())
      return;
    ASSERT_EQ(true, content::EvalJs(page, R"JS(
      new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve(true))))
    )JS"));
    content::WaitForCopyableViewInWebContents(page);
    auto* view = page->GetRenderWidgetHostView();
    ASSERT_NE(view, nullptr);
    base::test::TestFuture<content::CopyFromSurfaceResult> capture;
    view->CopyFromSurface(
        gfx::Rect(), gfx::Size(), base::Seconds(10),
        capture.GetCallback<const content::CopyFromSurfaceResult&>());
    ASSERT_TRUE(capture.Wait());
    ASSERT_TRUE(capture.Get().has_value());
    const auto png = gfx::PNGCodec::EncodeBGRASkBitmap(
        capture.Get()->bitmap, /*discard_transparency=*/false);
    ASSERT_TRUE(png.has_value());
    const auto details =
        content::EvalJs(page, "JSON.stringify(window.__mac02.evidence)")
            .ExtractString();
    {
      base::ScopedAllowBlockingForTesting allow_blocking;
      ASSERT_TRUE(base::CreateDirectory(directory));
      ASSERT_TRUE(base::WriteFile(
          directory.AppendASCII("mac02-" + change + ".png"), *png));
      ASSERT_TRUE(base::WriteFile(
          directory.AppendASCII("mac02-" + change + ".json"), details + "\n"));
    }
  }
};

IN_PROC_BROWSER_TEST_P(EnhancementTrialConsentBrowserTest,
                       TrialConsentIsBoundAcrossAsyncSave) {
  const std::string change = GetParam();
  SCOPED_TRACE(change);
  ASSERT_TRUE(store_->state().FindList("scripts")->empty());
  const GURL a_url = embedded_test_server()->GetURL("/native-trial-a");
  const GURL b_url = embedded_test_server()->GetURL("/native-trial-b");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), a_url));
  auto* a = contents();
  auto* a_helper = EnhancementTabHelper::FromWebContents(a);
  ASSERT_NE(a_helper, nullptr);
  const std::string original_document =
      EnhancementField(a_helper->Snapshot(), "document");
  const std::string original_tab = EnhancementField(a_helper->Snapshot(), "id");
  ASSERT_FALSE(original_document.empty());
  ASSERT_FALSE(original_tab.empty());
  ASSERT_NE(ui_test_utils::NavigateToURLWithDisposition(
                browser(), b_url, WindowOpenDisposition::kNewForegroundTab,
                ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP),
            nullptr);
  auto* b = contents();
  ASSERT_NE(ui_test_utils::NavigateToURLWithDisposition(
                browser(), GURL("chrome://settings/aegisScripts"),
                WindowOpenDisposition::kNewForegroundTab,
                ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP),
            nullptr);
  auto* page = contents();
  const auto weak_page = page->GetWeakPtr();
  // A failed assertion must not leave beforeunload waiting during teardown.
  base::ScopedClosureRunner cleanup(base::BindLambdaForTesting([weak_page] {
    if (!weak_page)
      return;
    EXPECT_EQ(true, content::EvalJs(weak_page.get(), R"JS(
      (() => {
        window.confirm = () => true;
        window.__managerRoot?.querySelector('#back-list')?.click();
        return true;
      })()
    )JS"));
  }));

  const std::string source =
      "// ==UserScript==\n// @name Native trial consent\n"
      "// @match http://127.0.0.1/*\n// @run-at document-end\n"
      "// @grant none\n// ==/UserScript==\n"
      "document.documentElement.dataset.mac02Native='executed';";
  ASSERT_EQ("held",
            content::EvalJs(
                page, content::JsReplace(R"JS(
    (async () => {
      const waitFor = predicate => new Promise(resolve => {
        const check = () => predicate() ? resolve() : setTimeout(check, 10);
        check();
      });
      // 从实际设置窗口定位编辑器，保留浏览器设置的 Shadow DOM 封装。
      const findManager = root => {
        const manager = root.querySelector('settings-aegis-page[mode="scripts"]')?.shadowRoot;
        if (manager) return manager;
        for (const element of root.querySelectorAll('*')) {
          if (element.shadowRoot) {
            const found = findManager(element.shadowRoot);
            if (found) return found;
          }
        }
      };
      await waitFor(() => (window.__managerRoot = findManager(document)));
      await waitFor(() => [$1, $2].every(url =>
        [...window.__managerRoot.querySelectorAll('#tabs option')].some(o => o.title === url)));
      const tabs = window.__managerRoot.querySelector('#tabs');
      const options = [...tabs.options];
      window.__mac02 = {
        requests: [], responses: [], confirmations: [], held: null,
        a: options.find(o => o.title === $1).value,
        b: options.find(o => o.title === $2).value,
        source: $3, waitFor,
      };
      const state = window.__mac02;
      tabs.value = state.a;
      tabs.dispatchEvent(new Event('change'));
      window.__managerRoot.querySelector('#new').click();
      window.__managerRoot.querySelector('#source').value = state.source;
      const metadata = AegisEnhancementsCore.parse(state.source);
      if (![ $1, $2 ].every(url =>
          AegisEnhancementsCore.applies(metadata, url, true, false)))
        throw Error('Both real target documents must match the fixture');
      // Automate only the confirmation decision; retain the exact prompt.
      window.confirm = message => {
        state.confirmations.push(message);
        return true;
      };
      state.originalSend = chrome.send.bind(chrome);
      const originalResponse = cr.webUIResponse.bind(cr);
      cr.webUIResponse = (id, success, response) => {
        state.responses.push({id, success, response: structuredClone(response)});
        return originalResponse(id, success, response);
      };
      chrome.send = (name, args) => {
        if (name === 'aegisEnhancements') {
          state.requests.push(structuredClone(args[1]));
          if (args[1]?.op === 'script-save') {
            state.held = {name, args};
            return;
          }
        }
        return state.originalSend(name, args);
      };
      window.__managerRoot.querySelector('#trial').click();
      await waitFor(() => state.held !== null);
      if (state.confirmations.length !== 1 ||
          !state.confirmations[0].includes($1) ||
          state.requests.some(request => request.op === 'trial'))
        throw Error('Consent must precede the pending real native save');
      return 'held';
    })()
  )JS",
                                         a_url.spec(), b_url.spec(), source)));

  if (change == "selection") {
    ASSERT_EQ(true, content::EvalJs(page, R"JS(
      (() => {
        const tabs = window.__managerRoot.querySelector('#tabs');
        tabs.value = __mac02.b;
        tabs.dispatchEvent(new Event('change'));
        return true;
      })()
    )JS"));
  } else if (change == "navigation") {
    ASSERT_TRUE(content::NavigateToURL(
        a, embedded_test_server()->GetURL("/native-trial-next")));
    EXPECT_NE(original_document,
              EnhancementField(a_helper->Snapshot(), "document"));
  } else if (change == "same_url_document") {
    content::TestNavigationObserver reloaded(a);
    a->GetController().Reload(content::ReloadType::NORMAL,
                              /*check_for_repost=*/false);
    reloaded.Wait();
    ASSERT_TRUE(reloaded.last_navigation_succeeded());
    ASSERT_EQ(a_url, a->GetLastCommittedURL());
    EXPECT_NE(original_document,
              EnhancementField(a_helper->Snapshot(), "document"));
  } else if (change == "closed") {
    content::WebContentsDestroyedWatcher closed(a);
    browser()->GetTabStripModel()->CloseWebContents(a, /*close_types=*/0);
    closed.Wait();
    a = nullptr;
    a_helper = nullptr;
  }

  ASSERT_EQ("settled",
            content::EvalJs(
                page, content::JsReplace(R"JS(
    (async () => {
      const state = window.__mac02;
      const held = state.held;
      // This is a documented native-backend validation fault, not a fake reply.
      if ($1 === 'save_error')
        held.args[1].source = '';
      state.releasedSave = structuredClone(held.args[1]);
      state.originalSend(held.name, held.args);
      await state.waitFor(() => !window.__managerRoot.querySelector('#trial').disabled);
      const saved = state.responses.find(reply => reply.id === held.args[0]);
      if (!saved || saved.success !== true)
        throw Error('Missing successful native transport response');
      const nativeError = typeof saved.response.error === 'string'
        ? saved.response.error : saved.response.error?.message;
      const trials = state.requests.filter(request => request.op === 'trial');
      const notice = window.__managerRoot.querySelector('#notice').textContent;
      if ($1 === 'save_error') {
        if (nativeError !== '脚本元数据、网址或权限不受支持。' ||
            notice !== AegisI18n.t(nativeError) || trials.length !== 0)
          throw Error('Expected the injected native save validation failure');
      } else {
        if (nativeError || !saved.response.scripts?.some(script =>
            script.source === state.source && script.enabled === false))
          throw Error('The native draft save must succeed before target validation');
        if ($1 === 'unchanged') {
          if (trials.length !== 1 || trials[0].tab !== $2 ||
              trials[0].url !== $3 || trials[0].document !== $4)
            throw Error('Trial must retain the exact confirmed native document');
        } else if (trials.length !== 0 ||
            notice !== AegisI18n.t('目标网页已变化，请刷新列表。')) {
          throw Error('Expected a target-change rejection after successful saving');
        }
      }
      state.evidence = {
        change: $1, confirmations: state.confirmations,
        releasedSave: state.releasedSave, saveResponse: saved,
        requests: state.requests, notice,
        originalTab: $2, originalUrl: $3, originalDocument: $4,
        confirmationDecisionAutomated: true, nativeBackendTested: true,
      };
      return 'settled';
    })()
  )JS",
                                         change, original_tab, a_url.spec(),
                                         original_document)));

  if (change == "unchanged") {
    ASSERT_TRUE(base::test::RunUntil([&] {
      return content::EvalJs(
                 a, "document.documentElement.dataset.mac02Native || ''")
                 .ExtractString() == "executed";
    }));
  } else if (a) {
    EXPECT_EQ("", content::EvalJs(
                      a, "document.documentElement.dataset.mac02Native || ''"));
  }
  EXPECT_EQ("", content::EvalJs(
                    b, "document.documentElement.dataset.mac02Native || ''"));
  EXPECT_EQ(change == "save_error" ? 0u : 1u,
            store_->state().FindList("scripts")->size());
  CaptureEvidence(page, change);
}


#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest, LocalFilePreviewUsesUntrustedFrame) {
  base::ScopedTempDir directory;
  const base::ScopedAllowBlockingForTesting allow_blocking;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto path = directory.GetPath().AppendASCII("first.TXT");
  ASSERT_TRUE(base::WriteFile(path, "文件查看器的离线样本"));
  auto* tab = contents();
  content::NavigationController::LoadURLParams params(net::FilePathToFileURL(path));
  tab->GetController().LoadURLWithParams(params);
  ASSERT_TRUE(base::test::RunUntil([&] {
    auto* frame = content::ChildFrameAt(tab->GetPrimaryMainFrame(), 0);
    return tab->GetLastCommittedURL().GetWithoutRef() == GURL(kFilePreviewPage) &&
           frame && frame->GetLastCommittedURL() == GURL("chrome-untrusted://aegis-files/viewer.html");
  }));
  auto* frame = content::ChildFrameAt(tab->GetPrimaryMainFrame(), 0);
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(frame, "document.body.innerText.includes('文件查看器的离线样本')") == true;
  }));
  EXPECT_EQ("undefined", content::EvalJs(frame, "typeof window.chrome?.send"));
  EXPECT_FALSE(TakeFilePreview(*tab));
}

IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest, FileDropFromWebsiteAndPreviewKeepsSystemOriginal) {
  base::ScopedTempDir directory;
  const base::ScopedAllowBlockingForTesting allow_blocking;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto path = directory.GetPath().AppendASCII("dropped.pptx");
  ASSERT_TRUE(base::WriteFile(path, "presentation fallback"));
  for (DropTarget target :
       {DropTarget::kPage, DropTarget::kToolbar, DropTarget::kViewer}) {
    SCOPED_TRACE(static_cast<int>(target));
    const GURL source = target == DropTarget::kPage
                            ? embedded_test_server()->GetURL("/page")
                            : GURL(kFilePreviewPage);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), source));
    DropLocalFile(path, target);
    ASSERT_TRUE(base::test::RunUntil([&] {
      return contents()->GetLastCommittedURL().GetWithoutRef() == GURL(kFilePreviewPage) &&
             contents()->GetLastCommittedURL().has_ref() && !contents()->IsLoading();
    }));
    ASSERT_TRUE(base::test::RunUntil([&] {
      return content::EvalJs(contents(), "document.querySelector('#external')?.hidden === false") == true;
    }));
  }
}

// 即使 Chromium 将 Office MIME 分类为下载，也要在生成副本前打开查看页。
IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest, LocalOfficeFileOpensViewerInsteadOfDownloading) {
  base::ScopedTempDir directory;
  const base::ScopedAllowBlockingForTesting allow_blocking;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto path = directory.GetPath().AppendASCII("damaged.xlsx");
  ASSERT_TRUE(base::WriteFile(path, "invalid-office-payload"));
  auto* tab = contents();
  tab->GetController().LoadURLWithParams(content::NavigationController::LoadURLParams(
      net::FilePathToFileURL(path)));
  ASSERT_TRUE(base::test::RunUntil([&] {
    return tab->GetLastCommittedURL().GetWithoutRef() == GURL(kFilePreviewPage);
  }));
}

IN_PROC_BROWSER_TEST_F(EnhancementBrowserTest, FilePreviewGrantRequiresOwningTabAndDocument) {
  auto* tab = contents();
  base::ScopedTempDir directory;
  const base::ScopedAllowBlockingForTesting allow_blocking;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto path = directory.GetPath().AppendASCII("sample.xlsx");
  EXPECT_FALSE(PrepareFilePreview(*tab, path, "../sample.xlsx").is_valid());
  const GURL viewer = PrepareFilePreview(*tab, path, "sample.xlsx");
  ASSERT_TRUE(viewer.is_valid());
  EXPECT_FALSE(TakeFilePreview(*tab));
  std::unique_ptr<content::WebContents> other = content::WebContents::Create(
      content::WebContents::CreateParams(tab->GetBrowserContext()));
  EXPECT_FALSE(TakeFilePreview(*other));
  EXPECT_EQ(std::string::npos, viewer.spec().find("sample.xlsx"));
}
#endif

INSTANTIATE_TEST_SUITE_P(NativeTargets,
                         EnhancementTrialConsentBrowserTest,
                         testing::Values("unchanged",
                                         "selection",
                                         "navigation",
                                         "same_url_document",
                                         "closed",
                                         "save_error"),
                         [](const testing::TestParamInfo<std::string>& info) {
                           return info.param;
                         });

}  // namespace aegis
