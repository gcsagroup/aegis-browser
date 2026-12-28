// Copyright 2026 The GCSA Aegis Authors
// 验证真实 Win32 窗口的阶段与生命周期，不启动安装或写入用户注册表。
#include "chrome/installer/mini_installer/aegis_install_ui.h"

#include <commctrl.h>

#include <atomic>
#include <string>

#include "chrome/installer/util/util_constants.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace mini_installer {
static_assert(installer::EXISTING_VERSION_LAUNCHED == 3);

class AegisInstallUiTestPeer {
 public:
  static void SimulateWindowCreationFailure(AegisInstallUi& ui) {
    // Constructed silently: no worker or window exists. Exercise the same
    // interactive fallback reached when creating the production window fails.
    ui.interactive_ = true;
  }
};
namespace {
// 独立按 Windows 界面语言选取唯一预期，避免错用其他语言的文案也能通过。
struct ExpectedText {
  const wchar_t* simplified;
  const wchar_t* english;
  const wchar_t* traditional;

  const wchar_t* ForUser() const {
    const LANGID language = ::GetUserDefaultUILanguage();
    if (PRIMARYLANGID(language) != LANG_CHINESE)
      return english;
    switch (SUBLANGID(language)) {
      case SUBLANG_CHINESE_TRADITIONAL:
      case SUBLANG_CHINESE_HONGKONG:
      case SUBLANG_CHINESE_MACAU:
        return traditional;
      default:
        return simplified;
    }
  }
};

constexpr ExpectedText kSetupTitle{L"Aegis Browser 安装程序",
                                   L"Aegis Browser Setup",
                                   L"Aegis Browser 安裝程式"};
constexpr ExpectedText kInstalling{L"正在安装", L"Installing", L"正在安裝"};
constexpr ExpectedText kInstalled{L"安装完成", L"Installation complete",
                                  L"安裝完成"};
constexpr ExpectedText kManualLaunch{
    L"安装完成，请从桌面或开始菜单打开 Aegis Browser",
    L"Installed. Open Aegis Browser from the desktop or Start.",
    L"安裝完成，請從桌面或開始功能表開啟 Aegis Browser"};
constexpr ExpectedText kExistingVersion{L"已打开现有版本",
                                        L"Opened existing version.",
                                        L"已開啟現有版本"};
constexpr ExpectedText kNoInstall{L"本次未执行安装",
                                  L"No installation performed.",
                                  L"本次未執行安裝"};
constexpr ExpectedText kInstallError{L"安装未完成（错误代码：31）",
                                     L"Installation failed (error 31)",
                                     L"安裝未完成（錯誤碼 31）"};
constexpr ExpectedText kMaxInstallError{L"安装未完成（错误代码：4294967295）",
                                        L"Installation failed (error 4294967295)",
                                        L"安裝未完成（錯誤碼 4294967295）"};
constexpr ExpectedText kPreparingUninstall{
    L"正在准备卸载", L"Preparing to uninstall", L"正在準備解除安裝"};
constexpr ExpectedText kRemovingRegistration{
    L"正在移除快捷方式和注册信息", L"Removing shortcuts and registration",
    L"正在移除捷徑與登錄資訊"};
constexpr ExpectedText kRemovingFiles{L"正在删除程序文件",
                                      L"Removing application files",
                                      L"正在刪除程式檔案"};
constexpr ExpectedText kClearingData{L"正在清理浏览数据",
                                     L"Clearing browsing data",
                                     L"正在清除瀏覽資料"};
constexpr ExpectedText kFinishingUninstall{
    L"正在完成卸载", L"Finishing uninstall", L"正在完成解除安裝"};
constexpr ExpectedText kUninstalled{L"卸载完成", L"Uninstall complete",
                                    L"解除安裝完成"};
constexpr ExpectedText kRestartRequired{L"请重启 Windows 以完成卸载",
                                        L"Restart Windows to finish uninstalling",
                                        L"請重新啟動 Windows 以完成解除安裝"};
constexpr ExpectedText kUninstallError{L"卸载未完成（错误代码：3）",
                                       L"Uninstall failed (error 3)",
                                       L"解除安裝未完成（錯誤碼 3）"};

// 确认页的四段文字由调用方提供，后续阶段由安装器自行选择。
AegisInstallUi::UninstallPrompt TestUninstallPrompt() {
  constexpr ExpectedText question{L"确认卸载？", L"Uninstall Aegis Browser?",
                                  L"確認解除安裝？"};
  constexpr ExpectedText data{L"删除浏览数据", L"Delete browsing data",
                              L"刪除瀏覽資料"};
  constexpr ExpectedText accept{L"卸载", L"Uninstall", L"解除安裝"};
  constexpr ExpectedText cancel{L"取消", L"Cancel", L"取消"};
  return {question.ForUser(), data.ForUser(), accept.ForUser(),
          cancel.ForUser()};
}

HWND OwnWindow() {
  // 允许桌面存在其他安装预览；只读取当前测试进程的窗口，避免干扰用户。
  HWND window = nullptr;
  while ((window = ::FindWindowEx(nullptr, window, L"GCSAAegisInstallProgress",
                                  nullptr))) {
    DWORD pid = 0;
    ::GetWindowThreadProcessId(window, &pid);
    if (pid == ::GetCurrentProcessId())
      return window;
  }
  return nullptr;
}

bool WaitForText(HWND window, const wchar_t* expected) {
  for (int attempt = 0; attempt < 100; ++attempt) {
    for (HWND child = ::GetWindow(window, GW_CHILD); child;
         child = ::GetWindow(child, GW_HWNDNEXT)) {
      wchar_t text[256] = {};
      ::GetWindowText(child, text, sizeof(text) / sizeof(text[0]));
      if (std::wstring(text).find(expected) != std::wstring::npos)
        return true;
    }
    ::Sleep(25);
  }
  return false;
}

// 验证各 DPI 下的真实控件与单行最大错误码提示可完整容纳。
void ExpectReadableLayout(HWND window) {
  RECT client = {};
  ASSERT_TRUE(::GetClientRect(window, &client));
  for (HWND child = ::GetWindow(window, GW_CHILD); child;
       child = ::GetWindow(child, GW_HWNDNEXT)) {
    RECT bounds = {};
    ::GetWindowRect(child, &bounds);
    ::MapWindowPoints(nullptr, window, reinterpret_cast<POINT*>(&bounds), 2);
    EXPECT_GE(bounds.left, 0);
    EXPECT_GE(bounds.top, 0);
    EXPECT_LE(bounds.right, client.right);
    EXPECT_LE(bounds.bottom, client.bottom);
    wchar_t name[32] = {};
    ::GetClassName(child, name, 32);
    if (std::wstring(name) != L"Static" ||
        (::GetWindowLongPtr(child, GWL_STYLE) & SS_TYPEMASK) == SS_ICON)
      continue;
    wchar_t text[256] = {};
    ::GetWindowText(child, text, 256);
    HDC dc = ::GetDC(child);
    HGDIOBJ previous = ::SelectObject(
        dc, reinterpret_cast<HFONT>(::SendMessage(child, WM_GETFONT, 0, 0)));
    RECT measured = {0, 0, bounds.right - bounds.left, 0};
    ::DrawText(dc, text, -1, &measured,
               DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX | DT_CENTER);
    EXPECT_LE(measured.bottom, bounds.bottom - bounds.top);
    EXPECT_LE(measured.right, bounds.right - bounds.left);
    ::SelectObject(dc, previous);
    ::ReleaseDC(child, dc);
  }
}
// 消息观察器只记录本测试窗口；原子字段允许 UI 线程与断言线程安全通信。
std::atomic<HWND> observed_parent = nullptr;
std::atomic<HWND> observed_brand = nullptr;
std::atomic<int> unrelated_paints = 0;
LRESULT CALLBACK ObservePaint(int code, WPARAM wparam, LPARAM lparam) {
  if (code >= 0) {
    const auto& message = *reinterpret_cast<const CWPSTRUCT*>(lparam);
    if ((message.hwnd == observed_parent.load() &&
         message.message == WM_ERASEBKGND) ||
        (message.hwnd == observed_brand.load() && message.message == WM_PAINT))
      ++unrelated_paints;
  }
  return ::CallNextHookEx(nullptr, code, wparam, lparam);
}
}  // namespace

TEST(AegisInstallUiTest, SilentDoesNotCreateWindow) {
  AegisInstallUi ui(false);
  ui.Installing();
  ui.Finish(0);
  EXPECT_EQ(nullptr, OwnWindow());
}

TEST(AegisInstallUiTest, SuccessShowsStagesAndClosesAutomatically) {
  {
    AegisInstallUi ui(true);
    HWND window = OwnWindow();
    EXPECT_TRUE(window);
    EXPECT_TRUE(WaitForText(window, kInstalling.ForUser()));
    ::SendMessage(window, WM_CLOSE, 0, 0);
    EXPECT_TRUE(::IsWindow(window));  // 安装提交期间关闭窗口不能中断文件写入。
    ui.Installing();
    EXPECT_TRUE(WaitForText(window, kInstalling.ForUser()));
    HWND progress = ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr);
    EXPECT_TRUE(::IsWindowVisible(progress));
    EXPECT_EQ(0, ::GetWindowLongPtr(progress, GWL_STYLE) & PBS_MARQUEE);
    EXPECT_FALSE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
    ui.Finish(0);
    EXPECT_TRUE(WaitForText(window, kInstalled.ForUser()));
    EXPECT_EQ(100, ::SendMessage(progress, PBM_GETPOS, 0, 0));
  }
  EXPECT_EQ(nullptr, OwnWindow());
}

// 同一 HWND 贯穿确认、清理与结果；默认保留资料，只有主动勾选才删除。
TEST(AegisInstallUiTest, OneWindowFromConsentThroughResult) {
  const auto prompt = TestUninstallPrompt();
  for (bool erase : {false, true}) {
    AegisInstallUi ui(true, AegisInstallUi::Operation::kUninstall, 101,
                      &prompt);
    HWND window = OwnWindow();
    EXPECT_TRUE(WaitForText(window, prompt.question));
    HWND checkbox = ::FindWindowEx(window, nullptr, L"Button", prompt.data);
    HWND accept = ::FindWindowEx(window, nullptr, L"Button", prompt.accept);
    HWND progress = ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr);
    GUITHREADINFO gui{sizeof(gui)};
    EXPECT_TRUE(
        ::GetGUIThreadInfo(::GetWindowThreadProcessId(window, nullptr), &gui));
    EXPECT_NE(accept, gui.hwndFocus);
    EXPECT_NE(::GetDlgItem(window, IDCANCEL), gui.hwndFocus);
    EXPECT_FALSE(::IsWindowVisible(progress));
    EXPECT_EQ(BST_UNCHECKED, ::SendMessage(checkbox, BM_GETCHECK, 0, 0));
    ::SendMessage(window, WM_COMMAND, IDOK, 0);
    EXPECT_TRUE(::IsWindowVisible(accept));
    if (erase)
      ::SendMessage(checkbox, BM_CLICK, 0, 0);
    ::SendMessage(accept, BM_CLICK, 0, 0);
    EXPECT_EQ(erase ? AegisInstallUi::Choice::kDeleteData
                    : AegisInstallUi::Choice::kKeepData,
              ui.WaitForUninstallChoice());
    EXPECT_TRUE(WaitForText(window, kPreparingUninstall.ForUser()));
    EXPECT_FALSE(::IsWindowVisible(checkbox));
    EXPECT_TRUE(::IsWindowVisible(progress));
    ui.UpdateUninstallStage(aegis_installer::UninstallStage::kFiles);
    EXPECT_TRUE(WaitForText(window, kRemovingFiles.ForUser()));
    ui.Finish(0);
    EXPECT_TRUE(WaitForText(window, kUninstalled.ForUser()));
    EXPECT_EQ(window, OwnWindow());
    EXPECT_EQ(100, ::SendMessage(progress, PBM_GETPOS, 0, 0));
  }
}

TEST(AegisInstallUiTest, DismissalNeverAuthorizesRemoval) {
  const auto prompt = TestUninstallPrompt();
  for (bool cancel_button : {true, false}) {
    AegisInstallUi ui(true, AegisInstallUi::Operation::kUninstall, 101,
                      &prompt);
    HWND window = OwnWindow();
    if (cancel_button)
      ::SendMessage(::GetDlgItem(window, IDCANCEL), BM_CLICK, 0, 0);
    else
      ::SendMessage(window, WM_CLOSE, 0, 0);
    EXPECT_EQ(AegisInstallUi::Choice::kCancel, ui.WaitForUninstallChoice());
  }
}

TEST(AegisInstallUiTest, ManualLaunchKeepsSuccessVisibleAtFullProgress) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  ui.RequireManualLaunch();
  ui.Finish(0);
  EXPECT_TRUE(WaitForText(window, kManualLaunch.ForUser()));
  EXPECT_EQ(100, ::SendMessage(
                     ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr),
                     PBM_GETPOS, 0, 0));
  EXPECT_TRUE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
  ::SendMessage(window, WM_CLOSE, 0, 0);
}

TEST(AegisInstallUiTest, UninstallAdvancesWithWorkAndCompletes) {
  using Stage = aegis_installer::UninstallStage;
  AegisInstallUi ui(true, AegisInstallUi::Operation::kUninstall, 101);
  HWND window = OwnWindow();
  EXPECT_TRUE(WaitForText(window, kPreparingUninstall.ForUser()));
  HWND bar = ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr);
  // 保留资料时可跳过资料阶段；迟到的阶段不能覆盖收尾或成功结果。
  ui.UpdateUninstallStage(Stage::kRegistration);
  EXPECT_TRUE(WaitForText(window, kRemovingRegistration.ForUser()));
  ui.UpdateUninstallStage(Stage::kFiles);
  EXPECT_TRUE(WaitForText(window, kRemovingFiles.ForUser()));
  ui.UpdateUninstallStage(Stage::kFinishing);
  EXPECT_TRUE(WaitForText(window, kFinishingUninstall.ForUser()));
  ui.UpdateUninstallStage(Stage::kProfile);
  ::SendMessage(window, WM_CLOSE, 0, 0);
  EXPECT_TRUE(::IsWindow(window));
  EXPECT_LT(::SendMessage(bar, PBM_GETPOS, 0, 0), 100);
  ui.Finish(0);
  EXPECT_TRUE(WaitForText(window, kUninstalled.ForUser()));
  EXPECT_EQ(100, ::SendMessage(bar, PBM_GETPOS, 0, 0));
}

TEST(AegisInstallUiTest, UninstallKeepsRebootAndErrorResultsReadable) {
  // 需要重启和实际失败均等待用户关闭；现有版本的安装专用退出码不能掩盖卸载错误。
  for (bool reboot : {true, false}) {
    AegisInstallUi ui(true, AegisInstallUi::Operation::kUninstall, 101);
    HWND window = OwnWindow();
    ui.UpdateUninstallStage(aegis_installer::UninstallStage::kProfile);
    EXPECT_TRUE(WaitForText(window, kClearingData.ForUser()));
    ui.Finish(reboot ? 0 : 3, reboot);
    EXPECT_TRUE(WaitForText(
        window, (reboot ? kRestartRequired : kUninstallError).ForUser()));
    EXPECT_TRUE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
    ::SendMessage(window, WM_CLOSE, 0, 0);
  }
}

TEST(AegisInstallUiTest, ExistingVersionShowsInformationAndClosesAutomatically) {
  {
    AegisInstallUi ui(true);
    HWND window = OwnWindow();
    EXPECT_TRUE(window);
    ui.Finish(3);
    EXPECT_TRUE(WaitForText(window, kExistingVersion.ForUser()));
    EXPECT_TRUE(WaitForText(window, kNoInstall.ForUser()));
    HWND progress = ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr);
    EXPECT_FALSE(::IsWindowVisible(progress));
    EXPECT_LT(::SendMessage(progress, PBM_GETPOS, 0, 0), 100);
    ExpectReadableLayout(window);
    ui.UpdateProgress({aegis_installer::Phase::kFinishing, 99});
    ::SendMessage(window, WM_NULL, 0, 0);
    EXPECT_TRUE(WaitForText(window, kNoInstall.ForUser()));
    EXPECT_FALSE(::IsWindowVisible(progress));
    EXPECT_FALSE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
    for (int attempt = 0; attempt < 120 && ::IsWindow(window); ++attempt)
      ::Sleep(25);
    EXPECT_FALSE(::IsWindow(window));
    // 回归为错误页时也关闭窗口，避免析构等待阻塞整个测试进程。
    if (::IsWindow(window))
      ::SendMessage(window, WM_CLOSE, 0, 0);
  }
  EXPECT_EQ(nullptr, OwnWindow());
}

TEST(AegisInstallUiTest, ExistingVersionWithoutWindowDoesNotShowError) {
  AegisInstallUi ui(false);
  AegisInstallUiTestPeer::SimulateWindowCreationFailure(ui);
  // A regressed MessageBox pumps this thread's timers. Dismiss it so the
  // regression fails promptly instead of leaving the suite blocked on a dialog.
  static bool dismissed_error = false;
  dismissed_error = false;
  const UINT_PTR timer = ::SetTimer(nullptr, 0, 100,
      [](HWND, UINT, UINT_PTR, DWORD) {
        HWND dialog = ::FindWindow(L"#32770", kSetupTitle.ForUser());
        DWORD pid = 0;
        const DWORD thread = ::GetWindowThreadProcessId(dialog, &pid);
        if (pid == ::GetCurrentProcessId() &&
            thread == ::GetCurrentThreadId()) {
          dismissed_error = true;
          ::EndDialog(dialog, IDCANCEL);
        }
      });
  ASSERT_NE(0u, timer);
  ui.Finish(3);
  ::KillTimer(nullptr, timer);
  EXPECT_FALSE(dismissed_error);
}

TEST(AegisInstallUiTest, FailureRemainsUntilAcknowledged) {
  {
    AegisInstallUi ui(true);
    HWND window = OwnWindow();
    ui.Finish(31);
    EXPECT_TRUE(WaitForText(window, kInstallError.ForUser()));
    EXPECT_FALSE(::IsWindowVisible(
        ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr)));
    EXPECT_TRUE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
    ::Sleep(1800);  // 超过成功页收起时间，失败仍应可读。
    EXPECT_TRUE(::IsWindow(window));
    ::SendMessage(window, WM_CLOSE, 0, 0);
  }
  EXPECT_EQ(nullptr, OwnWindow());
}

TEST(AegisInstallUiTest, FailureRemainsReadableAcrossDpiChanges) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  ui.Finish(MAXDWORD);
  EXPECT_TRUE(WaitForText(window, kMaxInstallError.ForUser()));
  // 只给本测试窗口发送跨屏 DPI 消息，不修改用户显示设置。
  auto previous_context = ::SetThreadDpiAwarenessContext(
      DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  for (UINT dpi : {96U, 120U, 144U, 192U, 96U}) {
    RECT bounds = {0, 0, ::MulDiv(640, dpi, 96), ::MulDiv(400, dpi, 96)};
    ::SendMessage(window, WM_DPICHANGED, MAKELONG(dpi, dpi),
                  reinterpret_cast<LPARAM>(&bounds));
    ExpectReadableLayout(window);
  }
  ::SetThreadDpiAwarenessContext(previous_context);
  ::SendMessage(window, WM_COMMAND, IDOK, 0);
}

TEST(AegisInstallUiTest, TerminalStateIgnoresLateInstallingMessage) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  ui.Finish(31);
  EXPECT_TRUE(WaitForText(window, kInstallError.ForUser()));
  // 安装线程迟到的阶段消息不能覆盖失败结果或重新启动动画。
  ui.Installing();
  EXPECT_FALSE(WaitForText(window, kInstalling.ForUser()));
  EXPECT_TRUE(WaitForText(window, kInstallError.ForUser()));
  ::SendMessage(window, WM_COMMAND, IDOK, 0);
}
TEST(AegisInstallUiTest, OverallProgressDoesNotRestartWhenStageChanges) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  HWND progress = ::FindWindowEx(window, nullptr, PROGRESS_CLASS, nullptr);
  ui.Installing();  // 通用启动通知不能抢占后续真实解压阶段的预算。
  ui.UpdateProgress({aegis_installer::Phase::kDecompressing, 50});
  auto reaches = [&](int minimum) {
    for (int i = 0; i != 100; ++i) {
      if (::SendMessage(progress, PBM_GETPOS, 0, 0) >= minimum)
        return true;
      ::Sleep(25);
    }
    return false;
  };
  EXPECT_TRUE(reaches(30));
  EXPECT_LT(::SendMessage(progress, PBM_GETPOS, 0, 0), 60);
  EXPECT_TRUE(WaitForText(window, kInstalling.ForUser()));
  EXPECT_EQ(0, ::GetWindowLongPtr(progress, GWL_STYLE) & PBS_MARQUEE);
  // 阶段内 0% 进入整体下一段，不得将用户看到的进度清零。
  ui.UpdateProgress({aegis_installer::Phase::kUnpacking, 0});
  EXPECT_TRUE(reaches(59));
  ui.UpdateProgress({aegis_installer::Phase::kInstalling, 0});
  EXPECT_TRUE(reaches(77));
  ui.UpdateProgress({aegis_installer::Phase::kPreparing, -1});
  ui.UpdateProgress({aegis_installer::Phase::kFinishing, 100});
  ::Sleep(100);
  EXPECT_GE(::SendMessage(progress, PBM_GETPOS, 0, 0), 77);
  EXPECT_LT(::SendMessage(progress, PBM_GETPOS, 0, 0), 100);
  ui.Finish(0);
  EXPECT_TRUE(WaitForText(window, kInstalled.ForUser()));
  ::SendMessage(window, WM_CLOSE, 0, 0);
}

TEST(AegisInstallUiTest, FramelessWindowKeepsDraggingWithoutWindowButtons) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  wchar_t title[256] = {};
  ::GetWindowText(window, title, 256);
  EXPECT_STREQ(kSetupTitle.ForUser(), title);
  EXPECT_NE(nullptr,
            ::FindWindowEx(window, nullptr, L"Static", L"Aegis Browser"));
  EXPECT_EQ(0, ::GetWindowLongPtr(window, GWL_STYLE) & WS_CAPTION);
  EXPECT_EQ(0, ::GetWindowLongPtr(window, GWL_STYLE) & WS_THICKFRAME);
  EXPECT_EQ(0, ::GetWindowLongPtr(window, GWL_STYLE) & WS_BORDER);
  EXPECT_EQ(0, ::GetWindowLongPtr(window, GWL_STYLE) & WS_MINIMIZEBOX);
  EXPECT_EQ(nullptr, ::GetDlgItem(window, 100));
  EXPECT_FALSE(::IsWindowVisible(::GetDlgItem(window, IDOK)));
  int text_count = 0;
  for (HWND child = ::GetWindow(window, GW_CHILD); child;
       child = ::GetWindow(child, GW_HWNDNEXT)) {
    wchar_t name[32] = {};
    ::GetClassName(child, name, 32);
    if (std::wstring(name) == L"Static" &&
        (::GetWindowLongPtr(child, GWL_STYLE) & SS_TYPEMASK) != SS_ICON)
      ++text_count;
  }
  EXPECT_EQ(2, text_count);  // 品牌和状态各一处，不重复展示说明文案。
  POINT drag = {30, 20};
  ::ClientToScreen(window, &drag);
  EXPECT_EQ(HTCAPTION,
            ::SendMessage(window, WM_NCHITTEST, 0, MAKELPARAM(drag.x, drag.y)));
  ::SendMessage(window, WM_SYSCOMMAND, SC_MAXIMIZE, 0);
  EXPECT_FALSE(::IsZoomed(window));
  ui.Finish(0);
  // 本测试专注框架与命中；同步关闭避免跨线程窗口激活与析构等待互锁。
  EXPECT_TRUE(WaitForText(window, kInstalled.ForUser()));
  ::SendMessage(window, WM_CLOSE, 0, 0);
}
// 进度变化不得擦除整窗或重画无关品牌区域，防止只修进度条而留下整页闪烁。
TEST(AegisInstallUiTest, ProgressUpdatesDoNotRepaintUnrelatedContent) {
  AegisInstallUi ui(true);
  HWND window = OwnWindow();
  HWND brand = ::FindWindowEx(window, nullptr, L"Static", L"Aegis Browser");
  EXPECT_NE(nullptr, brand);
  observed_parent = window;
  observed_brand = brand;
  HHOOK hook = ::SetWindowsHookEx(WH_CALLWNDPROC, ObservePaint, nullptr,
                                  ::GetWindowThreadProcessId(window, nullptr));
  EXPECT_NE(nullptr, hook);
  if (hook) {
    ::RedrawWindow(
        window, nullptr, nullptr,
        RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN | RDW_UPDATENOW);
    EXPECT_GT(unrelated_paints.load(), 0);  // 先证明观察器能发现真实整窗重绘。
    ::Sleep(100);
    unrelated_paints = 0;
    for (int percent : {10, 20, 30, 40, 50, 60}) {
      ui.UpdateProgress({aegis_installer::Phase::kDecompressing, percent});
      ::Sleep(60);
    }
    ::SendMessage(window, WM_NULL, 0, 0);
    EXPECT_EQ(0, unrelated_paints.load());
    observed_parent = nullptr;
    observed_brand = nullptr;
    ::UnhookWindowsHookEx(hook);
  }
  EXPECT_NE(0, ::GetWindowLongPtr(window, GWL_STYLE) & WS_CLIPCHILDREN);
  ui.Finish(0);
  EXPECT_TRUE(WaitForText(window, kInstalled.ForUser()));
  ::SendMessage(window, WM_CLOSE, 0, 0);
}

TEST(AegisOverallProgressTest, WeightsMapStagesToOneContinuousRange) {
  AegisOverallProgress progress(0);
  progress.Update({aegis_installer::Phase::kDecompressing, 50}, 100);
  progress.Advance(100, false);
  EXPECT_EQ(3200, progress.position());
  progress.Update({aegis_installer::Phase::kUnpacking, 0}, 200);
  progress.Advance(200, false);
  EXPECT_EQ(6000, progress.position());
  progress.Update({aegis_installer::Phase::kInstalling, 50}, 300);
  progress.Advance(300, false);
  EXPECT_EQ(8600, progress.position());
}

TEST(AegisOverallProgressTest, UnknownDurationStaysWithinItsPhaseBudget) {
  AegisOverallProgress progress(0);
  progress.Advance(3000, false);
  EXPECT_EQ(200, progress.position());
  progress.Advance(10000000, false);
  EXPECT_LT(progress.position(), 400);
  progress.Update({aegis_installer::Phase::kFinishing, -1}, 10000000);
  progress.Advance(20000000, false);
  EXPECT_EQ(99, progress.percent());  // 长时间等待也不能伪造安装成功。
}

TEST(AegisOverallProgressTest, LateOrInvalidObservationsNeverResetProgress) {
  AegisOverallProgress progress(0);
  progress.Update({aegis_installer::Phase::kInstalling, 60}, 100);
  progress.Advance(100, false);
  int previous = progress.position();
  for (aegis_installer::Progress input :
       {aegis_installer::Progress{aegis_installer::Phase::kInstalling, 10},
        {aegis_installer::Phase::kPreparing, -1},
        {aegis_installer::Phase::kFinishing, 100},
        {static_cast<aegis_installer::Phase>(99), 50}}) {
    progress.Update(input, 200);
    progress.Advance(200, false);
    EXPECT_EQ(previous, progress.position());
  }
}

TEST(AegisOverallProgressTest,
     RollbackFreezesEstimateAndRejectsLateSuccessHints) {
  AegisOverallProgress progress(0);
  progress.Update({aegis_installer::Phase::kInstalling, 60}, 100);
  progress.Advance(100, false);
  int previous = progress.position();
  progress.Update({aegis_installer::Phase::kRollingBack, -1}, 200);
  progress.Update({aegis_installer::Phase::kFinishing, 99}, 300);
  EXPECT_FALSE(progress.Advance(10000));
  EXPECT_TRUE(progress.rolling_back());
  EXPECT_EQ(previous, progress.position());
}

TEST(AegisOverallProgressTest, SmoothingAndClockRegressionCannotMoveBackwards) {
  AegisOverallProgress progress(0);
  progress.Update({aegis_installer::Phase::kInstalling, 0}, 10);
  EXPECT_TRUE(progress.Advance(30));
  EXPECT_GT(progress.position(), 0);
  EXPECT_LT(progress.position(), 7800);
  int previous = progress.position();
  EXPECT_FALSE(progress.Advance(20));
  EXPECT_EQ(previous, progress.position());
  for (ULONGLONG now = 60; now < 3000; now += 30) {
    progress.Advance(now);
    EXPECT_GE(progress.position(), previous);
    EXPECT_LE(progress.position(), 7800);
    previous = progress.position();
  }
  EXPECT_EQ(7800, progress.position());
}
}  // namespace mini_installer
