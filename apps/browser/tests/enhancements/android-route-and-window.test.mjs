// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import test from 'node:test';
import {patchedResources} from './patch-resources.mjs';

const agent = 'chrome/browser/aegis/agent/';
const access = 'chrome/browser/aegis/access/';
const scope = agent + 'agent_workflow.cc';
const tools = agent + 'aegis_browser_tools.cc';
const transport = access + 'access_network_context_transport.cc';
const sites = access + 'access_website_acceleration_controller.cc';
const files = patchedResources('patches-android', [scope, tools, transport, sites],
    '-feat-aegis-add-policy-brokered-browser-agent-core.patch');

test('Android 只有浏览器管家可申请窗口工具，关闭前检查普通会话和标签所有权', () => {
  const flows = files.get(scope);
  const actions = [...flows.matchAll(/"window\.(\w+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(actions, ['activate', 'close', 'create', 'list']);
  assert.match(flows, /BrowserStewardTemplate\(\)[\s\S]*"window\.list"[\s\S]*scope\.allowed_tools = workflow\.tools/);
  const body = files.get(tools).split('::ExecuteWindowTool(')[1].split('::VerifyWindowAction(')[0];
  assert.match(body, /!browser->GetWindow\(\)[\s\S]*HasAnyOffTheRecordProfile\(\)[\s\S]*GetWindow\(\)->Activate\(\)/);
  assert.match(body, /WindowRevision\(profile_, \*task\)[\s\S]*NormalWindowCount\(profile_\) <= 1u \|\| HasActiveDownload\(profile_\)/);
  assert.match(body, /!task->owned_tab_ids\(\).contains[\s\S]*IsPinned[\s\S]*NeedToFireBeforeUnloadOrUnloadEvents[\s\S]*browser->GetWindow\(\)->Close/);
});

test('Android 路由确认绑定本轮网络、配置及客户端，过期回执禁止重载', () => {
  const body = files.get(transport).split('::PublishAccountLoopbackRegistrationWithAck(')[1]
      .split('::ClearOrFenceAccountLoopbackWithAck(')[0];
  assert.match(body, /self->network_epoch_ != epoch/);
  assert.match(body, /account_publication == publication[\s\S]*clients_generation == generation[\s\S]*clients->size\(\) == clients/);
  const site = files.get(sites);
  assert.match(site, /self->GetSiteChoice\(host\) != requested[\s\S]*!source->CurrentReadyEndpoint\(\).has_value\(\)[\s\S]*std::move\(reload\).Run\(\)/);
  assert.match(site, /if \(publication_id != partition_publication_id_\)[\s\S]*std::move\(completion\).Run\(false\);\s*\}\s*return;/);
});
