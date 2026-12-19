//! 原生与网页共享的固定协议套件。服务身份和上下文由构建目标决定，不能由网络指定。
//! 会话密钥不能替代客户端导出密钥，账号握手不向调用方交付任何密钥。
use hybrid_array::{Array, ArraySize};
use opaque_ke::{
    CipherSuite, ClientLogin, ClientLoginFinishParameters, ClientRegistration,
    ClientRegistrationFinishParameters, CredentialResponse, Identifiers, RegistrationResponse,
    errors::InternalError, ksf::Ksf,
};
use rand::{rand_core::UnwrapErr, rngs::SysRng};
use zeroize::{Zeroize, Zeroizing};

/// 所有协议失败使用同一错误，避免将秘密或底层错误附加到日志。
#[derive(Debug, PartialEq, Eq)]
pub struct Error;

struct Suite;
impl CipherSuite for Suite {
    type OprfCs = p256::NistP256;
    type KeyExchange = opaque_ke::TripleDh<p256::NistP256, sha2::Sha256>;
    type Ksf = Stretch;
}

#[derive(Default)]
struct Stretch;
impl Ksf for Stretch {
    fn hash<L: ArraySize>(&self, mut input: Array<u8, L>) -> Result<Array<u8, L>, InternalError> {
        // RFC 9807 §7 的 scrypt 组合。固定参数防止远端选择极低或无限高的工作因子。
        let params = scrypt::Params::new(15, 8, 1).map_err(|_| InternalError::KsfError)?;
        let mut output = Array::default();
        let result = scrypt::scrypt(&input, &[0; 16], &params, &mut output);
        input.as_mut_slice().zeroize();
        result.map_err(|_| InternalError::KsfError)?;
        Ok(output)
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Purpose {
    Account,
    #[cfg(not(target_arch = "wasm32"))]
    Vault,
}

impl Purpose {
    fn context(self) -> &'static [u8] {
        match self {
            #[cfg(feature = "link-account")]
            Self::Account => b"aegis-link/opaque-v1/p256-sha256-scrypt-15-8-1/account",
            #[cfg(not(feature = "link-account"))]
            Self::Account => b"aegis-p0/p256-sha256-scrypt-15-8-1/account",
            #[cfg(all(not(target_arch = "wasm32"), feature = "link-vault"))]
            Self::Vault => b"aegis-link/opaque-v1/p256-sha256-scrypt-15-8-1/vault",
            #[cfg(all(not(target_arch = "wasm32"), not(feature = "link-vault")))]
            Self::Vault => b"aegis-p0/p256-sha256-scrypt-15-8-1/vault",
        }
    }

    fn identifiers(self, id: &[u8; 32]) -> Result<Identifiers<'_>, Error> {
        if id == &[0; 32] {
            return Err(Error);
        }
        let server: &[u8] = match self {
            #[cfg(feature = "link-account")]
            Self::Account => b"aegis-link/account/v1",
            #[cfg(not(feature = "link-account"))]
            Self::Account => b"https://link.test.invalid/account",
            #[cfg(all(not(target_arch = "wasm32"), feature = "link-vault"))]
            Self::Vault => b"aegis-link/vault/v1",
            #[cfg(all(not(target_arch = "wasm32"), not(feature = "link-vault")))]
            Self::Vault => b"https://link.test.invalid/vault",
        };
        Ok(Identifiers {
            client: Some(id),
            server: Some(server),
        })
    }
}

// 兼容原 Link 密码的逐字节校验。登录时不能套用注册下限、裁空格或做 Unicode 规范化。
fn validate(password: &[u8]) -> Result<(), Error> {
    if password.is_empty() || password.len() > 512 || std::str::from_utf8(password).is_err() {
        return Err(Error);
    }
    Ok(())
}

pub(crate) type Secret = Zeroizing<[u8; 32]>;
type Output = (Vec<u8>, Secret);

/// 注册盲化状态，完成或取消后销毁，不跨请求持久化口令。
pub struct Registration {
    state: ClientRegistration<Suite>,
    password: Zeroizing<Vec<u8>>,
    request: Vec<u8>,
}

impl Registration {
    /// 发起注册或旧登录的后台升级，操作绑定由传输层按本次身份确认。
    pub fn new(password: &[u8]) -> Result<Self, Error> {
        validate(password)?;
        let start = ClientRegistration::<Suite>::start(&mut UnwrapErr(SysRng), password)
            .map_err(|_| Error)?;
        Ok(Self {
            state: start.state,
            password: Zeroizing::new(password.to_vec()),
            request: start.message.serialize().to_vec(),
        })
    }

    /// 返回盲化注册请求，只有该消息可发往注册端点。
    pub fn request(&self) -> &[u8] {
        &self.request
    }

    /// 账号注册只返回待试登录的记录，不允许网页读出导出密钥。
    pub fn finish(self, id: &[u8; 32], response: &[u8]) -> Result<Vec<u8>, Error> {
        Ok(self.finalize(Purpose::Account, id, response)?.0)
    }

    pub(crate) fn finalize(
        self,
        purpose: Purpose,
        id: &[u8; 32],
        response: &[u8],
    ) -> Result<Output, Error> {
        let params = ClientRegistrationFinishParameters::new(purpose.identifiers(id)?, None);
        let mut result = self
            .state
            .finish(
                &mut UnwrapErr(SysRng),
                &self.password,
                RegistrationResponse::deserialize(response).map_err(|_| Error)?,
                params,
            )
            .map_err(|_| Error)?;
        let secret = Secret::new(result.export_key.as_slice().try_into().map_err(|_| Error)?);
        result.export_key.as_mut_slice().zeroize();
        Ok((result.message.serialize().to_vec(), secret))
    }
}

/// 单轮 OPAQUE 登录状态，使用类型所有权限制一次性完成。
pub struct Login {
    state: ClientLogin<Suite>,
    password: Zeroizing<Vec<u8>>,
    request: Vec<u8>,
}

impl Login {
    /// 生成 KE1，不接受外部指定随机数。
    pub fn new(password: &[u8]) -> Result<Self, Error> {
        validate(password)?;
        let start =
            ClientLogin::<Suite>::start(&mut UnwrapErr(SysRng), password).map_err(|_| Error)?;
        Ok(Self {
            state: start.state,
            password: Zeroizing::new(password.to_vec()),
            request: start.message.serialize().to_vec(),
        })
    }

    /// 返回本次登录的 KE1 消息。
    pub fn request(&self) -> &[u8] {
        &self.request
    }

    /// 验证账号 KE2 并返回 KE3。只有服务端接受 KE3 后才可建立登录会话。
    pub fn finish(self, id: &[u8; 32], response: &[u8]) -> Result<Vec<u8>, Error> {
        Ok(self.finalize(Purpose::Account, id, response)?.0)
    }

    pub(crate) fn finalize(
        self,
        purpose: Purpose,
        id: &[u8; 32],
        response: &[u8],
    ) -> Result<Output, Error> {
        let params = ClientLoginFinishParameters::new(
            Some(purpose.context()),
            purpose.identifiers(id)?,
            None,
        );
        let mut result = self
            .state
            .finish(
                &mut UnwrapErr(SysRng),
                &self.password,
                CredentialResponse::deserialize(response).map_err(|_| Error)?,
                params,
            )
            .map_err(|_| Error)?;
        result.session_key.as_mut_slice().zeroize();
        let secret = Secret::new(result.export_key.as_slice().try_into().map_err(|_| Error)?);
        result.export_key.as_mut_slice().zeroize();
        Ok((result.message.serialize().to_vec(), secret))
    }
}
