//! 仅原生端处理主密钥、离线恢复码和单条 AEAD。账号密码、设备私钥及主密钥不进入传输结构。
use super::{Error, Secret};
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use ed25519_dalek::{Signer, SigningKey};
use hkdf::Hkdf;
use rand::{TryRng, rngs::SysRng};
use sha2_10::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

fn random<const N: usize>() -> Result<[u8; N], Error> {
    let mut bytes = [0; N];
    SysRng.try_fill_bytes(&mut bytes).map_err(|_| Error)?;
    Ok(bytes)
}

/// 设备种子只能由当前 Profile 的系统保护层封存。封存失败则本次注册失败，禁止临时明文回退。
pub struct Device(SigningKey);
impl Device {
    /// 首次注册时由宿主提供受系统保护的写入操作。服务端只接收公钥。
    pub fn create(protect: impl FnOnce(&[u8; 32]) -> Result<(), Error>) -> Result<Self, Error> {
        let seed = Secret::new(random()?);
        protect(&seed)?;
        Ok(Self::restore(seed))
    }
    /// 仅接收通过系统解锁并匹配当前 Profile、账号和环境的种子。
    pub fn restore(seed: Zeroizing<[u8; 32]>) -> Self {
        Self(SigningKey::from_bytes(&seed))
    }
    /// 设备管理使用不可逆的公开标识。
    pub fn public(&self) -> [u8; 32] {
        self.0.verifying_key().to_bytes()
    }
    // 操作系统保护的种子只在本机使用。通过独立的 HKDF 域派生本次登录
    // 的封装密钥，设备签名、公钥和其他会话的封装都不能代替它。
    fn resume_key(&self, session: &[u8; 32]) -> Result<Secret, Error> {
        let seed = Secret::new(self.0.to_bytes());
        derive(&seed, session, b"aegis-link/vault/resume-device/v1")
    }
    // 恢复跨登录会话，仅绑定原设备和原库。禁止复用签名、待确认或会话封装用途。
    fn recovery_key(&self, vault: &[u8; 32]) -> Result<Secret, Error> {
        let seed = Secret::new(self.0.to_bytes());
        derive(&seed, vault, b"aegis-link/vault/recovery-device/v1")
    }
    pub(super) fn sign(&self, msg: &[u8]) -> [u8; 64] {
        self.0.sign(msg).to_bytes()
    }
}

/// 待用户离线备份的随机恢复码。只有用户主动备份时才显示并回输确认。
pub struct Backup(Secret);
/// 已回验的新恢复密钥。无法从已有恢复码直接构造，防止轮换时重复使用。
pub struct Confirmed(Secret);
/// 恢复输入只在本次操作中存活，校验和仅用于发现误输入，真正的验证依赖 AEAD。
pub struct Recovery(Secret);

const ALPHABET: &[u8] = b"0123456789ABCDEF";

impl Backup {
    // 仅供首次原子建库使用。恢复路径绝不跳过回输确认。
    pub(super) fn for_new_account(self) -> Confirmed {
        Confirmed(self.0)
    }

    /// 生成 256 位独立随机材料。UI 只能向用户展示一次，禁止日志和自动剪贴板。
    pub fn generate() -> Result<Self, Error> {
        Ok(Self(Secret::new(random()?)))
    }
    /// 固定九组十六进制，每组八位，最后一组是校验和。
    pub fn display(&self) -> Zeroizing<String> {
        let sum = Zeroizing::new(<[u8; 32]>::from(Sha256::digest(&self.0[..])));
        let mut out = Zeroizing::new(String::with_capacity(80));
        for (i, b) in self.0.iter().chain(&sum[..4]).enumerate() {
            if i != 0 && i % 4 == 0 {
                out.push('-')
            }
            out.push(ALPHABET[(b >> 4) as usize] as char);
            out.push(ALPHABET[(b & 15) as usize] as char);
        }
        out
    }
    /// 使用完整回输做常量时间比较，关闭窗口或输错时销毁本次备份。
    pub fn confirm(self, input: &str) -> Result<Confirmed, Error> {
        let parsed = Recovery::parse(input)?;
        if !bool::from(self.0.ct_eq(&parsed.0[..])) {
            return Err(Error);
        }
        Ok(Confirmed(self.0))
    }
}

impl Recovery {
    /// 严格识别固定格式，不接受截断、错误分隔符或附加数据。
    pub fn parse(input: &str) -> Result<Self, Error> {
        if input.len() != 80 {
            return Err(Error);
        }
        let mut bytes = Zeroizing::new([0u8; 36]);
        let mut count = 0;
        for (i, b) in input.bytes().enumerate() {
            if i % 9 == 8 {
                if b != b'-' {
                    return Err(Error);
                }
                continue;
            }
            let n = ALPHABET
                .iter()
                .position(|v| *v == b.to_ascii_uppercase())
                .ok_or(Error)? as u8;
            bytes[count / 2] = (bytes[count / 2] << 4) | n;
            count += 1;
        }
        let digest = Zeroizing::new(<[u8; 32]>::from(Sha256::digest(&bytes[..32])));
        if !bool::from(digest[..4].ct_eq(&bytes[32..])) {
            return Err(Error);
        }
        Ok(Self(Secret::new(
            bytes[..32].try_into().map_err(|_| Error)?,
        )))
    }
}

// 固定长度上下文同时绑定 HKDF info 与 AAD。封装版本随恢复递增；条目只绑定自身版本。
#[derive(Clone, PartialEq, Eq)]
pub(super) struct Scope {
    pub owner: [u8; 32],
    pub vault: [u8; 32],
    pub revision: u64,
}
impl Scope {
    fn aad(&self, kind: &[u8], id: &[u8], version: u64) -> Vec<u8> {
        [
            b"aegis-link/vault/v1/" as &[u8],
            kind,
            &self.owner,
            &self.vault,
            id,
            &version.to_be_bytes(),
        ]
        .concat()
    }
    // 未开启同步时只暂存密码库 OPAQUE 的导出值密文。与会话恢复主密钥
    // 使用独立用途及认证数据，另一设备、账号、会话或版本均无法复用。
    pub(super) fn seal_pending(
        &self,
        device: &Device,
        session: &[u8; 32],
        export: &Secret,
    ) -> Result<Vec<u8>, Error> {
        let aad = self.aad(b"pending-export", session, self.revision);
        encrypt(&device.resume_key(session)?, &aad, &export[..])
    }
    pub(super) fn open_pending(
        &self,
        device: &Device,
        session: &[u8; 32],
        wrap: &[u8],
    ) -> Result<Secret, Error> {
        if wrap.len() != 76 {
            return Err(Error);
        }
        let aad = self.aad(b"pending-export", session, self.revision);
        let data = decrypt(&device.resume_key(session)?, &aad, wrap)?;
        Ok(Secret::new(data[..].try_into().map_err(|_| Error)?))
    }
    pub fn create(&self) -> Result<Keys, Error> {
        if self.revision != 1 {
            return Err(Error);
        }
        Ok(Keys {
            scope: self.clone(),
            master: Secret::new(random()?),
        })
    }
    pub fn unlock(&self, export: &Secret, wrap: &[u8]) -> Result<Keys, Error> {
        self.open(export, b"password", self.revision, wrap)
    }
    // 只解开当前会话、账号、库和版本的封装，后续仍要向 Link 证明持有主密钥。
    pub fn resume(&self, device: &Device, session: &[u8; 32], wrap: &[u8]) -> Result<Keys, Error> {
        if wrap.len() != 76 {
            return Err(Error);
        }
        self.open(&device.resume_key(session)?, b"resume", self.revision, wrap)
    }
    // 主密钥跨改密保持不变。版本零表示绑定库生命周期，不能与任一会话封装互换。
    pub fn restore_device(&self, device: &Device, wrap: &[u8]) -> Result<Keys, Error> {
        if self.revision < 2 || wrap.len() != 76 {
            return Err(Error);
        }
        self.open(
            &device.recovery_key(&self.vault)?,
            b"device-recovery",
            0,
            wrap,
        )
    }
    pub fn recover(&self, old: Recovery, revision: u64, wrap: &[u8]) -> Result<Keys, Error> {
        if revision == 0 || revision >= self.revision {
            return Err(Error);
        }
        self.open(&old.0, b"recovery", revision, wrap)
    }
    fn open(
        &self,
        secret: &Secret,
        kind: &[u8],
        revision: u64,
        wrap: &[u8],
    ) -> Result<Keys, Error> {
        let plain = decrypt(secret, &self.aad(kind, &[], revision), wrap)?;
        let master = Secret::new(plain[..].try_into().map_err(|_| Error)?);
        Ok(Keys {
            scope: self.clone(),
            master,
        })
    }
}

pub(super) struct Keys {
    pub scope: Scope,
    master: Secret,
}
impl Keys {
    // 仅密码登录成功时建立。密文随服务端会话销毁，绝不在本机保存主密钥副本。
    pub fn resume_wrap(&self, device: &Device, session: &[u8; 32]) -> Result<Vec<u8>, Error> {
        self.checked_wrap(&device.resume_key(session)?, b"resume", self.scope.revision)
    }
    // 设备封装不含账号口令，不依赖可撤销的会话，解密必须持有本机受系统保护的种子。
    pub fn device_wrap(&self, device: &Device) -> Result<Vec<u8>, Error> {
        self.checked_wrap(
            &device.recovery_key(&self.scope.vault)?,
            b"device-recovery",
            0,
        )
    }
    pub fn backup_wrap(&self, backup: Confirmed) -> Result<Vec<u8>, Error> {
        self.checked_wrap(&backup.0, b"recovery", self.scope.revision)
    }
    pub fn password_wrap(&self, export: &Secret) -> Result<Vec<u8>, Error> {
        self.checked_wrap(export, b"password", self.scope.revision)
    }
    // 正常改密只回读并更换密码封装，恢复码由单独的版本保护。
    pub fn rewrap(&self, export: &Secret) -> Result<Vec<u8>, Error> {
        let revision = self.scope.revision.checked_add(1).ok_or(Error)?;
        self.checked_wrap(export, b"password", revision)
    }
    pub fn login_id(&self, realm: &str, user: &str) -> Result<[u8; 32], Error> {
        if !realm.starts_with("https://")
            || !realm.ends_with('/')
            || realm.len() > 2048
            || user.is_empty()
            || user.len() > 1024
            || realm.contains('\0')
            || user.contains('\0')
        {
            return Err(Error);
        }
        let info = self.scope.aad(
            b"site",
            &[realm.as_bytes(), b"\0", user.as_bytes()].concat(),
            0,
        );
        Ok(*derive(&self.master, &self.scope.vault, &info)?)
    }
    fn checked_wrap(&self, key: &Secret, kind: &[u8], revision: u64) -> Result<Vec<u8>, Error> {
        let aad = self.scope.aad(kind, &[], revision);
        let wrap = encrypt(key, &aad, &self.master[..])?;
        let check = decrypt(key, &aad, &wrap)?;
        if !bool::from(check.ct_eq(&self.master[..])) {
            return Err(Error);
        }
        Ok(wrap)
    }
    // 每次提交前均实际解封两份副本，确认轮换不会提交无法恢复的组合。
    pub fn wraps(&self, export: &Secret, backup: Confirmed) -> Result<Vec<u8>, Error> {
        let mut out = self.signer()?.verifying_key().to_bytes().to_vec();
        for (kind, key) in [(b"password" as &[u8], export), (b"recovery", &backup.0)] {
            out.extend(self.checked_wrap(key, kind, self.scope.revision)?);
        }
        Ok(out)
    }

    // 签名密钥独立派生，恢复保持同一公钥。绝不使用主密钥直接签名。
    fn signer(&self) -> Result<SigningKey, Error> {
        let info = self.scope.aad(b"proof", &[], 0);
        let seed = derive(&self.master, &self.scope.vault, &info)?;
        Ok(SigningKey::from_bytes(&seed))
    }
    pub fn proof(&self, message: &[u8]) -> Result<[u8; 64], Error> {
        Ok(self.signer()?.sign(message).to_bytes())
    }
    pub fn seal(&self, id: &[u8; 32], version: u64, plain: &[u8]) -> Result<Vec<u8>, Error> {
        if version == 0 || version > i64::MAX as u64 || plain.is_empty() || plain.len() > 65536 - 44
        {
            return Err(Error);
        }
        encrypt(&self.master, &self.scope.aad(b"item", id, version), plain)
    }
    pub fn open(
        &self,
        id: &[u8; 32],
        version: u64,
        cipher: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, Error> {
        if version == 0 || version > i64::MAX as u64 || !(45..=65536).contains(&cipher.len()) {
            return Err(Error);
        }
        decrypt(&self.master, &self.scope.aad(b"item", id, version), cipher)
    }
}

impl super::Unlocked<'_> {
    /// 为已校验条目生成仅会话内使用的用户名密文。独立用途绑定账号、库、条目
    /// 和版本，不允许将其当作服务器条目，也不在索引保留网站口令。
    pub fn seal_username(&self, id: &[u8; 32], version: u64, user: &str) -> Result<Vec<u8>, Error> {
        if user.is_empty() || user.len() > 1024 || user.contains('\0') || version == 0 {
            return Err(Error);
        }
        encrypt(
            &self.keys.master,
            &self.keys.scope.aad(b"username", id, version),
            user.as_bytes(),
        )
    }

    /// 候选列表只向指定站点解封用户名。即便来源标签被替换，也要以用户名和
    /// 完整 HTTPS 来源重算条目标识，避免跨站列出账号。
    pub fn open_username(
        &self,
        realm: &str,
        id: &[u8; 32],
        version: u64,
        cipher: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, Error> {
        let plain = decrypt(
            &self.keys.master,
            &self.keys.scope.aad(b"username", id, version),
            cipher,
        )?;
        if self.login_id(realm, std::str::from_utf8(&plain).map_err(|_| Error)?)? != *id {
            return Err(Error);
        }
        Ok(plain)
    }
}

fn derive(secret: &Secret, salt: &[u8], info: &[u8]) -> Result<Secret, Error> {
    let mut key = Secret::new([0; 32]);
    Hkdf::<Sha256>::new(Some(salt), &secret[..])
        .expand(info, &mut key[..])
        .map_err(|_| Error)?;
    Ok(key)
}
fn aead(secret: &Secret, salt: &[u8], aad: &[u8]) -> Result<Aes256Gcm, Error> {
    let key = derive(secret, salt, aad)?;
    Aes256Gcm::new_from_slice(&key[..]).map_err(|_| Error)
}
// 帧为独立盐、随机 96 位 nonce、密文和完整 128 位标签，禁止截短。
fn encrypt(secret: &Secret, aad: &[u8], msg: &[u8]) -> Result<Vec<u8>, Error> {
    let salt = random::<16>()?;
    let nonce = random::<12>()?;
    let encrypted = aead(secret, &salt, aad)?
        .encrypt(Nonce::from_slice(&nonce), Payload { msg, aad })
        .map_err(|_| Error)?;
    Ok([&salt[..], &nonce, &encrypted].concat())
}
fn decrypt(secret: &Secret, aad: &[u8], frame: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
    if frame.len() < 45 {
        return Err(Error);
    }
    let bytes = aead(secret, &frame[..16], aad)?
        .decrypt(
            Nonce::from_slice(&frame[16..28]),
            Payload {
                msg: &frame[28..],
                aad,
            },
        )
        .map_err(|_| Error)?;
    Ok(Zeroizing::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    // 会话轮换、复制到另一设备、改密或篡改后，旧封装都不能解锁。
    #[test]
    fn resume_is_session_device_and_revision_bound() {
        let mut scope = Scope {
            owner: [1; 32],
            vault: [2; 32],
            revision: 1,
        };
        let keys = scope.create().unwrap();
        let device = Device::create(|_| Ok(())).unwrap();
        let other = Device::create(|_| Ok(())).unwrap();
        let tag = [3; 32];
        let mut wrap = keys.resume_wrap(&device, &tag).unwrap();
        let opened = scope.resume(&device, &tag, &wrap).unwrap();
        assert_eq!(keys.proof(b"test").unwrap(), opened.proof(b"test").unwrap());
        assert!(scope.resume(&other, &tag, &wrap).is_err());
        assert!(scope.resume(&device, &[4; 32], &wrap).is_err());
        scope.revision += 1;
        assert!(scope.resume(&device, &tag, &wrap).is_err());
        scope.revision -= 1;
        wrap[38] ^= 1;
        assert!(scope.resume(&device, &tag, &wrap).is_err());
    }
    // 原设备可跨凭据版本找回同一主密钥，跨账号、跨库、跨设备及篡改全部拒绝。
    #[test]
    fn device_recovery_is_not_a_session_or_offline_backup() {
        let mut s = Scope {
            owner: [7; 32],
            vault: [8; 32],
            revision: 1,
        };
        let device = Device::create(|_| Ok(())).unwrap();
        let other = Device::create(|_| Ok(())).unwrap();
        let keys = s.create().unwrap();
        let mut sealed = keys.device_wrap(&device).unwrap();
        assert!(s.restore_device(&device, &sealed).is_err());
        s.revision = 4;
        let old = s.restore_device(&device, &sealed).unwrap();
        assert_eq!(
            old.proof(b"verify").unwrap(),
            keys.proof(b"verify").unwrap()
        );
        assert!(s.restore_device(&other, &sealed).is_err());
        assert!(s.resume(&device, &s.vault, &sealed).is_err());
        assert!(
            s.restore_device(&device, &keys.resume_wrap(&device, &s.vault).unwrap())
                .is_err()
        );
        s.owner[0] ^= 1;
        assert!(s.restore_device(&device, &sealed).is_err());
        s.owner[0] ^= 1;
        s.vault[0] ^= 1;
        assert!(s.restore_device(&device, &sealed).is_err());
        s.vault[0] ^= 1;
        sealed[12] ^= 1;
        assert!(s.restore_device(&device, &sealed).is_err());
    }
    // 用户名缓存与网站密码分域，篡改来源、端口、版本或密文均不得产生候选。
    #[test]
    fn username_cache_is_origin_and_version_bound() {
        let keys = Scope {
            owner: [1; 32],
            vault: [2; 32],
            revision: 1,
        }
        .create()
        .unwrap();
        let device = Device::create(|_| Ok(())).unwrap();
        let vault = super::super::Unlocked {
            device: &device,
            keys,
        };
        let site = "https://site.test/";
        let id = vault.login_id(site, "User").unwrap();
        let mut cipher = vault.seal_username(&id, 2, "User").unwrap();
        assert_eq!(
            &vault.open_username(site, &id, 2, &cipher).unwrap()[..],
            b"User"
        );
        assert!(
            vault
                .open_username("https://site.test:444/", &id, 2, &cipher)
                .is_err()
        );
        assert!(vault.open_username(site, &id, 1, &cipher).is_err());
        assert!(vault.keys.open(&id, 2, &cipher).is_err());
        cipher[1] ^= 1;
        assert!(vault.open_username(site, &id, 2, &cipher).is_err());
    }
    // 旧封装不跨账号或版本复用，恢复后保留条目，错误密钥与被篡改条目均不可用。
    #[test]
    fn rotation_preserves_items_only() {
        let mut s = Scope {
            owner: [3; 32],
            vault: [4; 32],
            revision: 1,
        };
        let k = s.create().unwrap();
        let backup = Backup::generate().unwrap();
        let code = backup.display();
        assert!(Backup::generate().unwrap().confirm(&code).is_err());
        assert!(Recovery::parse(&code[..79]).is_err());
        let export = Secret::new([8; 32]);
        let record = k.wraps(&export, backup.confirm(&code).unwrap()).unwrap();
        let mut item = k.seal(&[7; 32], 1, b"synthetic").unwrap();
        assert!(s.unlock(&export, &record[32..108]).is_ok());
        assert!(s.unlock(&export, &record[108..]).is_err());
        s.owner[0] ^= 1;
        assert!(s.unlock(&export, &record[32..108]).is_err());
        s.owner[0] ^= 1;
        s.revision += 1;
        assert!(s.unlock(&export, &record[32..108]).is_err());
        assert!(
            s.recover(
                Recovery::parse(&Backup::generate().unwrap().display()).unwrap(),
                1,
                &record[108..]
            )
            .is_err()
        );
        let recovered = s
            .recover(Recovery::parse(&code).unwrap(), 1, &record[108..])
            .unwrap();
        assert_eq!(
            &recovered.open(&[7; 32], 1, &item).unwrap()[..],
            b"synthetic"
        );
        assert!(recovered.open(&[7; 32], 2, &item).is_err());
        assert!(recovered.open(&[6; 32], 1, &item).is_err());
        item[30] ^= 1;
        assert!(recovered.open(&[7; 32], 1, &item).is_err());
        assert!(Device::create(|_| Err(Error)).is_err());
    }
}

#[cfg(test)]
mod pending_tests {
    use super::*;
    // 未同意时的封装不能充当已授权的恢复封装，也不能跨设备、账号、版本或登录重放。
    #[test]
    fn pending_is_separate_from_master_and_session_bound() {
        let device = Device::restore(Secret::new([3; 32]));
        let mut scope = Scope {
            owner: [4; 32],
            vault: [5; 32],
            revision: 1,
        };
        let tag = [6; 32];
        let export = Secret::new([7; 32]);
        let mut wrap = scope.seal_pending(&device, &tag, &export).unwrap();
        assert_eq!(
            scope.open_pending(&device, &tag, &wrap).unwrap()[..],
            export[..]
        );
        assert!(scope.resume(&device, &tag, &wrap).is_err());
        assert!(scope.open_pending(&device, &[9; 32], &wrap).is_err());
        assert!(
            scope
                .open_pending(&Device::restore(Secret::new([9; 32])), &tag, &wrap)
                .is_err()
        );
        scope.owner[0] ^= 1;
        assert!(scope.open_pending(&device, &tag, &wrap).is_err());
        scope.owner[0] ^= 1;
        scope.revision += 1;
        assert!(scope.open_pending(&device, &tag, &wrap).is_err());
        scope.revision -= 1;
        wrap[0] ^= 1;
        assert!(scope.open_pending(&device, &tag, &wrap).is_err());
    }
}
