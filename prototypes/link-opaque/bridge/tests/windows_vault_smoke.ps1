#Requires -Version 7.4
# 对本机验收包进行原生菜单与密码管理器回归。只操作本次创建的进程和临时资料，
# 不提交登录信息、不锁定桌面、不访问用户密码库。需要交互式 Windows 桌面。
param(
    [Parameter(Mandatory)][string]$Chrome,
    [string]$Python = 'python.exe',
    # 正式站验收只观察未登录入口，不向门户提交凭据，不放行证书错误或本地重试页。
    [switch]$ProductionPortal,
    [ValidateSet('all','signin','local','private','regular')][string]$Only = 'all'
)
$ErrorActionPreference = 'Stop'
# 与构建使用同一仓库变量。验收前拒绝缺失、带凭据或路径的地址，不能用实际打开的页面反推预期值。
$portalAuthority = 'localhost:15276'
if ($ProductionPortal) {
    $portal = $env:AEGIS_LINK_PRODUCTION_PORTAL
    [Uri]$uri = $null
    if ($portal -cnotmatch '^https://[A-Za-z0-9.-]+(:[0-9]+)?$' -or
        ![Uri]::TryCreate($portal, [UriKind]::Absolute, [ref]$uri) -or $uri.Port -eq 0 -or
        $uri.HostNameType -ne [UriHostNameType]::Dns -or $uri.IsLoopback -or !$uri.Host.Contains('.')) {
        throw '请从仓库变量 AEGIS_LINK_PRODUCTION_PORTAL 读取正式 HTTPS 来源'
    }
    $portalAuthority = $uri.Authority
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$chromeFile = Get-Item -LiteralPath $Chrome
if ($chromeFile.Name -ne 'chrome.exe' -or $chromeFile.FullName -notmatch '^[A-Za-z]:\\') {
    throw '请指定本机验收包解出的 chrome.exe'
}

# 只枚举测试浏览器进程的窗口和控件，不使用系统键盘、剪贴板或全局焦点查找。
function Find-FixtureControl([string]$Name, [string]$Type, [switch]$AllowDisabled) {
    $element = [Windows.Automation.AutomationElement]
    $filter = [Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty, [int]$browser.Id)
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    do {
        Start-Sleep -Milliseconds 300
        if ($browser.HasExited) { throw '独立浏览器进程提前退出' }
        $windows = $element::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $filter)
        foreach ($window in $windows) {
            $controls = $window.FindAll([Windows.Automation.TreeScope]::Subtree, $filter)
            foreach ($control in $controls) {
                $state = $control.Current
                if ($state.ControlType.ProgrammaticName -match $Type -and $state.Name -match $Name -and
                    ($AllowDisabled -or $state.IsEnabled)) {
                    return $control
                }
            }
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "测试控件不可用 $Name"
}

# 菜单使用展开操作，普通按钮和链接使用控件自身的调用模式。
function Invoke-FixtureControl([string]$Name, [string]$Type) {
    $control = Find-FixtureControl $Name $Type
    $expand = $null
    if ($control.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand)) {
        $expand.Expand()
    } else {
        $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    }
}

function Set-FixtureField([string]$Name, [string]$Value) {
    $control = Find-FixtureControl $Name 'Edit$'
    $control.SetFocus()
    $control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
}

# 本机保存和再次访问后两个字段均已回填。页面无权将字段内容作为验收结果返回。
function Test-LocalForm {
    Set-FixtureField '^Test username' 'aegis-fixture'
    Set-FixtureField '^Test password' ([Guid]::NewGuid().ToString('N') + '!Q7')
    Invoke-FixtureControl '^Submit local fixture$' 'Button$'
    # 原生确认框刚出现时会忽略过早的点击。等待显示稳定后只确认一次，保留防误触保护。
    $null = Find-FixtureControl '^Save$' 'Button$'
    Start-Sleep -Milliseconds 1100
    Invoke-FixtureControl '^Save$' 'Button$'
    # 等待本机异步写入。成功仍以重访时两个空字段均进入自动填充状态为准。
    Start-Sleep -Milliseconds 1700
    Invoke-FixtureControl '^Revisit test login$' 'Hyperlink$'
    $null = Find-FixtureControl '^Both fields autofilled$' 'Text$'
}

# 普通窗口须能打开原生界面并拒绝未登录访问。隐身资料不得启用入口。
function Test-LinkMenu([bool]$PrivateWindow) {
    if ($PrivateWindow) { $null = Find-FixtureControl 'Incognito' 'Button$|Window$' }
    Invoke-FixtureControl '^Aegis$' 'Button$'
    Invoke-FixtureControl '^Passwords and autofill$' 'MenuItem$'
    if ($PrivateWindow) {
        $entry = Find-FixtureControl '^Aegis Link password vault$' 'MenuItem$' -AllowDisabled
        if ($entry.Current.IsEnabled) { throw '隐身窗口错误启用了密码库' }
    } else {
        Invoke-FixtureControl '^Aegis Link password vault$' 'MenuItem$'
        $null = Find-FixtureControl '^Sign in to Aegis Link and close any other vault window' 'Text$'
    }
}

# Chromium 的头像没有 UIA Invoke，Expand 也无法打开菜单。只在进程和控件都属于本次
# 隔离窗口时，将一次按钮事件投递给它，不移动系统光标、不发送全局键盘或鼠标输入。
function Open-FixtureProfile {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
// 仅定位临时进程自有的原生按钮。消息类型固定，不提供任意窗口的命令接口。
public static class FixtureAvatar {
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int x,y; }
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
    [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr window,ref Point point);
    [DllImport("user32.dll")] private static extern bool PostMessageW(IntPtr window,uint msg,IntPtr button,IntPtr position);
    public static bool Open(IntPtr window,uint pid,int x,int y) {
        uint owner;
        Point point = new Point{x=x,y=y};
        if(window==IntPtr.Zero||GetWindowThreadProcessId(window,out owner)==0||owner!=pid||
           !ScreenToClient(window,ref point)||point.x<=0||point.y<=0||point.x>32767||point.y>32767)return false;
        var pos=new IntPtr((point.y<<16)|point.x);
        return PostMessageW(window,0x0201,new IntPtr(1),pos)&&PostMessageW(window,0x0202,IntPtr.Zero,pos);
    }
}
'@
    $null=Find-FixtureControl '^Sign in to Aegis Browser$' 'Button$'
    Start-Sleep -Milliseconds 1200
    $avatar=Find-FixtureControl '^Sign in to Aegis Browser$' 'Button$'
    $rect=$avatar.Current.BoundingRectangle
    $browser.Refresh()
    if ($rect.IsEmpty -or $avatar.Current.ProcessId -ne $browser.Id -or
        ![FixtureAvatar]::Open($browser.MainWindowHandle,$browser.Id,($rect.X+$rect.Width/2),($rect.Y+$rect.Height/2))) {
        throw '无法确认本次测试的头像控件'
    }
}

# 模拟真实的资料菜单入口，不提交登录信息。
function Test-PortalSignIn {
    Open-FixtureProfile
    # 工具栏和资料菜单有同名按钮，只调用资料菜单内的登录命令。
    $null=Find-FixtureControl '^Sign in to sync bookmarks' 'Text$'
    $menu=Find-FixtureControl '^Accounts and sync' 'Window$'
    $label=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'Sign in to Aegis Browser')
    $button=$menu.FindFirst([Windows.Automation.TreeScope]::Subtree,$label)
    if (!$button -or $button.Current.ProcessId -ne $browser.Id) {throw '未找到资料菜单登录入口'}
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    # 离线或证书不可信时必须显示本地重试页，不能弹出备用密码输入框。
    $field = Find-FixtureControl '^Retry$|email' 'Edit$|Button$'
    $bar = Find-FixtureControl '^Address and search bar$' 'Edit$'
    $url = $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
    if (!$ProductionPortal -and $field.Current.Name -eq 'Retry' -and $url -match '^(?:aegis|chrome)://aegis/account\.html#login-unavailable$') {
        Write-Output '服务不可用，停留在重试页'
        return
    }
    $expected = "$portalAuthority/login/browser#aegis-sync"
    if ($field.Current.Name -match 'email' -and $url -cin @($expected, "https://$expected")) {
        Write-Output '门户邮箱页'
        return
    }
    throw '未打开指定的 Aegis Link 登录标签页或本地重试页'
}

function Invoke-IsolatedBrowser([string]$Case, [string]$Url) {
    $browserProfile = Join-Path $root.FullName $Case
    # 测试窗口可能被遮挡，保持渲染以便 UI Automation 取得表单控件，不抢占桌面前台。
    $options = @("--user-data-dir=""$browserProfile""", '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-sync', '--lang=en-US',
        '--force-renderer-accessibility=complete', '--disable-backgrounding-occluded-windows')
    if ($Case -eq 'private') { $options += '--incognito' }
    $browser = Start-Process -FilePath $chromeFile.FullName -ArgumentList ($options + $Url) -WindowStyle Hidden -PassThru
    try {
        switch ($Case) {
            'local' { Test-LocalForm }
            'signin' { Test-PortalSignIn }
            default { Test-LinkMenu ($Case -eq 'private') }
        }
        Write-Output "通过 $Case"
    } finally {
        # 只收回本次持有的进程对象，禁止按名称关闭已有浏览器。
        if (!$browser.HasExited) {
            [void]$browser.CloseMainWindow()
            if (!$browser.WaitForExit(5000)) { $browser.Kill(); $browser.WaitForExit() }
        }
    }
}

$root = [IO.Directory]::CreateTempSubdirectory('aegis-vault-smoke-')
$server = $null
try {
    if ($Only -in 'all','signin') {Invoke-IsolatedBrowser 'signin' 'about:blank'}
    foreach ($caseName in 'regular','private') {
        if ($Only -in 'all',$caseName) {Invoke-IsolatedBrowser $caseName 'about:blank'}
    }
    if ($Only -notin 'all','local') {return}
    $address = Join-Path $root.FullName 'address'
    $site = Join-Path $PSScriptRoot 'local_form.py'
    $server = Start-Process -FilePath $Python -ArgumentList @('-I', '-B', """$site""", """$address""") -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 100 -and !(Test-Path -LiteralPath $address); $i++) {
        if ($server.HasExited) { throw '本机测试站点启动失败' }
        Start-Sleep -Milliseconds 100
    }
    $url = Get-Content -LiteralPath $address -Raw
    if ($url -notmatch '^http://localhost:[0-9]+/[a-f0-9]{32}/login$') { throw '测试地址异常' }
    Invoke-IsolatedBrowser 'local' $url
} finally {
    if ($server -and !$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    # 仅清理刚创建的临时目录。目录被替换为链接时拒绝递归操作。
    $actual = Get-Item -LiteralPath $root.FullName
    if ($actual.Parent.FullName -ne [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -or
        $actual.Name -notlike 'aegis-vault-smoke-*' -or $actual.LinkType) { throw '临时目录已变化' }
    Remove-Item -LiteralPath $actual.FullName -Recurse -Force
}
