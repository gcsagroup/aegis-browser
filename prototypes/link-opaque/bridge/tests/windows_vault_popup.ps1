#Requires -Version 7.4
# 在已经登录的隔离测试资料中检查原生密码候选。仅查看指定进程的菜单项，
# 不操作窗口、不检索表单值或密码，也不在失败时输出其他候选名称。
param([Parameter(Mandatory)][int]$BrowserProcessId)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if (!('AegisPopupScale' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
// 使用目标窗口的显示缩放换算原生菜单高度，不改变桌面 DPI 设置。
public static class AegisPopupScale {
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr window);
}
'@
}
$browser = Get-Process -Id $BrowserProcessId
if ($browser.ProcessName -ne 'chrome' -or !$browser.MainWindowHandle) {
    throw '请指定隔离浏览器的主进程。'
}
$scale = [AegisPopupScale]::GetDpiForWindow($browser.MainWindowHandle) / 96.0
if ($scale -le 0) { throw '无法确定测试窗口缩放。' }
$element = [Windows.Automation.AutomationElement]
$tree = [Windows.Automation.TreeScope]
$owner = [Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty, $BrowserProcessId)
$row = [Windows.Automation.PropertyCondition]::new(
    $element::ControlTypeProperty, [Windows.Automation.ControlType]::ListItem)
$filter = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@($owner, $row))
$deadline = [DateTime]::UtcNow.AddSeconds(20)
do {
    if ($browser.HasExited) { throw '测试浏览器已退出。' }
    foreach ($window in $element::RootElement.FindAll($tree::Children, $owner)) {
        $seen = @{}
        foreach ($item in $window.FindAll($tree::Subtree, $filter)) {
            $state = $item.Current
            if ($state.Name -notmatch '(?<![a-z0-9])test(7890|111)(?![a-z0-9])') { continue }
            $key = $Matches[1]
            $bounds = $state.BoundingRectangle
            if ($bounds.IsEmpty -or $bounds.Height -le 0) { continue }
            # 固定的合成用户名不含来源词。检查整行朗读和独立子标签，避免只隐藏其一。
            foreach ($part in $item.FindAll($tree::Subtree, $owner)) {
                if ($part.Current.Name -match '本机|本機|Local|Link|[•●]') {
                    throw '本站账号行仍显示或朗读了存储来源或密码掩码。'
                }
            }
            # UIA 可能分别报告同一候选的行和单元格。不同高度的位置才算重复。
            if ($seen.ContainsKey($key) -and [Math]::Abs($seen[$key].Y - $bounds.Y) -gt 1) {
                throw '同一测试账号在原生菜单中重复出现。'
            }
            $seen[$key] = $bounds
        }
        if ($seen.Count -ne 2) { continue }
        $local = $seen['7890']
        $remote = $seen['111']
        # Chromium 单行基准高 36 DIP，双行多 16 DIP。允许显示缩放带来的像素舍入。
        if ([Math]::Abs($local.Height / $scale - 36) -gt 1 -or
            [Math]::Abs($remote.Height / $scale - 36) -gt 1 -or
            [Math]::Abs($local.Y - $remote.Y) -lt [Math]::Min($local.Height, $remote.Height) - 1) {
            throw '账号行未使用原生单行高度，或两个账号在同一位置。'
        }
        Write-Output '两个账号各占一行，均未显示或朗读存储来源和密码掩码。'
        return
    }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)
throw '未在同一原生菜单中找到两个合成账号。'
