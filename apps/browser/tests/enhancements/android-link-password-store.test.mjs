// 重放安卓密码补丁，检查本机后端与 Link 共用 Keystore 时的隔离和失败边界。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {patchedResources} from './patch-resources.mjs';

const factory = 'chrome/browser/password_manager/factories/';
const backend = factory + 'aegis_profile_backend.cc';
const bridge = factory + 'aegis_keystore.cc';
const device = 'chrome/browser/ui/webui/aegis/link_vault_device.cc';
const java = 'chrome/android/java/src/org/chromium/chrome/browser/signin/AegisVaultDevice.java';
const files = patchedResources('patches-android', [backend, bridge, device, java],
    '0535-android-link-password-vault.patch');
const patch = readFileSync(new URL('../../patches-android/0537-android-profile-password-store.patch',
    import.meta.url), 'utf8').replaceAll('\r\n', '\n');

// Chromium 上游文件由构建器提供。只检查本次适配的上下文和新增代码，避免删除行误命中。
function change(path) {
  const part = patch.split('diff --git a/' + path + ' b/' + path + '\n')[1];
  assert.ok(part, path);
  return part.split('\ndiff --git ')[0].split('\n')
      .filter(line => /^[+ ]/.test(line)).map(line => line.slice(1)).join('\n');
}

test('缺少系统后端时同时恢复资料设置和存储，账号库不借用资料库', () => {
  const settings = change(factory + 'password_manager_settings_service_factory.cc');
  const stores = change(factory + 'password_store_backend_factory.cc');
  assert.match(settings, /PasswordManagerSettingsServiceImpl>\(\s*profile->GetPrefs\(\)/);
  assert.doesNotMatch(settings, /return nullptr/);
  assert.match(stores, /!password_manager_android_util::IsPasswordManagerAvailable[\s\S]*if \(!is_account_store\)[\s\S]*CreateAegisProfileBackend[\s\S]*PasswordStoreEmptyBackend/);
  const local = files.get(backend);
  assert.match(local, /PasswordStoreBuiltInBackend\([\s\S]*database, kProfileStore/);
  assert.match(local, /PasswordDataTypeControllerDelegateAndroid/);
  assert.doesNotMatch(local, /kAccountStore|ConfirmVaultSave|BindVaultProfile/);
});

test('资料库密钥与账号设备身份分域，临时数组在交付或取消后清零', () => {
  const local = files.get(backend);
  assert.match(local, /aegis\/password-store\/v1\/.*database\.AsUTF8Unsafe/);
  assert.match(files.get(device), /aegis-link\/device\/v1\/.*AEGIS_LINK_PORTAL_ORIGIN/);
  assert.match(local, /Algorithm::kAES256GCM/);
  assert.match(files.get(bridge), /~KeystoreSecret\(\)[\s\S]*SecureZeroBuffer\(bytes\)/);
  assert.match(files.get(bridge), /SetByteArrayRegion\([^;]*zeros\.data\(\)/);
  assert.match(files.get(java), /isDeviceLocked\(\)[\s\S]*AndroidKeyStore|AndroidKeyStore[\s\S]*isDeviceLocked\(\)/);
});

test('已有库丢失密钥时不登记新密钥、不打开数据库、不删除无法解密的记录', () => {
  const local = files.get(backend);
  assert.match(local, /LoadKeystoreSecret\(scope, !base::PathExists\(database\)\)/);
  assert.match(local, /if \(!secret\)[\s\S]*kTemporarilyUnavailable/);
  assert.match(local, /DeletingUndecryptablePasswordsEnabled\(false\)/);
  assert.match(files.get(java), /!enroll \|\| file\.getBaseFile\(\)\.exists\(\)/);
  const init = change('components/password_manager/core/browser/password_store/login_database.cc');
  assert.match(init, /!encryptor \|\| !encryptor->IsEncryptionAvailable\(\)[\s\S]*return false;[\s\S]*encryptor_ = std::move\(encryptor\)/);
});
