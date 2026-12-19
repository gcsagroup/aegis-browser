//! 登录期间用版本、加密用户名和会话内标签判断填充候选及重复提交。填充重新取得服务端授权和同源密文，
//! 不向 Chromium 磁盘库导入远端密码，也不把浏览过的网址交给 Link。
use super::job::{Bytes, Channel, Event, Input, utf8};
use aegis_link_opaque::{
    Error,
    native::{Device, Host, Recovery, RecoveryChoice, Unlocked, account_binding},
};
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};
use zeroize::{Zeroize, Zeroizing};

type Id = [u8; 32];

struct Entry {
    version: u64,
    site: Id,
    encrypted_name: Vec<u8>,
}

#[derive(Default)]
struct Index {
    entries: BTreeMap<Id, Entry>,
    refreshed: Option<Instant>,
}

impl Index {
    fn version(&self, id: &Id) -> u64 {
        self.entries.get(id).map_or(0, |entry| entry.version)
    }
    fn remember(
        &mut self,
        vault: &Unlocked<'_>,
        id: Id,
        version: u64,
        realm: &str,
        user: &str,
    ) -> Result<(), Error> {
        if self.entries.len() >= 10000 && !self.entries.contains_key(&id) {
            return Err(Error);
        }
        self.entries.insert(
            id,
            Entry {
                version,
                site: site_tag(vault, realm)?,
                encrypted_name: vault.seal_username(&id, version, user)?,
            },
        );
        Ok(())
    }
    // 仅比较来源标签，不保存明文网址、用户名和密码。
    fn matches(&self, site: Id) -> impl Iterator<Item = (&Id, &Entry)> {
        self.entries
            .iter()
            .filter(move |(_, entry)| entry.site == site)
    }
}

fn site_tag(vault: &Unlocked<'_>, realm: &str) -> Result<Id, Error> {
    vault.login_id(realm, "aegis-link/site-index/v1")
}

fn fields(data: &[u8]) -> Result<(&str, &str, &[u8]), Error> {
    let mut fields = data.splitn(3, |b| *b == 0);
    let realm = utf8(fields.next().ok_or(Error)?)?;
    let user = utf8(fields.next().ok_or(Error)?)?;
    let secret = fields.next().ok_or(Error)?;
    if secret.contains(&0) || secret.len() > 4096 {
        return Err(Error);
    }
    utf8(secret)?;
    Ok((realm, user, secret))
}

// 密文同时保护来源与账号。必须重新派生索引，禁止通过替换目录把密码交给其他来源。
pub(super) fn checked(vault: &Unlocked<'_>, id: [u8; 32], record: &[u8]) -> Result<Bytes, Error> {
    let (realm, user, password) = fields(record)?;
    if password.is_empty() || vault.login_id(realm, user)? != id {
        return Err(Error);
    }
    Ok(Bytes::new(password.to_vec()))
}

// 命令 7 只用于对已经比对过的条目确认更新。版本头不进入密文，不能退化为无条件写入。
fn update_record(record: &[u8]) -> Result<(u64, &[u8]), Error> {
    let (bytes, data) = record.split_first_chunk::<8>().ok_or(Error)?;
    let version = u64::from_be_bytes(*bytes);
    if version == 0 {
        return Err(Error);
    }
    Ok((version, data))
}

impl Channel {
    // 完整校验身份后同时更新填充目录和提示索引，避免只刷新了其中一个。
    fn remember(
        &self,
        vault: &Unlocked<'_>,
        known: &mut Index,
        id: Id,
        version: u64,
        data: &[u8],
    ) -> Result<(), Error> {
        let (realm, user, secret) = fields(data)?;
        known.remember(vault, id, version, realm, user)?;
        self.matches
            .upgrade()
            .ok_or(Error)?
            .remember(realm, user, secret, version)
    }
    fn refresh(
        &mut self,
        vault: &Unlocked<'_>,
        known: &mut Index,
        renew: bool,
    ) -> Result<(), Error> {
        let mut after = None;
        loop {
            let rows = if renew && after.is_none() {
                vault.renew_page(self)?
            } else {
                vault.list(self, after)?
            };
            for &(id, version) in &rows {
                let old = known.version(&id);
                if version < old {
                    return Err(Error);
                }
                if version > old {
                    let (actual, data) = vault.load(self, id, version)?;
                    checked(vault, id, &data)?;
                    self.remember(vault, known, id, actual, &data)?;
                }
                after = Some(id);
            }
            // 目录每页最多 100 条。空页绝不能删除已验证的版本下限。
            if rows.len() < 100 {
                known.refreshed = Some(Instant::now());
                self.matches.upgrade().ok_or(Error)?.refreshed()?;
                return Ok(());
            }
        }
    }

    // 只交付同源账号名，按现有 10000 条索引上限及每条 1024 字节限额分配。
    // 仍使用命令 4 对实际选中的一条重新授权，避免候选越多、提前解密的密码越多。
    fn suggestions(
        &mut self,
        vault: &Unlocked<'_>,
        known: &mut Index,
        realm: &str,
    ) -> Result<Bytes, Error> {
        let site = site_tag(vault, realm)?;
        if known
            .refreshed
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(4))
        {
            self.refresh(vault, known, false)?;
        }
        let size = known
            .matches(site)
            .map(|(_, e)| e.encrypted_name.len())
            .sum();
        let mut result = Bytes::new(Vec::with_capacity(size));
        for (id, entry) in known.matches(site) {
            let user = vault.open_username(realm, id, entry.version, &entry.encrypted_name)?;
            result.extend_from_slice(&user);
            result.push(0);
        }
        Ok(result)
    }

    fn command(
        &mut self,
        vault: &Unlocked<'_>,
        known: &mut Index,
        cmd: &[u8],
    ) -> Result<(Event, Bytes), Error> {
        let synced = (Event::Synced, Bytes::default());
        if cmd == [1] {
            self.refresh(vault, known, true)?;
            return Ok(synced);
        }
        let (kind, record) = cmd.split_first().ok_or(Error)?;
        if *kind == 6 {
            return Ok((
                Event::Delivered,
                self.suggestions(vault, known, utf8(record)?)?,
            ));
        }
        let (expected, record) = if *kind == 7 {
            update_record(record)?
        } else {
            (0, record)
        };
        let (realm, user, secret) = fields(record)?;
        let id = vault.login_id(realm, user)?;
        let old = known.version(&id);
        match kind {
            4 if secret.is_empty() => {
                let (version, data) = vault.load(self, id, old.max(1))?;
                let password = checked(vault, id, &data)?;
                self.remember(vault, known, id, version, &data)?;
                Ok((Event::Delivered, password))
            }
            2 | 3 | 7 if !secret.is_empty() => {
                // 用户确认后仍可能排在一次刷新之后。已观察到冲突时不再写入，保留较新版本。
                if *kind == 7 && expected != old {
                    return Ok(synced);
                }
                // 新增不能覆盖异机已有记录。更新仅从本次会话成功验证的版本递增。
                let version = if *kind == 2 {
                    1
                } else {
                    old.checked_add(1).ok_or(Error)?
                };
                vault.save(self, id, version, record)?;
                self.remember(vault, known, id, version, record)?;
                Ok(synced)
            }
            _ => Err(Error),
        }
    }

    /// 两个独立 OPAQUE 域使用同一次原生输入。只有双方证明通过后才允许同步。
    pub(super) fn login(&mut self, mut input: Input) -> Result<(Event, Bytes), Error> {
        // 恢复入口只接收后台核验的稳定账号和受保护的现有种子，不接收
        // 密码、恢复码或网页参数，也不能借此创建新会话。
        let resume = input.mode == 7;
        // 首次开启与恢复均不接受任何口令。只有普通登录能生成待确认材料。
        let settings = matches!(input.mode, 10 | 11);
        let (owner, mut seed) = if settings {
            if input.password.is_empty()
                || !input.user.is_empty()
                || !input.realm.is_empty()
                || (input.mode == 10 && !input.extra.is_empty())
            {
                return Err(Error);
            }
            (
                utf8(&input.owner)?.to_owned(),
                std::mem::take(&mut input.seed),
            )
        } else if resume || input.mode == 8 {
            if !input.user.is_empty()
                || !input.password.is_empty()
                || !input.extra.is_empty()
                || !input.realm.is_empty()
            {
                return Err(Error);
            }
            (
                utf8(&input.owner)?.to_owned(),
                std::mem::take(&mut input.seed),
            )
        } else {
            match self.authenticate(utf8(&input.user)?, &input.password)? {
                super::account::Authentication::AccountOnly(binding) => {
                    return Ok((Event::AccountOnly, binding));
                }
                super::account::Authentication::Vault(owner, seed) => (owner, seed),
            }
        };
        // 浏览器核对会话后明确给出同步选择。缺少选择位绝不视作已同意。
        let prepare = if input.mode == 6 {
            match seed.pop() {
                Some(0) => true,
                Some(1) => false,
                _ => return Err(Error),
            }
        } else {
            false
        };
        let device = Device::restore(Zeroizing::new(seed[..].try_into().map_err(|_| Error)?));
        drop(seed);
        let owner = account_binding(&owner)?;
        if prepare {
            // 两台设备同时预备空库时，只有一份候选记录能胜出。只在原始登录
            // 还有效且宿主确认临时错误时重做一次完整证明，不复用已消费的挑战。
            if let Err(error) = Unlocked::prepare_sync(self, &device, owner, &input.password) {
                if !self.retry_transport(0) {
                    return Err(error);
                }
                Unlocked::prepare_sync(self, &device, owner, &input.password)?;
            }
            return Ok((Event::Done, Bytes::default()));
        }
        let vault = if settings {
            // 重新开始使用专用模式，缺失或无效的恢复码不会切换到该模式。
            let choice = if input.mode == 10 {
                RecoveryChoice::StartOver
            } else {
                RecoveryChoice::FromBackup(Recovery::parse(utf8(&input.extra)?)?)
            };
            input.extra.zeroize();
            Unlocked::restore_settings(self, &device, owner, &input.password, choice)?
        } else if resume {
            Unlocked::resume(self, &device, owner)?
        } else if input.mode == 8 {
            Unlocked::enable_sync(self, &device, owner)?
        } else {
            Unlocked::sign_in(self, &device, owner, &input.password)?
        };
        input.password.zeroize();
        self.matches.upgrade().ok_or(Error)?.unlock()?;
        let mut known = Index::default();
        self.refresh(&vault, &mut known, false)?;
        // 登录和首次同意均不得将密钥交给 UI。仅用户中心主动备份时能触发 Backup。
        let mut next = (Event::Ready, Bytes::default());
        loop {
            self.deadline = Instant::now() + Duration::from_secs(330);
            let delivered = next.0 == Event::Delivered;
            let cmd = self.exchange(next.0, next.1)?;
            if delivered {
                if cmd[..] != [5] {
                    return Err(Error);
                }
                next = (Event::Synced, Bytes::default());
                continue;
            }
            self.deadline = Instant::now() + Duration::from_secs(180);
            next = self.command(&vault, &mut known, &cmd)?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    // 在任何网络事件前拒绝混淆输入。恢复和主动开启均不能夹带口令或网站账号。
    #[test]
    fn consent_and_resume_reject_mixed_credentials() {
        for (mode, password, user) in [(7, "secret", ""), (8, "secret", ""), (8, "", "site-user")] {
            let input = Input {
                mode,
                owner: Bytes::new(b"fixture".to_vec()),
                seed: Bytes::new(vec![42; 32]),
                password: Bytes::new(password.as_bytes().to_vec()),
                extra: Bytes::default(),
                realm: Bytes::default(),
                user: Bytes::new(user.as_bytes().to_vec()),
            };
            let job = crate::job::launch(input).unwrap();
            let (event, bytes) = job.events.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(event == Event::Failure && bytes.is_empty());
        }
    }

    // 同源账号不因超过旧的 16 条限制而全部消失，其他来源不混入。
    #[test]
    fn origin_index_does_not_pick_a_winner() {
        let mut idx = Index::default();
        assert_eq!(idx.matches([1; 32]).count(), 0);
        for i in 1..=19 {
            idx.entries.insert(
                [i; 32],
                Entry {
                    version: 1,
                    site: [1; 32],
                    encrypted_name: vec![],
                },
            );
        }
        assert_eq!(idx.matches([2; 32]).count(), 0);
        assert_eq!(idx.matches([1; 32]).count(), 19);
    }
    // 更新必须带原提示中的非零版本，不允许截断版本或把版本混入记录。
    #[test]
    fn update_is_bound_to_version() {
        assert!(update_record(&[1; 7]).is_err());
        assert!(update_record(&[0; 8]).is_err());
        let (version, data) = update_record(b"\0\0\0\0\0\0\x01\x02entry").unwrap();
        assert_eq!(version, 258);
        assert_eq!(data, b"entry");
    }
    // 缺字段、内嵌分隔符和非 UTF-8 一律拒绝，避免跨来源或截断解析。
    #[test]
    fn strict_record_boundaries() {
        assert!(fields(b"https://site/\0alice").is_err());
        assert!(fields(b"https://site/\0alice\0a\0b").is_err());
        assert!(fields(b"a\0b\0\xff").is_err());
        assert_eq!(fields(b"https://site/\0alice\0p").unwrap().2, b"p");
    }
}
