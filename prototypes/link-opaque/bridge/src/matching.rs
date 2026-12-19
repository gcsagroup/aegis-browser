//! 原生保存提示的只读索引。仅在成功解锁后建立，既不保存网站口令，也不发起网络请求。
//! 每个句柄使用独立随机密钥，拒绝把可跨会话关联或离线猜测的固定口令摘要写入磁盘。
use aegis_link_opaque::Error;
use hmac::{Hmac, KeyInit, Mac};
use rand::{TryRng, rngs::SysRng};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

type Tag = [u8; 32];

struct Directory {
    // 与 HMAC-SHA256 的输入块等长，直接使用固定长度的随机密钥。
    key: Zeroizing<[u8; 64]>,
    entries: BTreeMap<Tag, (u64, Zeroizing<Tag>)>,
    verified: Option<Instant>,
}

impl Directory {
    // 来源和用户名由已验证记录给出，沿用严格的 NUL 分隔，绝不折叠端口或用户名大小写。
    fn account(&self, realm: &[u8], user: &[u8]) -> Tag {
        let mut mac = Hmac::<Sha256>::new((&*self.key).into());
        mac.update(b"account\0");
        mac.update(realm);
        mac.update(&[0]);
        mac.update(user);
        mac.finalize().into_bytes().into()
    }

    fn password(&self, account: &Tag, password: &[u8]) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new((&*self.key).into());
        mac.update(b"password\0");
        mac.update(account);
        mac.update(password);
        mac
    }
}

/// 只有工作线程能写入已鉴别的记录。临界区不做网络、文件操作或回调。
#[derive(Default)]
pub(super) struct Matches(Mutex<Option<Directory>>);

impl Matches {
    /// 未授权的预备登录不创建密钥。初次完整目录验证通过前不回答查询。
    pub(super) fn unlock(&self) -> Result<(), Error> {
        let mut key = Zeroizing::new([0; 64]);
        SysRng.try_fill_bytes(&mut key[..]).map_err(|_| Error)?;
        *self.0.lock().map_err(|_| Error)? = Some(Directory {
            key,
            entries: BTreeMap::new(),
            verified: None,
        });
        Ok(())
    }

    /// 只接收通过条目身份及版本核对的解密结果，或已成功提交的同一条记录。
    pub(super) fn remember(
        &self,
        realm: &str,
        user: &str,
        password: &[u8],
        version: u64,
    ) -> Result<(), Error> {
        let mut guard = self.0.lock().map_err(|_| Error)?;
        let dir = guard.as_mut().ok_or(Error)?;
        let id = dir.account(realm.as_bytes(), user.as_bytes());
        let tag = dir.password(&id, password).finalize().into_bytes();
        dir.entries
            .insert(id, (version, Zeroizing::new(tag.into())));
        Ok(())
    }

    /// 只有完整刷新才延长有效期，局部读取不代表账号仍持有整库授权。
    pub(super) fn refreshed(&self) -> Result<(), Error> {
        self.0
            .lock()
            .map_err(|_| Error)?
            .as_mut()
            .ok_or(Error)?
            .verified = Some(Instant::now());
        Ok(())
    }

    /// 目录长时间未能续期时沿用原生提示。只返回已验证的版本号和常量时间比对结果。
    pub(super) fn compare(
        &self,
        realm: &[u8],
        user: &[u8],
        password: &[u8],
    ) -> Option<(u64, bool)> {
        if !realm.starts_with(b"https://")
            || !realm.ends_with(b"/")
            || [realm, user, password]
                .iter()
                .any(|v| v.is_empty() || v.contains(&0) || std::str::from_utf8(v).is_err())
        {
            return None;
        }
        let guard = self.0.lock().ok()?;
        let dir = guard.as_ref()?;
        if dir.verified?.elapsed() > Duration::from_secs(90) {
            return None;
        }
        let id = dir.account(realm, user);
        let (version, saved) = dir.entries.get(&id)?;
        Some((
            *version,
            dir.password(&id, password).verify_slice(&saved[..]).is_ok(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 自动填充与手动输入使用同一个精确匹配。不同来源、不同大小写及未完成同步不能消音。
    #[test]
    fn compare_only_verified_records_in_current_session() {
        let cache = Matches::default();
        let lookup = |value: &[u8]| cache.compare(b"https://one/", b"User", value);
        assert_eq!(lookup(b"sample"), None);
        cache.unlock().unwrap();
        cache
            .remember("https://one/", "User", b"sample", 4)
            .unwrap();
        assert_eq!(lookup(b"sample"), None);
        cache.refreshed().unwrap();
        assert_eq!(lookup(b"sample"), Some((4, true)));
        assert_eq!(lookup(b"changed"), Some((4, false)));
        for origin in [
            b"https://one:9443/".as_slice(),
            b"http://one/",
            b"https://sub.one/",
        ] {
            assert_eq!(cache.compare(origin, b"User", b"sample"), None);
        }
        assert_eq!(cache.compare(b"https://one/", b"user", b"sample"), None);
        assert_eq!(lookup(b"sample\0"), None);
        cache
            .remember("https://one/", "User", b"changed", 5)
            .unwrap();
        assert_eq!(lookup(b"sample"), Some((5, false)));
        assert_eq!(lookup(b"changed"), Some((5, true)));
        cache.0.lock().unwrap().as_mut().unwrap().verified =
            Some(Instant::now() - Duration::from_secs(100));
        assert_eq!(lookup(b"changed"), None);
        cache.unlock().unwrap();
        cache.refreshed().unwrap();
        assert_eq!(lookup(b"changed"), None);
    }
}
