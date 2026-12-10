# 通过首启窗口的登录按钮触发真实原生流程。只操作测试进程自己的窗口，跳过个人浏览器。
param([Parameter(Mandatory)][int]$BrowserId, [switch]$WaitForMainWindow)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ui = [Windows.Automation.AutomationElement]
# 成功时须看到普通窗口的地址栏；持久化首启完成标记本身不能证明主窗口已经出现。
$id = if ($WaitForMainWindow) { 'view_1012' } else { 'login' }
$target = [Windows.Automation.PropertyCondition]::new($ui::AutomationIdProperty, $id)
$browser = Get-Process -Id $BrowserId
$until = [DateTime]::UtcNow.AddSeconds(20)
do {
    $browser.Refresh()
    if ($browser.HasExited) { throw '测试浏览器已退出' }
    if ($browser.MainWindowHandle -ne 0) {
        $window = $ui::FromHandle($browser.MainWindowHandle)
        $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $target)
        if ($control -and $control.Current.IsEnabled -and !$control.Current.IsOffscreen) {
            if (!$WaitForMainWindow) {
                $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            }
            return
        }
    }
    Start-Sleep -Milliseconds 120
} while ([DateTime]::UtcNow -lt $until)
$shown = if ($window) {
    $kind = [Windows.Automation.PropertyCondition]::new($ui::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
    ($window.FindAll([Windows.Automation.TreeScope]::Descendants, $kind) |
        ForEach-Object { $_.Current.AutomationId }) -join ','
}
throw "测试窗口未显示控件 $id。窗口句柄 $($browser.MainWindowHandle)，按钮 $shown"
