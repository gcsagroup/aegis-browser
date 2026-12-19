#requires -Version 7.2
# Development-only native delta sync for the assistant branch. No DEPS sync,
# reset, clean, source-tree deletion, browser termination or installer action.
[CmdletBinding()]
param(
    [ValidateSet('plan', 'sync', 'build')]
    [string]$Action = 'plan',
    [string]$ChromiumRoot = 'C:\src\aegis-win\src',
    [string]$OutputRelative = 'out\AegisLocalDev',
    [string]$ExpectedSourceCommit = 'ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b',
    [string]$ExpectedV8Commit = 'f4fc8939fbdcfcfb7fdc5bcb20414bcfce0881fb',
    [string]$PreviousReceipt,
    # Existing edits owned outside this overlay may be retained as explicit,
    # reviewed hash-bound inputs. They are never synchronized or overwritten.
    [hashtable]$ReadOnlyNativeInputs = @{},
    [hashtable]$ReviewedNativeInputs = @{},
    [switch]$SkipGN,
    [ValidateSet('all', 'ui')]
    [string]$NativeScope = 'all',
    [ValidateRange(1, 64)]
    [int]$Jobs = 6,
    [ValidateSet('blink_unittests', 'components_browsertests', 'assistant_page_text_tests', 'assistant_action_browsertests',
        'assistant_content_tests',
        'obj/components/optimization_guide/content/browser/unit_tests/page_content_proto_util_unittest.obj')]
    [string[]]$VerificationTargets = @(),
    [switch]$CompileRestoreTestObject,
    [switch]$CompileConversationTestObject,
    [Alias('CompileGeicTestObject')]
    [switch]$CompilePageContentTestObject
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$sourceRoot = (Resolve-Path -LiteralPath $ChromiumRoot).Path.TrimEnd('\', '/')
$overlayRoot = Join-Path $repoRoot 'apps\browser\overlay'
$evidenceRoot = Join-Path $repoRoot ('.artifacts\build\assistant-dev-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))
[System.IO.Directory]::CreateDirectory($evidenceRoot) | Out-Null

function Get-ChildPath([string]$Root, [string]$Relative) {
    $target = [System.IO.Path]::GetFullPath((Join-Path $Root $Relative))
    if (-not $target.StartsWith($Root.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar,
            [StringComparison]::OrdinalIgnoreCase)) {
        throw 'A native development path escaped its fixed root.'
    }
    $check = $target
    while ($check -ne $Root.TrimEnd('\', '/')) {
        if (Test-Path -LiteralPath $check) {
            $item = Get-Item -LiteralPath $check -Force
            if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                throw 'Refusing native synchronization through a reparse point.'
            }
        }
        $check = [System.IO.Path]::GetDirectoryName($check)
    }
    return $target
}

function Get-Sha([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function Assert-NativeInputs([string]$Root, [object[]]$Inputs) {
    foreach ($file in $Inputs) {
        if ((Get-Sha (Get-ChildPath $Root $file.path)) -ne $file.wanted) {
            throw 'Native source changed while compiling; build identity is ambiguous.'
        }
    }
}

function Invoke-SourceGit([string[]]$GitArguments) {
    $value = & git -C $sourceRoot @GitArguments
    if ($LASTEXITCODE -ne 0) { throw 'Native source identity check failed.' }
    return $value
}

function Resolve-EvidenceFile([string]$Path) {
    $root = Get-ChildPath $repoRoot '.artifacts/build'
    $resolved = (Resolve-Path -LiteralPath $Path).Path
    $relative = [System.IO.Path]::GetRelativePath($root, $resolved)
    $checked = Get-ChildPath $root $relative
    if (-not (Test-Path -LiteralPath $checked -PathType Leaf)) {
        throw 'Expected an existing build evidence file inside this repository.'
    }
    return $checked
}

function Assert-GNLog([string]$Path) {
    $checked = Resolve-EvidenceFile $Path
    if ((Get-Item -LiteralPath $checked).Length -gt 1MB -or
        [System.IO.File]::ReadAllText($checked) -notmatch
            '(?m)^Done\. Made \d+ targets from \d+ files in \d+ms\s*$') {
        throw 'No completed GN generation was found in the selected evidence.'
    }
    return $checked
}

# Every synchronized file has a canonical owner in the main repository overlay.
$nativeFiles = @(
    'chrome/common/chrome_render_frame.mojom',
    'chrome/renderer/chrome_render_frame_observer.h',
    'chrome/renderer/chrome_render_frame_observer.cc',
    'third_party/blink/public/web/web_element.h',
    'third_party/blink/public/web/web_editable_text.h',
    'third_party/blink/renderer/core/exported/web_element.cc',
    'chrome/renderer/actor/aegis_submission_preview.h',
    'chrome/renderer/BUILD.gn',
    'chrome/renderer/actor/BUILD.gn',
    'third_party/blink/renderer/core/input/mouse_event_manager.h',
    'third_party/blink/renderer/core/input/mouse_event_manager.cc',
    'third_party/blink/renderer/core/input/event_handler.h',
    'third_party/blink/renderer/core/input/event_handler.cc',
    'third_party/blink/renderer/core/input/pointer_event_manager.h',
    'third_party/blink/renderer/core/input/pointer_event_manager.cc',
    'third_party/blink/renderer/core/page/drag_controller.cc',
    'third_party/blink/renderer/core/page/drag_controller.h',
    'components/actor/core/task_source_info.h',
    'chrome/browser/actor/actor_keyed_service.cc',
    'chrome/browser/actor/actor_task.cc',
    'chrome/browser/actor/ui/actor_ui_tab_controller_interface.h',
    'chrome/browser/actor/ui/actor_ui_tab_controller_interface.cc',
    'chrome/test/data/webui/actor_overlay/test_page_handler.ts',
    'chrome/browser/actor/ui/actor_ui_tab_controller.h',
    'chrome/browser/actor/ui/actor_ui_tab_controller.cc',
    'chrome/browser/actor/ui/actor_overlay.mojom',
    'chrome/browser/actor/ui/actor_overlay_handler.h',
    'chrome/browser/actor/ui/actor_overlay_handler.cc',
    'chrome/browser/actor/ui/actor_overlay_ui.h',
    'chrome/browser/actor/ui/actor_overlay_ui.cc',
    'chrome/browser/actor/ui/actor_overlay_web_view.h',
    'chrome/browser/actor/ui/actor_overlay_web_view.cc',
    'chrome/browser/resources/actor_overlay/app.ts',
    'chrome/browser/actor/ui/actor_ui_state_manager.cc',
    'chrome/browser/actor/ui/actor_ui_window_controller.cc',
    'chrome/browser/actor/ui/actor_ui_window_controller.h',
    'chrome/browser/actor/ui/actor_input_border_browsertest.cc',
    'chrome/browser/actor/ui/handoff_button_controller.cc',
    'chrome/browser/actor/tools/select_tool_request.h',
    'chrome/browser/actor/tools/select_tool_request.cc',
    'chrome/browser/actor/tools/click_tool_request.h',
    'chrome/browser/actor/tools/click_tool_request.cc',
    'chrome/browser/actor/tools/type_tool_request.h',
    'chrome/browser/actor/tools/type_tool_request.cc',
    'chrome/browser/actor/tools/navigate_tool.h',
    'chrome/browser/actor/tools/navigate_tool.cc',
    'chrome/browser/actor/tools/navigate_tool_request.h',
    'chrome/browser/actor/tools/navigate_tool_request.cc',
    'components/page_content_annotations/content/browser/page_settled_monitor.h',
    'chrome/browser/actor/tools/observation_delay_controller.cc',
    'chrome/browser/actor/execution_engine_unittest.cc',
    'chrome/browser/actor/tools/page_stability_test_util.cc',
    'chrome/browser/actor/actor_keyed_service_browsertest.cc',
    'chrome/common/actor.mojom',
    'components/actor/public/mojom/actor_types.mojom',
    'tools/metrics/histograms/metadata/actor/enums.xml',
    'chrome/common/actor/action_result.cc',
    'chrome/renderer/actor/select_tool.h',
    'chrome/renderer/actor/select_tool.cc',
    'chrome/renderer/actor/drag_and_release_tool.h',
    'chrome/renderer/actor/drag_and_release_tool.cc',
    'chrome/browser/actor/tools/drag_and_release_tool_request.h',
    'chrome/browser/actor/tools/drag_and_release_tool_request.cc',
    'chrome/browser/actor/tools/page_target_util.h',
    'chrome/browser/actor/tools/page_target_util.cc',
    'chrome/browser/actor/tools/page_tool.cc',
    'chrome/browser/actor/tools/page_tool_request.h',
    'chrome/browser/actor/tools/page_tool_request.cc',
    'chrome/renderer/actor/tool_base.h',
    'chrome/renderer/actor/tool_base.cc',
    'chrome/renderer/actor/click_tool.h',
    'chrome/renderer/actor/click_tool.cc',
    'chrome/renderer/actor/type_tool.h',
    'chrome/renderer/actor/type_tool.cc',
    'chrome/renderer/actor/click_dispatcher.cc',
    'chrome/renderer/actor/click_dispatcher.h',
    'content/browser/renderer_host/navigation_controller_impl.cc',
    'content/browser/renderer_host/navigation_controller_impl.h',
    'content/browser/renderer_host/navigation_request.cc',
    'content/public/browser/BUILD.gn',
    'content/public/browser/aegis_workpage_input.h',
    'content/public/browser/navigation_controller_with_handles.h',
    'content/public/renderer/window_features_converter.cc',
    'content/public/browser/web_contents_delegate.cc',
    'content/public/browser/web_contents_delegate.h',
    'content/browser/web_contents/web_contents_impl.cc',
    'net/base/load_flags_list.h',
    'net/http/http_network_transaction.cc',
    'third_party/blink/public/web/web_frame_widget.h',
    'third_party/blink/public/web/web_window_features.h',
    'third_party/blink/public/mojom/window_features/window_features.mojom',
    'third_party/blink/public/BUILD.gn',
    'third_party/blink/public/web/web_owned_drag.h',
    'third_party/blink/renderer/core/frame/web_frame_widget_impl.h',
    'third_party/blink/renderer/core/frame/web_frame_widget_impl.cc',
    'third_party/blink/renderer/core/frame/web_frame_widget_test.cc',
    'third_party/blink/renderer/core/page/create_window.cc',
    'third_party/blink/public/web/web_select_element.h',
    'third_party/blink/renderer/core/exported/web_select_element.cc',
    'third_party/blink/renderer/core/html/forms/html_option_element.h',
    'third_party/blink/renderer/core/html/forms/html_option_element.cc',
    'chrome/browser/aegis/agent/agent_execution.cc',
    'chrome/browser/aegis/agent/agent_observation.h',
    'chrome/browser/aegis/agent/agent_observation.cc',
    'chrome/browser/aegis/agent/agent_observation_unittest.cc',
    'chrome/browser/image_editor/screenshot_flow.cc',
    'chrome/browser/image_editor/screenshot_flow.h',
    'chrome/browser/renderer_context_menu/BUILD.gn',
    'chrome/browser/renderer_context_menu/render_view_context_menu.cc',
    'chrome/browser/renderer_context_menu/render_view_context_menu.h',
    'chrome/browser/chrome_content_browser_client_navigation_throttles.cc',
    'chrome/browser/ui/browser_commands.cc',
    'chrome/browser/ui/BUILD.gn',
    'chrome/browser/ui/views/frame/contents_container_view.cc',
    'chrome/browser/ui/views/frame/contents_container_view.h',
    'chrome/browser/ui/browser_live_tab_context.cc',
    'chrome/browser/ui/browser_tabrestore.cc',
    'chrome/browser/ui/browser_web_contents_delegate/BUILD.gn',
    'chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.cc',
    'chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.h',
    'chrome/browser/ui/bookmarks/BUILD.gn',
    'chrome/browser/ui/bookmarks/bookmark_utils_desktop.cc',
    'chrome/browser/resources/aegis_agent/BUILD.gn',
    'chrome/browser/ui/views/side_panel/BUILD.gn',
    'chrome/browser/ui/views/side_panel/side_panel_resize_area.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/aegis_agent_side_panel.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.h',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_page_policy.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_page_policy.h',
    'chrome/browser/ui/webui/aegis_agent/BUILD.gn',
    'chrome/browser/ui/webui/aegis_agent/aegis_agent.mojom',
    'chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc',
    'chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_runtime.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_runtime.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_selection_intents.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_selection_intents.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_native_channel.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_native_channel.h',
    'chrome/browser/ui/webui/aegis/BUILD.gn',
    'chrome/browser/ui/webui/aegis/aegis_ui_handler.cc',
    'chrome/browser/ui/webui/aegis/aegis_ui_handler.h',
    'chrome/browser/ui/webui/settings/BUILD.gn',
    'chrome/browser/ui/webui/settings/settings_ui.cc',
    'chrome/browser/resources/aegis/enhancements_shared/i18n.js',
    'chrome/browser/resources/settings/BUILD.gn',
    'chrome/browser/resources/settings/aegis_page/aegis_page.html',
    'chrome/browser/resources/settings/aegis_page/aegis_page.ts',
    'chrome/browser/resources/settings/aegis_page/assistant_models.ts',
    'chrome/browser/resources/settings/aegis_page/assistant_vision.ts',
    'chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_workspace_page.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_workspace_page.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_workspace_browsertest.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_quote_sharing_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_background_text_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_actions.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_actions.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_actions_browsertest.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_live_sequence_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_reference_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_material_read_scope_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_scenario_user_input_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_sidebar_ui_probe_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_window_snapshot_browsertest.inc',
    'chrome/browser/ui/webui/aegis_agent/assistant_viewport_capture_browsertest.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_text.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_text.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_text_unittest.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_capture.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_capture.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_tab_data.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h',
    'chrome/browser/ui/webui/aegis_agent/assistant_tab_data_unittest.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_browser_broker_unittest.cc',
    'third_party/blink/public/mojom/content_extraction/ai_page_content.mojom',
    'third_party/blink/renderer/modules/content_extraction/ai_page_content_agent.cc',
    'third_party/blink/renderer/modules/content_extraction/ai_page_content_agent.h',
    'third_party/blink/renderer/modules/content_extraction/ai_page_content_agent_unittest.cc',
    'components/optimization_guide/content/browser/page_content_proto_provider.cc',
    'components/optimization_guide/content/browser/page_content_proto_provider_browsertest.cc',
    'components/optimization_guide/content/browser/page_content_proto_util.cc',
    'components/optimization_guide/content/browser/page_content_proto_util_unittest.cc',
    'components/optimization_guide/proto/features/common_quality_data.proto'
)
# Old receipts may describe these prototype or retired upstream paths. They are read-only
# migration inputs, never deletion targets of this build entry. A separately
# reviewed, hash-bound migration must restore their baseline before this runs.
$retiredNativeFiles = @(
    'chrome/browser/chrome_browser_interface_binders_webui_parts_desktop.cc',
    'chrome/browser/resources/aegis_agent/assistant.css',
    'chrome/browser/resources/aegis_agent/assistant.html',
    'chrome/browser/resources/aegis_agent/assistant.ts',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_handler.cc',
    'chrome/browser/ui/webui/aegis_agent/assistant_page_handler.h'
    'chrome/browser/geic/geic_tab_context_test_util.cc'
    'chrome/browser/password_manager/password_change/password_change_page_stability_waiter.cc'
)
# Overlay files follow this repository's pinned Chromium version. An explicitly
# reviewed commit cannot make an old checkout compatible with newer APIs.
$sourceVersionText = [System.IO.File]::ReadAllText((Get-ChildPath $sourceRoot 'chrome/VERSION'))
$sourceVersionParts = foreach ($part in @('MAJOR', 'MINOR', 'BUILD', 'PATCH')) {
    $match = [regex]::Match($sourceVersionText, "(?m)^$part=(\d+)\s*$")
    if (-not $match.Success) { throw 'The Chromium source version is incomplete.' }
    $match.Groups[1].Value
}
$wantedSourceVersion = [System.IO.File]::ReadAllText((Join-Path $repoRoot 'apps/browser/CHROMIUM_VERSION')).Trim()
if (($sourceVersionParts -join '.') -cne $wantedSourceVersion) {
    throw 'The Chromium checkout version does not match the repository pin; refusing to synchronize this overlay.'
}
$sourceCommit = Invoke-SourceGit @('rev-parse', 'HEAD')
if ($sourceCommit -ne $ExpectedSourceCommit) {
    throw 'The Chromium development baseline changed; review it before updating ExpectedSourceCommit.'
}
# The successful baseline build applied V8 patches in its independent checkout.
# Verify that exact clean checkout before exempting only its parent gitlink delta.
$v8Root = Get-ChildPath $sourceRoot 'v8'
$v8Commit = & git -C $v8Root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $v8Commit -ne $ExpectedV8Commit) { throw 'The pinned V8 build baseline changed.' }
$v8Changes = @(& git -C $v8Root status --porcelain)
if ($LASTEXITCODE -ne 0 -or $v8Changes.Count -gt 0) { throw 'The pinned V8 checkout has unreviewed changes.' }
$changed = @(
    Invoke-SourceGit @('-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD', '--')
    Invoke-SourceGit @('-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard')
)
$preservedFiles = @()
foreach ($path in $ReadOnlyNativeInputs.Keys) {
    $wanted = $ReadOnlyNativeInputs[$path]
    if ($path -isnot [string] -or $path -in $retiredNativeFiles -or
        $wanted -isnot [string] -or $wanted -notmatch '^[A-Fa-f0-9]{64}$' -or
        (Get-Sha (Get-ChildPath $sourceRoot $path)) -ne $wanted) {
        throw 'A read-only native input does not match its reviewed identity.'
    }
    $preservedFiles += [ordered]@{ path = $path; wanted = $wanted }
}
foreach ($path in $ReviewedNativeInputs.Keys) {
    $wanted = $ReviewedNativeInputs[$path]
    if ($path -isnot [string] -or $path -notin $nativeFiles -or $ReadOnlyNativeInputs.ContainsKey($path) -or
        $wanted -isnot [string] -or $wanted -notmatch '^[A-Fa-f0-9]{64}$' -or
        (Get-Sha (Get-ChildPath $sourceRoot $path)) -ne $wanted) {
        throw 'A reviewed native base does not match its explicit identity.'
    }
}
foreach ($path in $changed) {
    if ($path -eq 'v8') { continue }
    if ($path -and $path -notin ($nativeFiles + $retiredNativeFiles) -and -not $ReadOnlyNativeInputs.ContainsKey($path)) {
        throw "Native source contains a change outside the assistant allowlist: $path"
    }
}

$outRoot = Get-ChildPath $sourceRoot $OutputRelative
$previous = $null
$previousPath = $null
$previousSha = $null
$previousHashes = @{}
if ($PreviousReceipt) {
    $previousPath = Resolve-EvidenceFile $PreviousReceipt
    $previousSha = Get-Sha $previousPath
    $previous = Get-Content -LiteralPath $previousPath -Raw | ConvertFrom-Json -AsHashtable
    if ($previous -isnot [System.Collections.IDictionary] -or
        $previous.status -notin @('synchronized', 'building', 'failed', 'built') -or
        $previous.sourceRoot -isnot [string] -or
        $previous.outputDirectory -isnot [string] -or
        [System.IO.Path]::GetFullPath($previous.sourceRoot).TrimEnd('\', '/') -ne $sourceRoot -or
        [System.IO.Path]::GetFullPath($previous.outputDirectory).TrimEnd('\', '/') -ne $outRoot -or
        $previous.sourceCommit -cne $sourceCommit -or
        ($previous.Contains('v8Commit') -and $previous.v8Commit -cne $v8Commit) -or
        -not $previous.files) {
        throw 'PreviousReceipt does not describe this source baseline and output directory.'
    }
    foreach ($entry in $previous.files) {
        if ($entry -isnot [System.Collections.IDictionary] -or
            $entry.path -isnot [string] -or $entry.path -cnotin ($nativeFiles + $retiredNativeFiles) -or
            $previousHashes.ContainsKey($entry.path) -or
            $entry.wanted -isnot [string] -or $entry.wanted -notmatch '^[A-Fa-f0-9]{64}$') {
            throw 'PreviousReceipt contains an invalid or duplicate native input.'
        }
        $previousHashes[$entry.path] = $entry.wanted
    }
    if ((Get-Sha $previousPath) -ne $previousSha) {
        throw 'PreviousReceipt changed while it was being read.'
    }
} elseif ($SkipGN) {
    throw 'SkipGN requires an explicitly selected PreviousReceipt.'
}

foreach ($relative in $retiredNativeFiles) {
    $targetPath = Get-ChildPath $sourceRoot $relative
    $current = Get-Sha $targetPath
    $baseEntry = Invoke-SourceGit @('ls-tree', 'HEAD', '--', $relative)
    if ($baseEntry) {
        $baseObject = ($baseEntry -split '\s+', 4)[2]
        $actualObject = if ($current) { Invoke-SourceGit @('hash-object', '--no-filters', '--', $relative) } else { '' }
        if ($actualObject -ne $baseObject) {
            throw "Retired prototype input has not been restored to its fixed baseline: $relative"
        }
    } elseif ($current) {
        throw "Retired prototype file remains; use the reviewed migration before building: $relative"
    }
}

$uiNativeFiles = @(
    'chrome/browser/ui/views/side_panel/BUILD.gn',
    'chrome/browser/ui/views/side_panel/side_panel_resize_area.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/aegis_agent_side_panel.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.cc',
    'chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.h'
)
$files = @()
foreach ($relative in $nativeFiles) {
    $inputPath = Get-ChildPath $overlayRoot $relative
    $targetPath = Get-ChildPath $sourceRoot $relative
    $canonicalWanted = Get-Sha $inputPath
    if (-not $canonicalWanted) { throw "Missing canonical native input: $relative" }
    $current = Get-Sha $targetPath
    $deferred = $ReadOnlyNativeInputs.ContainsKey($relative) -or ($NativeScope -eq 'ui' -and $relative -notin $uiNativeFiles)
    if ($deferred -and -not $current) { throw "UI scope requires an existing native baseline: $relative" }
    $wanted = if ($deferred) { $current } else { $canonicalWanted }
    $fromPrevious = $current -and $previousHashes.ContainsKey($relative) -and
        $current -eq $previousHashes[$relative]
    $fromReview = $current -and $ReviewedNativeInputs.ContainsKey($relative) -and $current -eq $ReviewedNativeInputs[$relative]
    if ($current -ne $canonicalWanted -and -not $fromPrevious -and -not $fromReview -and -not $ReadOnlyNativeInputs.ContainsKey($relative)) {
        $baseEntry = Invoke-SourceGit @('ls-tree', 'HEAD', '--', $relative)
        if ($baseEntry) {
            $baseObject = ($baseEntry -split '\s+', 4)[2]
            $actualObject = Invoke-SourceGit @('hash-object', '--no-filters', '--', $relative)
            if (-not $current -or $actualObject -ne $baseObject) {
                throw "Refusing to overwrite a native edit: $relative"
            }
        } elseif ($current) {
            throw "Refusing to overwrite an unexpected new native file: $relative"
        }
    }
    $files += [ordered]@{
        path = $relative; before = $current; wanted = $wanted
        canonicalWanted = $canonicalWanted; deferred = [bool]$deferred
        authorizedByPreviousReceipt = [bool]($current -ne $wanted -and $fromPrevious)
        authorizedByReviewedInput = [bool]($current -ne $wanted -and $fromReview)
    }
}
$argsInput = Join-Path $repoRoot 'apps\browser\args\aegis-windows.gn'
$existingArgs = Join-Path $outRoot 'args.gn'
$argsText = [System.IO.File]::ReadAllText($argsInput).Replace("`r`n", "`n")
$existingArgsText = [System.IO.File]::ReadAllText($existingArgs).Replace("`r`n", "`n")
if ($argsText -cne $existingArgsText) {
    throw 'The existing GN arguments differ from the product development baseline.'
}
$gnInputHashes = @{}
foreach ($file in $files) {
    if ($file.path.EndsWith('/BUILD.gn') -or $file.path.EndsWith('.mojom') -or $file.path.EndsWith('.proto')) {
        $gnInputHashes[$file.path] = $file.wanted
    }
}
$gnProof = $null
if ($SkipGN) {
    if ($previous.argsSha256 -ne (Get-Sha $existingArgs)) {
        throw 'SkipGN requires the exact existing output arguments from PreviousReceipt.'
    }
    foreach ($inputPath in $gnInputHashes.Keys) {
        if (-not $previousHashes.ContainsKey($inputPath) -or
            $previousHashes[$inputPath] -ne $gnInputHashes[$inputPath]) {
            throw 'SkipGN refused: BUILD.gn or Mojo graph input changed.'
        }
    }
    if ($previous.Contains('gnProof') -and $previous.gnProof) {
        $proof = $previous.gnProof
        if ($proof.status -ne 'passed' -or $proof.sourceRoot -ne $sourceRoot -or
            $proof.sourceCommit -cne $sourceCommit -or $proof.outputDirectory -ne $outRoot -or
            $proof.argsSha256 -ne (Get-Sha $existingArgs) -or
            $proof.inputs -isnot [System.Collections.IDictionary]) {
            throw 'SkipGN refused: previous GN proof has a different build identity.'
        }
        foreach ($inputPath in $gnInputHashes.Keys) {
            if (-not $proof.inputs.Contains($inputPath) -or
                $proof.inputs[$inputPath] -ne $gnInputHashes[$inputPath]) {
                throw 'SkipGN refused: previous GN proof has different graph inputs.'
            }
        }
        $logPath = Assert-GNLog $proof.logPath
        if ((Get-Sha $logPath) -ne $proof.logSha256) {
            throw 'SkipGN refused: completed GN log changed.'
        }
    } else {
        $logPath = Assert-GNLog (Join-Path ([System.IO.Path]::GetDirectoryName($previousPath)) 'gn.log')
    }
    $gnProof = [ordered]@{
        status = 'passed'; sourceRoot = $sourceRoot; sourceCommit = $sourceCommit
        outputDirectory = $outRoot; argsSha256 = Get-Sha $existingArgs
        inputs = $gnInputHashes; logPath = $logPath; logSha256 = Get-Sha $logPath
    }
}
$receipt = [ordered]@{
    action = $Action; status = 'planned'; sourceRoot = $sourceRoot; sourceCommit = $sourceCommit; v8Commit = $v8Commit
    productCommit = (& git -C $repoRoot rev-parse HEAD); outputDirectory = $outRoot
    argsSha256 = Get-Sha $existingArgs; argsInputSha256 = Get-Sha $argsInput
    argsComparison = 'identical after CRLF normalization; output file preserved'
    files = $files; readOnlyNativeInputs = $preservedFiles; browserAcceptance = 'not_run'; jobs = $Jobs
    nativeScope = $NativeScope
    verificationTargets = @($VerificationTargets | Select-Object -Unique)
    compileRestoreTestObject = [bool]$CompileRestoreTestObject
    compileConversationTestObject = [bool]$CompileConversationTestObject
    compilePageContentTestObject = [bool]$CompilePageContentTestObject
    previousReceipt = $previousPath; previousReceiptSha256 = $previousSha
    skipGN = [bool]$SkipGN; gnProof = $gnProof; tools = [ordered]@{}
    createdAtUtc = [DateTime]::UtcNow.ToString('o'); controllerPid = $PID
}
$receiptPath = Join-Path $evidenceRoot 'receipt.json'
function Save-Receipt {
    $receipt | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $receiptPath -Encoding utf8
}
Save-Receipt
if ($Action -eq 'plan') { Write-Output $receiptPath; return }

try {
    Assert-NativeInputs $sourceRoot $preservedFiles
    foreach ($file in $files) {
        $inputPath = Get-ChildPath $overlayRoot $file.path
        $targetPath = Get-ChildPath $sourceRoot $file.path
        if ((Get-Sha $inputPath) -ne $file.canonicalWanted -or (Get-Sha $targetPath) -ne $file.before) {
            throw 'Native inputs changed during preparation; nothing further will be overwritten.'
        }
        if ($file.before -ne $file.wanted) {
            if ($file.before) {
                $backup = Get-ChildPath $evidenceRoot ('backup/' + $file.path)
                [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($backup)) | Out-Null
                [System.IO.File]::Copy($targetPath, $backup, $false)
            }
            [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($targetPath)) | Out-Null
            [System.IO.File]::Copy($inputPath, $targetPath, $true)
            # Copy preserves the canonical mtime. A build started before this
            # sync may have newer objects for older bytes; force Ninja to see
            # the changed content instead of trusting that older timestamp.
            [System.IO.File]::SetLastWriteTimeUtc($targetPath, [DateTime]::UtcNow)
        }
        if ((Get-Sha $targetPath) -ne $file.wanted) { throw 'Native delta copy verification failed.' }
    }
    $receipt.status = 'synchronized'
    Save-Receipt
    if ($Action -eq 'sync') { Write-Output $receiptPath; return }

    $browserExe = Join-Path $outRoot 'chrome.exe'
    foreach ($browserProcess in @(Get-Process -Name chrome -ErrorAction SilentlyContinue)) {
        if ($browserProcess.Path -eq $browserExe) {
            throw 'Close this development browser before compiling; the script never terminates it.'
        }
    }
    $baseEvidence = Join-Path $repoRoot '.artifacts\build\windows-dev-2026-11-05'
    $setup = Get-Content -LiteralPath (Join-Path $baseEvidence 'prerequisites-state.json') -Raw | ConvertFrom-Json
    $compat = Get-Content -LiteralPath (Join-Path $baseEvidence 'python-network-compatibility.json') -Raw | ConvertFrom-Json
    if ((Get-Sha $compat.spec) -ne $compat.specSha256) { throw 'Pinned Python compatibility input changed.' }
    $depotRoot = Join-Path ([System.IO.Path]::GetDirectoryName($sourceRoot)) 'depot_tools'

    function Invoke-BuildTool([string]$Name, [string]$Executable, [string[]]$ToolArguments) {
        $tool = [ordered]@{
            status = 'starting'; executable = $Executable; arguments = $ToolArguments
            pid = $null; startedAtUtc = [DateTime]::UtcNow.ToString('o')
            finishedAtUtc = $null; exitCode = $null
        }
        $receipt.tools[$Name] = $tool
        Save-Receipt
        $start = [System.Diagnostics.ProcessStartInfo]::new()
        $start.FileName = $Executable
        $start.WorkingDirectory = $sourceRoot
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        foreach ($argument in $ToolArguments) { $start.ArgumentList.Add($argument) }
        $start.Environment['DEPOT_TOOLS_UPDATE'] = '0'
        $start.Environment['DEPOT_TOOLS_WIN_TOOLCHAIN'] = '0'
        $start.Environment['GYP_MSVS_OVERRIDE_PATH'] = $setup.visualStudio
        $start.Environment['vs2026_install'] = $setup.visualStudio
        $start.Environment['PYTHONUTF8'] = '1'
        $start.Environment['PYTHONIOENCODING'] = 'utf-8'
        $start.Environment['VPYTHON_AR_URL'] = $compat.index
        $start.Environment['AEGIS_BUILD_VPYTHON_SHIMS'] = Join-Path $baseEvidence 'tool-shims'
        $start.Environment['PATH'] = $depotRoot + [System.IO.Path]::PathSeparator + $env:PATH
        $process = $null
        $stdout = $null
        $stderr = $null
        try {
            $stdout = [System.IO.File]::Open((Join-Path $evidenceRoot "$Name.log"),
                [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
            $stderr = [System.IO.File]::Open((Join-Path $evidenceRoot "$Name.stderr.log"),
                [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
            $process = [System.Diagnostics.Process]::Start($start)
            $tool.pid = $process.Id
            $tool.status = 'running'
            Save-Receipt
            $copyOutput = $process.StandardOutput.BaseStream.CopyToAsync($stdout)
            $copyError = $process.StandardError.BaseStream.CopyToAsync($stderr)
            $process.WaitForExit()
            [System.Threading.Tasks.Task]::WaitAll(@($copyOutput, $copyError))
            $tool.exitCode = $process.ExitCode
            $tool.status = if ($process.ExitCode -eq 0) { 'passed' } else { 'failed' }
            if ($process.ExitCode -ne 0) { throw "$Name failed; see its logs in $evidenceRoot" }
        } catch {
            $tool.status = 'failed'
            $tool['error'] = $_.Exception.Message
            throw
        } finally {
            if ($process) {
                if (-not $process.HasExited) {
                    $process.Kill($true)
                    $process.WaitForExit()
                    $tool.status = 'interrupted'
                }
                $tool.exitCode = $process.ExitCode
                $process.Dispose()
            }
            if ($stdout) { $stdout.Dispose() }
            if ($stderr) { $stderr.Dispose() }
            $tool.finishedAtUtc = [DateTime]::UtcNow.ToString('o')
            Save-Receipt
        }
    }
    $receipt.status = 'building'
    Save-Receipt
    if ($SkipGN) {
        $receipt.tools['gn'] = [ordered]@{
            status = 'skipped'; reason = 'Explicit SkipGN with verified previous generation'
            proofLog = $gnProof.logPath; proofLogSha256 = $gnProof.logSha256
        }
        Save-Receipt
    } else {
        Invoke-BuildTool 'gn' (Join-Path $sourceRoot 'buildtools\win\gn.exe') @('gen', $outRoot, '--check')
        $gnLog = Assert-GNLog (Join-Path $evidenceRoot 'gn.log')
        $receipt.gnProof = [ordered]@{
            status = 'passed'; sourceRoot = $sourceRoot; sourceCommit = $sourceCommit
            outputDirectory = $outRoot; argsSha256 = Get-Sha $existingArgs
            inputs = $gnInputHashes; logPath = $gnLog; logSha256 = Get-Sha $gnLog
        }
        Save-Receipt
    }
    # Build explicitly requested verification targets first, in caller order.
    # Small standalone probes can be exercised while the larger browser target
    # compiles. Receipts record compilation only; execution remains separate.
    $receipt['verificationArtifacts'] = @()
    $verificationIndex = 0
    foreach ($target in $receipt.verificationTargets) {
        $verificationIndex++
        Invoke-BuildTool "ninja-verify-$verificationIndex" (Join-Path $sourceRoot 'third_party\ninja\ninja.exe') @('-C', $outRoot, '-j', "$Jobs", $target)
        Assert-NativeInputs $sourceRoot ($files + $preservedFiles)
        $compileOnly = $target.EndsWith('.obj')
        $artifactRelative = if ($compileOnly) { $target } else { $target + '.exe' }
        $testArtifact = Get-ChildPath $outRoot $artifactRelative
        $testSha = Get-Sha $testArtifact
        if (-not $testSha) { throw 'A requested verification artifact was not produced.' }
        $receipt.verificationArtifacts += [ordered]@{ target = $target; sha256 = $testSha; compileOnly = $compileOnly; testsExecuted = $false }
        Save-Receipt
    }
    Invoke-BuildTool 'ninja' (Join-Path $sourceRoot 'third_party\ninja\ninja.exe') @('-C', $outRoot, '-j', "$Jobs", 'chrome')
    if ($CompileRestoreTestObject) {
        # This deliberately compiles one source object; it neither links the
        # full unit_tests executable nor claims that its six tests were run.
        $restoreObject = 'obj/chrome/browser/ui/unit_tests/assistant_tab_data_unittest.obj'
        Invoke-BuildTool 'ninja-restore-test-object' (Join-Path $sourceRoot 'third_party\ninja\ninja.exe') @('-C', $outRoot, '-j', "$Jobs", $restoreObject)
        $objectSha = Get-Sha (Get-ChildPath $outRoot $restoreObject)
        if (-not $objectSha) { throw 'The requested restoration test object was not produced.' }
        $receipt['restoreTestObject'] = [ordered]@{ path = $restoreObject; sha256 = $objectSha; testsExecuted = $false }
    }
    if ($CompileConversationTestObject) {
        # Compiles the fixed broker transaction tests, not an executed test result.
        $conversationObject = 'obj/chrome/browser/ui/unit_tests/assistant_browser_broker_unittest.obj'
        Invoke-BuildTool 'ninja-conversation-test-object' (Join-Path $sourceRoot 'third_party\ninja\ninja.exe') @('-C', $outRoot, '-j', "$Jobs", $conversationObject)
        $objectSha = Get-Sha (Get-ChildPath $outRoot $conversationObject)
        if (-not $objectSha) { throw 'The requested conversation test object was not produced.' }
        $receipt['conversationTestObject'] = [ordered]@{ path = $conversationObject; sha256 = $objectSha; testsExecuted = $false }
    }
    if ($CompilePageContentTestObject) {
        # Chromium 158 retired the GEIC helper. Compile the current APC
        # interceptor against the generated Mojo interface, without claiming
        # selection behavior or any executed tests from this object alone.
        $pageContentObject = 'obj/components/optimization_guide/content/browser/test_support/no_response_ai_page_content_agent.obj'
        Invoke-BuildTool 'ninja-page-content-test-object' (Join-Path $sourceRoot 'third_party\ninja\ninja.exe') @('-C', $outRoot, '-j', "$Jobs", $pageContentObject)
        $objectSha = Get-Sha (Get-ChildPath $outRoot $pageContentObject)
        if (-not $objectSha) { throw 'The requested interface compatibility object was not produced.' }
        $receipt['pageContentTestObject'] = [ordered]@{ path = $pageContentObject; sha256 = $objectSha; testsExecuted = $false }
    }
    Assert-NativeInputs $sourceRoot ($files + $preservedFiles)
    $receipt.status = 'built'
    $receipt['binarySha256'] = Get-Sha $browserExe
    $artifacts = @()
    foreach ($name in @('chrome.exe', 'chrome.dll', 'resources.pak',
            'chrome_100_percent.pak', 'chrome_200_percent.pak', 'icudtl.dat',
            'v8_context_snapshot.bin', 'locales/en-US.pak', 'locales/zh-CN.pak')) {
        $artifactPath = Get-ChildPath $outRoot $name
        $artifact = [ordered]@{ path = $name; sha256 = Get-Sha $artifactPath }
        if (-not $artifact.sha256 -and $name -in @('chrome.exe', 'chrome.dll', 'resources.pak')) {
            throw "A required build artifact is missing: $name"
        }
        if ($artifact.sha256) {
            $item = Get-Item -LiteralPath $artifactPath
            $artifact['bytes'] = $item.Length
            $artifact['lastWriteTimeUtc'] = $item.LastWriteTimeUtc.ToString('o')
        }
        $artifacts += $artifact
    }
    $receipt['artifacts'] = $artifacts
    $receipt['finishedAtUtc'] = [DateTime]::UtcNow.ToString('o')
    Save-Receipt
    Write-Output $receiptPath
} catch {
    $receipt.status = 'failed'
    $receipt['finishedAtUtc'] = [DateTime]::UtcNow.ToString('o')
    $receipt['error'] = $_.Exception.Message
    Save-Receipt
    throw
}
