# 在指定测试进程的原生菜单中打开账号概览，并核对实际选中的标签。
param([Parameter(Mandatory)][int]$BrowserId, [Parameter(Mandatory)][string]$ExpectedTitle)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class MenuWindow {
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
}
'@ -ReferencedAssemblies System.Drawing
$ui = [Windows.Automation.AutomationElement]
$owner = [Windows.Automation.PropertyCondition]::new($ui::ProcessIdProperty, $BrowserId)
$browser = Get-Process -Id $BrowserId

# 菜单气泡可能有独立的顶层窗口，只在本次测试浏览器拥有的窗口中查找。
function Wait-Control($condition, [string]$namePrefix = '') {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        if ($browser.HasExited) { throw '测试浏览器已退出' }
        foreach ($window in $ui::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $owner)) {
            foreach ($control in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
                if ($control.Current.Name.StartsWith($namePrefix) -and $control.Current.IsEnabled -and !$control.Current.IsOffscreen) {
                    return $control
                }
            }
        }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "等待原生控件超时。调用位置 $($MyInvocation.ScriptLineNumber)，当前窗口为 $($browser.MainWindowTitle)"
}

# 原生头像按钮在不同 Windows 版本上提供的 UIA 操作不同，按控件中心向其所属窗口发送点击。
function Click-Control($control) {
    $top = $control
    while ($top -and !$top.Current.NativeWindowHandle) { $top = [Windows.Automation.TreeWalker]::RawViewWalker.GetParent($top) }
    if (!$top -or $top.Current.ProcessId -ne $BrowserId) { throw '控件不属于测试进程' }
    $hwnd = [IntPtr]$top.Current.NativeWindowHandle
    $rect = $control.Current.BoundingRectangle
    $point = [Drawing.Point]::new([int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))
    if (![MenuWindow]::ScreenToClient($hwnd, [ref]$point)) { throw '无法定位测试控件' }
    $xy = [IntPtr](($point.Y -shl 16) -bor ($point.X -band 0xffff))
    $null = [MenuWindow]::SendMessage($hwnd, 0x200, [IntPtr]0, $xy)
    $null = [MenuWindow]::SendMessage($hwnd, 0x201, [IntPtr]1, $xy)
    $null = [MenuWindow]::SendMessage($hwnd, 0x202, [IntPtr]0, $xy)
}

$null = [MenuWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
# 每次从原标签操作，确保第二次点击确实重新激活已有概览标签。
$tabType = [Windows.Automation.PropertyCondition]::new($ui::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)
$tab = Wait-Control $tabType 'Menu fixture'
Click-Control $tab
$avatar = Wait-Control ([Windows.Automation.PropertyCondition]::new($ui::AutomationIdProperty, 'view_1018'))
Click-Control $avatar
$manage = Wait-Control ([Windows.Automation.PropertyCondition]::new($ui::NameProperty, '管理您的 Aegis Link 账号'))
Click-Control $manage
$deadline = [DateTime]::UtcNow.AddSeconds(15)
do {
    $browser.Refresh()
    if ($browser.MainWindowTitle.StartsWith($ExpectedTitle)) {
        $main = $ui::FromHandle($browser.MainWindowHandle)
        if ($main.FindAll([Windows.Automation.TreeScope]::Descendants, $tabType).Count -ne 2) {
            throw '应只保留原始标签和门户标签'
        }
        return
    }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
throw "点击后未显示 $ExpectedTitle，当前窗口为 $($browser.MainWindowTitle)"
