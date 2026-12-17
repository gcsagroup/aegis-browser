//! 原生密码库仅用于互通验证，网页构建不导出该模块。

use crate::{
    Error, Login, Registration,
    protocol::{Purpose, Secret},
};
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use hkdf::Hkdf;
use rand::{TryRng, rngs::SysRng};
use sha2_10::Sha256;
use zeroize::Zeroizing;

/// 暂存原生密码库的独立注册记录。建库密钥只从服务端确认的试登录中获取。
pub fn register(state: Registration, id: &[u8; 32], response: &[u8]) -> Result<Vec<u8>, Error> {
    Ok(state.finalize(Purpose::Vault, id, response)?.0)
}

/// 一轮授权持有的本地封装能力。原型只支持一个固定版本和一条合成记录。
pub struct Unlock {
    secret: Secret,
    id: [u8; 32],
}

impl Unlock {
    /// 验证 KE2 并等待传输层确认 KE3 被接受。确认失败时导出值随栈帧销毁。
    pub fn authenticate(
        state: Login,
        id: [u8; 32],
        response: &[u8],
        confirm: impl FnOnce(&[u8]) -> Result<(), Error>,
    ) -> Result<Self, Error> {
        let (ke3, secret) = state.finalize(Purpose::Vault, &id, response)?;
        confirm(&ke3)?;
        Ok(Self { secret, id })
    }

    /// 用独立随机主密钥保护一条测试资料。固定长度封装置于前缀，不能当作正式同步格式。
    pub fn seal(&self, plain: &[u8]) -> Result<Vec<u8>, Error> {
        if plain.is_empty() || plain.len() > 65536 {
            return Err(Error);
        }
        let mut master = Secret::default();
        SysRng.try_fill_bytes(&mut *master).map_err(|_| Error)?;
        let mut result = seal_part(&*self.secret, &self.id, b"wrap", &*master)?;
        result.extend(seal_part(&*master, &self.id, b"item", plain)?);
        Ok(result)
    }

    /// 先验证主密钥封装，再校验条目。篡改、截断和跨库替换都返回同一错误。
    pub fn open(&self, data: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
        const WRAP: usize = HEADER + 32 + TAG;
        if data.len() <= WRAP + HEADER + TAG || data.len() > WRAP + HEADER + TAG + 65536 {
            return Err(Error);
        }
        let master = open_part(&*self.secret, &self.id, b"wrap", &data[..WRAP])?;
        open_part(&master, &self.id, b"item", &data[WRAP..])
    }
}

const HEADER: usize = 16 + 12;
const TAG: usize = 16;

// 固定测试域、用途和随机凭据 ID 参与派生。每次封装都独立抽取盐和 nonce。
fn cipher(secret: &[u8], id: &[u8; 32], purpose: &[u8], salt: &[u8]) -> Result<Aes256Gcm, Error> {
    let mut key = Secret::default();
    let info = [b"aegis-p0/vault/".as_slice(), purpose, id].concat();
    Hkdf::<Sha256>::new(Some(salt), secret)
        .expand(&info, &mut *key)
        .map_err(|_| Error)?;
    Aes256Gcm::new_from_slice(&*key).map_err(|_| Error)
}

fn seal_part(secret: &[u8], id: &[u8; 32], purpose: &[u8], plain: &[u8]) -> Result<Vec<u8>, Error> {
    let mut header = [0u8; HEADER];
    SysRng.try_fill_bytes(&mut header).map_err(|_| Error)?;
    let key = cipher(secret, id, purpose, &header[..16])?;
    let nonce = Nonce::from_slice(&header[16..]);
    let mut out = header.to_vec();
    out.extend(
        key.encrypt(
            nonce,
            Payload {
                msg: plain,
                aad: id,
            },
        )
        .map_err(|_| Error)?,
    );
    Ok(out)
}

fn open_part(
    secret: &[u8],
    id: &[u8; 32],
    purpose: &[u8],
    data: &[u8],
) -> Result<Zeroizing<Vec<u8>>, Error> {
    let key = cipher(secret, id, purpose, &data[..16])?;
    let nonce = Nonce::from_slice(&data[16..HEADER]);
    key.decrypt(
        nonce,
        Payload {
            msg: &data[HEADER..],
            aad: id,
        },
    )
    .map(Zeroizing::new)
    .map_err(|_| Error)
}

#[cfg(test)]
mod tests {
    use super::*;
    // 同一条目重复写入不能产生相同信封，故障不允许降级为未认证明文。
    #[test]
    fn authenticated_roundtrip() {
        let unlock = Unlock {
            secret: Secret::new([7; 32]),
            id: [1; 32],
        };
        let other = Unlock {
            secret: Secret::new([7; 32]),
            id: [2; 32],
        };
        let wrong_secret = Unlock {
            secret: Secret::new([8; 32]),
            id: unlock.id,
        };
        let item = b"test-only";
        let mut data = unlock.seal(item).unwrap();
        assert_ne!(data, unlock.seal(item).unwrap());
        assert_eq!(unlock.open(&data).unwrap().as_slice(), item);
        assert!(other.open(&data).is_err());
        assert!(wrong_secret.open(&data).is_err());
        for n in 0..data.len() {
            assert!(unlock.open(&data[..n]).is_err());
            data[n] ^= 1;
            assert!(unlock.open(&data).is_err());
            data[n] ^= 1;
        }
    }
}
