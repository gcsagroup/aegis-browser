// Copyright 2026 GCSA

#include "chrome/browser/aegis/webpage_capture.h"

#include <algorithm>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/run_loop.h"
#include "base/test/run_until.h"
#include "base/test/scoped_feature_list.h"
#include "build/build_config.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/aegis/reading_translation.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/renderer_context_menu/render_view_context_menu_browsertest_util.h"
#include "chrome/browser/translate/chrome_translate_client.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toolbar/app_menu_model.h"
#include "chrome/browser/ui/ui_features.h"
#include "chrome/common/pref_names.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/prefs/pref_service.h"
#include "components/translate/core/browser/translate_manager.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "content/public/test/test_navigation_observer.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/gfx/geometry/point.h"
#include "url/gurl.h"

namespace aegis {

// Chromium 157 enables Actions by default; keep the legacy fallback working too.
class WebpageCaptureCommandBrowserTest
    : public InProcessBrowserTest,
      public testing::WithParamInterface<bool> {
 public:
  WebpageCaptureCommandBrowserTest() {
    EnablePixelOutput();
    features_.InitWithFeatureState(::features::kUseActionsForBrowserCommands,
                                   GetParam());
  }

  void SetUpOnMainThread() override {
    InProcessBrowserTest::SetUpOnMainThread();
    ASSERT_TRUE(embedded_test_server()->Start());
    ASSERT_TRUE(ui_test_utils::NavigateToURL(
        browser(), embedded_test_server()->GetURL("/title1.html")));
  }

 protected:
  void OpenImageRecognition(const char* label);

  content::WebContents* contents() {
    return browser()->GetTabStripModel()->GetActiveWebContents();
  }

 private:
  base::test::ScopedFeatureList features_;
};

// 两种命令模式都需要实际调用主菜单，避免只在旧命令控制器下可用。
IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       ReadingTranslationOpensForSourceTab) {
  content::WebContents* source = contents();
  const GURL original = source->GetLastCommittedURL();
  auto* tab = tabs::TabInterface::MaybeGetFromContents(source);
  ASSERT_TRUE(tab);
  AppMenuModel menu(nullptr, browser());
  menu.Init();
  ASSERT_TRUE(menu.GetIndexOfCommandId(kTranslateInReading).has_value());
  EXPECT_FALSE(menu.GetIndexOfCommandId(IDC_SHOW_TRANSLATE).has_value());
  ASSERT_TRUE(menu.IsCommandIdEnabled(kTranslateInReading));
  const int count = browser()->GetTabStripModel()->count();
  menu.ExecuteCommand(kTranslateInReading, 0);
  ASSERT_TRUE(base::test::RunUntil([&] {
#if BUILDFLAG(IS_WIN)
    auto* panel = SidePanelUI::From(tab->GetBrowserWindowInterface());
    if (!panel || panel->GetCurrentEntryId() != SidePanelEntryId::kAegisReading) {
      return false;
    }
#endif
    return !source->GetUserData(&PageTranslationRequests());
  }));
  EXPECT_EQ(source, contents());
  EXPECT_EQ(original, source->GetLastCommittedURL());
  EXPECT_EQ(count, browser()->GetTabStripModel()->count());
  EXPECT_TRUE(menu.IsCommandIdEnabled(kTranslateInReading));
}

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       PageContextMenuOffersOneTranslationEntry) {
  // 让 Chromium 有条件插入整页翻译，避免缺少密钥掩盖重复入口。
  translate::TranslateManager::SetIgnoreMissingKeyForTesting(true);
  base::ScopedClosureRunner reset(base::BindOnce(
      &translate::TranslateManager::SetIgnoreMissingKeyForTesting, false));
  auto* manager =
      ChromeTranslateClient::FromWebContents(contents())->GetTranslateManager();
  manager->GetLanguageState()->LanguageDetermined("fr", true);
  ASSERT_TRUE(manager->CanManuallyTranslate());
  ASSERT_TRUE(content::WaitForRenderFrameReady(contents()->GetPrimaryMainFrame()));
  ContextMenuWaiter menu;
  content::SimulateMouseClickAt(contents(), 0,
                                blink::WebMouseEvent::Button::kRight,
                                gfx::Point(40, 40));
  menu.WaitForMenuOpenAndClose();
  const auto& commands = menu.GetCapturedCommandIds();
  EXPECT_EQ(1, std::ranges::count(commands, kTranslateInReading));
  EXPECT_EQ(0, std::ranges::count(commands, IDC_CONTENT_CONTEXT_TRANSLATE));
}

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       InternalPageHasNoPageTranslationCommand) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("chrome://settings")));
  AppMenuModel menu(nullptr, browser());
  menu.Init();
  EXPECT_FALSE(menu.GetIndexOfCommandId(kTranslateInReading).has_value());
  EXPECT_FALSE(menu.GetIndexOfCommandId(IDC_SHOW_TRANSLATE).has_value());
}

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       AppMenuCommandOpensCapturedImage) {
  ASSERT_TRUE(CanCaptureWebpage(contents()));
  AppMenuModel menu(nullptr, browser());
  menu.Init();
  // An unmapped IDC is unsupported by CommandActionUpdater, even when the
  // legacy controller has a switch case and UpdateCommandEnabled call.
  ASSERT_TRUE(chrome::IsCommandEnabled(browser(), IDC_AEGIS_CAPTURE_FULL_PAGE));
  ASSERT_TRUE(menu.IsCommandIdEnabled(IDC_AEGIS_CAPTURE_FULL_PAGE));
  content::TestNavigationObserver navigation(contents());
  menu.ExecuteCommand(IDC_AEGIS_CAPTURE_FULL_PAGE, 0);
  navigation.Wait();
  ASSERT_EQ(GURL(kCapturePageUrl), contents()->GetLastCommittedURL());
  ASSERT_TRUE(content::WaitForLoadStop(contents()));
  // Prove that the command reached the real capture callback and produced PNG
  // pixels, rather than merely opening an empty/error preview page.
  EXPECT_TRUE(base::test::RunUntil([&]() {
    return content::EvalJs(contents(), R"JS(
      (() => {
        const image = document.getElementById('source');
        return !!image && image.src.startsWith('data:image/png;base64,') &&
            image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
      })()
    )JS").ExtractBool();
  }));
}

void WebpageCaptureCommandBrowserTest::OpenImageRecognition(const char* label) {
  // 通过真实图片的右键菜单进入，覆盖命令记录和渲染进程取图两个步骤。
  ASSERT_TRUE(content::ExecJs(contents(), content::JsReplace(R"JS(
    (async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 480, 120);
      ctx.fillStyle = 'black';
      ctx.font = 'bold 56px sans-serif';
      ctx.fillText($1, 24, 80);
      const img = new Image();
      img.src = canvas.toDataURL();
      await img.decode();
      document.body.replaceChildren(img);
    })()
  )JS", label)));
  ASSERT_TRUE(content::WaitForRenderFrameReady(contents()->GetPrimaryMainFrame()));
  content::TestNavigationObserver navigation(contents());
  {
    ContextMenuWaiter menu(IDC_CONTENT_CONTEXT_RECOGNIZE_IMAGE);
    content::SimulateMouseClickAt(contents(), 0,
                                  blink::WebMouseEvent::Button::kRight,
                                  gfx::Point(40, 40));
    menu.WaitForMenuOpenAndClose();
    ASSERT_TRUE(menu.params().has_image_contents);
    const auto& commands = menu.GetCapturedEnabledCommandIds();
    ASSERT_NE(std::ranges::find(commands, IDC_CONTENT_CONTEXT_RECOGNIZE_IMAGE),
              commands.end());
  }
  navigation.Wait();
  ASSERT_EQ(GURL(kCapturePageUrl), contents()->GetLastCommittedURL());
  ASSERT_TRUE(content::WaitForLoadStop(contents()));
  ASSERT_TRUE(base::test::RunUntil([&]() {
    return content::EvalJs(contents(), R"JS(
      (() => {
        const image = document.getElementById('source');
        return image?.naturalWidth === 480 && image.naturalHeight === 120 &&
            !document.getElementById('ocr').hidden;
      })()
    )JS").ExtractBool();
  }));
}

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       ImageMenuOpensRecognitionWithSelectedPixels) {
  OpenImageRecognition("AEGIS 123");
}

#if BUILDFLAG(IS_MAC)
IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       ImageMenuRecognizesDigitsWithVisionAndMixedOffline) {
  ASSERT_NO_FATAL_FAILURE(OpenImageRecognition("测试 測試 123"));
  // 识别结果在渲染进程内更新，不能靠浏览器主线程下次空闲来发现它。
  ASSERT_TRUE(content::ExecJs(contents(), R"JS(
    const picker = document.querySelector('#ocr-script');
    const text = document.querySelector('#text');
    const statusText = document.querySelector('#status');
    const events = [];
    window.addEventListener('message', e => {
      if (e.origin === 'chrome-untrusted://aegis-ocr') {
        events.push(e.data?.type);
      }
    });
    window.waitForOCR = async (stage, ready) => {
      const start = performance.now();
      while (!ready(picker, text, statusText)) {
        if (performance.now() - start > 35000) {
          throw new Error(JSON.stringify({
            stage, events, script: picker.value, hidden: picker.hidden,
            cleared: window.mixedSelectionClearedText, text: text.value,
            status: statusText.textContent, frames: window.frames.length,
            copyDisabled: document.querySelector('#copy-text').disabled
          }));
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return true;
    };
    void 0;
  )JS"));
  // 首次识别走 Vision。确认读到本图数字，且尚未显示离线字库。
  ASSERT_EQ(true, content::EvalJs(contents(), R"JS(
    waitForOCR('Vision', (picker, text, statusText) =>
        picker.hidden && text.value.includes('123') && !statusText.textContent)
  )JS"));
  content::SimulateMouseClickOrTapElementWithId(contents(), "local-retry");
  ASSERT_EQ(true, content::EvalJs(contents(), R"JS(
    waitForOCR('local-retry', picker => !picker.hidden)
  )JS"));

  // 通过下拉框的键盘首字选择触发真实 change。切换前重置按键前缀。
  auto choose = [&](const char* mode) {
    const int initial = content::EvalJs(contents(), content::JsReplace(R"JS(
      (() => {
        const picker = document.querySelector('#ocr-script');
        picker.blur();
        picker.focus();
        const option = picker.querySelector('option[value="' + $1 + '"]');
        return option.text.trim().charCodeAt(0);
      })()
    )JS", mode)).ExtractInt();
    content::SimulateKeyPress(contents(), ui::DomKey::FromCharacter(initial),
                              ui::DomCode::US_M, ui::VKEY_M, false, false,
                              false, false);
    ASSERT_EQ(true, content::EvalJs(contents(), content::JsReplace(R"JS(
      waitForOCR($1, picker => picker.value === $1)
    )JS", mode)));
  };
  // 英文界面初值已是混合，先选另一项，避免把首次识别结果当作复测。
  if (content::EvalJs(contents(), R"JS(
        document.querySelector('#ocr-script').value === 'mixed'
      )JS").ExtractBool()) {
    ASSERT_NO_FATAL_FAILURE(choose("traditional"));
  }
  ASSERT_TRUE(content::ExecJs(contents(), R"JS(
    document.querySelector('#ocr-script').addEventListener('change', e => {
      window.mixedSelectionClearedText = e.isTrusted &&
          e.target.value === 'mixed' && !document.querySelector('#text').value;
    }, {once: true});
  )JS"));
  ASSERT_NO_FATAL_FAILURE(choose("mixed"));
  ASSERT_EQ(true, content::EvalJs(contents(), R"JS(
    waitForOCR('mixed-result', (picker, text, statusText) =>
        window.mixedSelectionClearedText === true &&
        picker.value === 'mixed' && !statusText.textContent &&
        !document.querySelector('#copy-text').disabled &&
        text.value.includes('123'))
  )JS"));
}
#endif

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       PolicyChangeAfterMenuCreationBlocksCapture) {
  const GURL original = contents()->GetLastCommittedURL();
  AppMenuModel menu(nullptr, browser());
  menu.Init();
  ASSERT_TRUE(menu.IsCommandIdEnabled(IDC_AEGIS_CAPTURE_FULL_PAGE));
  browser()->GetProfile()->GetPrefs()->SetBoolean(::prefs::kDisableScreenshots,
                                                 true);
  ASSERT_FALSE(CanCaptureWebpage(contents()));
  menu.ExecuteCommand(IDC_AEGIS_CAPTURE_FULL_PAGE, 0);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(original, contents()->GetLastCommittedURL());
  EXPECT_TRUE(TakeCapturedWebpage(contents()).png.empty());
}

IN_PROC_BROWSER_TEST_P(WebpageCaptureCommandBrowserTest,
                       CommandDoesNotCaptureInternalPage) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("chrome://version/")));
  ASSERT_FALSE(CanCaptureWebpage(contents()));
  ASSERT_TRUE(chrome::ExecuteCommand(browser(), IDC_AEGIS_CAPTURE_FULL_PAGE));
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(GURL("chrome://version/"), contents()->GetLastCommittedURL());
  EXPECT_TRUE(TakeCapturedWebpage(contents()).png.empty());
}

INSTANTIATE_TEST_SUITE_P(ActionsAndLegacy,
                        WebpageCaptureCommandBrowserTest,
                        testing::Bool());

}  // namespace aegis
