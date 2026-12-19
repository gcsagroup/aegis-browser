//! 旧登录升级的账号协议。原生和 WASM 均由本次输入派生两轮状态，不能中途换口令。
use crate::{
    Error, Login, Registration,
    protocol::{Purpose, Secret},
};
use subtle::ConstantTimeEq;

/// 只供一次交互使用。只有注册与试登录导出值一致时才允许提交 KE3。
pub struct AccountUpgrade {
    registration: Option<Registration>,
    login: Login,
    pending: Option<([u8; 32], Secret)>,
}

impl AccountUpgrade {
    /// 生成相互独立的盲化状态，不从 Cookie 或旧摘要构造。
    pub fn new(password: &[u8]) -> Result<Self, Error> {
        Ok(Self {
            registration: Some(Registration::new(password)?),
            login: Login::new(password)?,
            pending: None,
        })
    }

    /// 与本次旧登录携带的操作证明绑定。提交注册后不再返回有效请求。
    pub fn request(&self) -> &[u8] {
        self.registration
            .as_ref()
            .map_or(&[], Registration::request)
    }

    /// 暂存固定凭据 ID 与导出值，拒绝重复注册或替换记录。
    pub fn stage(&mut self, id: [u8; 32], response: &[u8]) -> Result<Vec<u8>, Error> {
        let state = self.registration.take().ok_or(Error)?;
        let (record, secret) = state.finalize(Purpose::Account, &id, response)?;
        self.pending = Some((id, secret));
        Ok(record)
    }

    /// 试登录与注册记录一起提交，使用预先生成的独立随机消息。
    pub fn trial_request(&self) -> &[u8] {
        self.login.request()
    }

    /// 试登录即便验证成功也不得替代服务端的原子切换确认。
    pub fn finish(self, response: &[u8]) -> Result<Vec<u8>, Error> {
        let (id, expected) = self.pending.ok_or(Error)?;
        let (ke3, actual) = self.login.finalize(Purpose::Account, &id, response)?;
        if !bool::from(expected.ct_eq(&*actual)) {
            return Err(Error);
        }
        Ok(ke3)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 错序、坏包、重复提交均不能成功，兼容老用户按字符数计算的输入上限。
    #[test]
    fn consumes_failed_registration() {
        let mut state = AccountUpgrade::new("密".repeat(128).as_bytes()).unwrap();
        assert!(!state.request().is_empty());
        assert!(state.stage([1; 32], &[]).is_err());
        assert!(state.request().is_empty());
        assert!(state.stage([1; 32], &[]).is_err());
        assert!(state.finish(&[]).is_err());
        assert!(AccountUpgrade::new(&[]).is_err());
        assert!(AccountUpgrade::new(&[255]).is_err());
        assert!(AccountUpgrade::new(&[1; 513]).is_err());
    }
}
