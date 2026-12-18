//! 仅限浏览器原生输入的账号登录。门户 Cookie 由固定 HTTPS 来源的宿主管理，
//! 不向渲染进程或网页提供解锁入口。升级只接受明确的首次注册流程，不因登录错误回退。
use super::job::{Bytes, Channel, Event, utf8};
use aegis_link_opaque::{AccountUpgrade, Error, Login};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use rand::{TryRng, rngs::SysRng};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

fn decoded(field: &Value) -> Result<Vec<u8>, Error> {
    B64.decode(field.as_str().ok_or(Error)?).map_err(|_| Error)
}

/// 普通登录只返回待核对的会话，不产生设备材料。只有完整认证路径能继续解锁。
pub(super) enum Authentication {
    AccountOnly(Bytes),
    Vault(String, Bytes),
}

enum Plan<'a> {
    AccountOnly,
    Upgrade(&'a str),
    Opaque(&'a str),
}

// 只有明确的停迁许可才能走普通登录；缺字段、冲突指令、失败和不认识的套件都不能触发降级。
fn select_plan(plan: &Value) -> Result<Plan<'_>, Error> {
    let valid = |s: &str, len| {
        s.len() == len
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    };
    if !plan["pin"].as_str().is_some_and(|s| valid(s, 43)) {
        return Err(Error);
    }
    match (
        plan["scheme"].as_str(),
        plan.get("flow"),
        plan.get("account_only"),
    ) {
        (Some("legacy"), None, Some(Value::Bool(true))) => Ok(Plan::AccountOnly),
        (Some("legacy"), Some(Value::String(s)), None) if valid(s, 22) => Ok(Plan::Upgrade(s)),
        (Some("p256-scrypt-v1"), Some(Value::String(s)), None) if valid(s, 22) => {
            Ok(Plan::Opaque(s))
        }
        _ => Err(Error),
    }
}

impl Channel {
    fn request(&mut self, kind: Event, mut body: Value) -> Result<Value, Error> {
        let bytes = serde_json::to_vec(&body).map_err(|_| Error)?;
        // 兼容注册尚未完成升级的账号时，请求体中的口令及一次性证明也要主动清除。
        if let Some(map) = body.as_object_mut() {
            for field in ["password", "proof"] {
                if let Some(Value::String(value)) = map.get_mut(field) {
                    value.zeroize();
                }
            }
        }
        let response = self.exchange(kind, Bytes::new(bytes))?;
        let mut value: Value = serde_json::from_slice(&response).map_err(|_| Error)?;
        if !value["data"].is_object() {
            return Err(Error);
        }
        Ok(value["data"].take())
    }

    // 旧格式只在门户明确返回未升级且本机没有固定记录时使用一次。先试登录再激活。
    fn enroll(&mut self, flow: &str, password: &[u8]) -> Result<Value, Error> {
        let mut upgrade = AccountUpgrade::new(password)?;
        let mut proof = Zeroizing::new([0u8; 32]);
        SysRng.try_fill_bytes(&mut proof[..]).map_err(|_| Error)?;
        let digest = Sha256::new()
            .chain_update(&proof[..])
            .chain_update(upgrade.request())
            .finalize();
        let session = self.request(
            Event::Legacy,
            json!({"flow":flow,"password":utf8(password)?,
            "request":B64.encode(upgrade.request()),"commitment":B64.encode(digest)}),
        )?;
        let offer = decoded(&session["registration"])?;
        if offer.len() != 98 {
            return Err(Error);
        }
        let record = upgrade.stage(offer[..32].try_into().map_err(|_| Error)?, &offer[32..])?;
        let answer = self.request(
            Event::Stage,
            json!({"flow":flow,"record":B64.encode(record),
            "ke1":B64.encode(upgrade.trial_request()),"proof":B64.encode(&proof[..])}),
        )?;
        let ke3 = upgrade.finish(&decoded(&answer["response"])?)?;
        self.request(Event::Activate, json!({"flow":flow,"ke3":B64.encode(ke3)}))?;
        Ok(session)
    }

    /// 两种登录均须由宿主独立查询 session 核对用户和 CSRF，仅完整路径等待种子。
    pub(super) fn authenticate(
        &mut self,
        email: &str,
        password: &[u8],
    ) -> Result<Authentication, Error> {
        let email = email.trim();
        if email.is_empty() || email.len() > 320 || password.is_empty() {
            return Err(Error);
        }
        let plan = self.request(Event::Prepare, json!({"email":email}))?;
        let plan = select_plan(&plan)?;
        let session = match plan {
            Plan::AccountOnly => self.request(
                Event::AccountLogin,
                json!({"email":email,"password":utf8(password)?}),
            )?,
            Plan::Opaque(flow) => {
                let login = Login::new(password)?;
                let start = self.request(
                    Event::Start,
                    json!({"flow":flow,"ke1":B64.encode(login.request())}),
                )?;
                let id = decoded(&start["id"])?.try_into().map_err(|_| Error)?;
                let ke3 = login.finish(&id, &decoded(&start["response"])?)?;
                self.request(Event::Finish, json!({"flow":flow,"ke3":B64.encode(ke3)}))?
            }
            Plan::Upgrade(flow) => self.enroll(flow, password)?,
        };
        let principal = &session["principal"];
        if principal["kind"] != "user" {
            return Err(Error);
        }
        let owner = principal["id"].as_str().ok_or(Error)?;
        let csrf = session["csrf_token"]
            .as_str()
            .filter(|token| !token.is_empty())
            .ok_or(Error)?;
        let binding = json!({"id":owner,"csrf":csrf});
        let binding = Bytes::new(serde_json::to_vec(&binding).map_err(|_| Error)?);
        if matches!(plan, Plan::AccountOnly) {
            return Ok(Authentication::AccountOnly(binding));
        }
        let seed = self.exchange(Event::Authenticated, binding)?;
        Ok(Authentication::Vault(owner.to_owned(), seed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 真实工作线程只接受一次登录请求，核对身份后即结束，杜绝等待种子或隐式创建密码库。
    #[test]
    fn account_only_ends_before_device_binding() {
        use crate::job::{Input, launch};
        use std::time::Duration;
        let job = launch(Input {
            mode: 6,
            owner: Bytes::default(),
            seed: Bytes::default(),
            password: Bytes::new(b"test-only".to_vec()),
            extra: Bytes::default(),
            realm: Bytes::default(),
            user: Bytes::new(b"paused@example.test".to_vec()),
        })
        .unwrap();
        let receive = |kind| {
            let (event, data) = job.events.recv_timeout(Duration::from_secs(3)).unwrap();
            assert!(event == kind);
            serde_json::from_slice::<Value>(&data).unwrap()
        };
        let reply = |data| {
            job.replies
                .send(Bytes::new(
                    serde_json::to_vec(&json!({"data":data})).unwrap(),
                ))
                .unwrap()
        };
        assert_eq!(
            receive(Event::Prepare),
            json!({"email":"paused@example.test"})
        );
        reply(json!({"scheme":"legacy","pin":"a".repeat(43),"account_only":true}));
        assert_eq!(
            receive(Event::AccountLogin),
            json!({"email":"paused@example.test","password":"test-only"})
        );
        reply(json!({"principal":{"kind":"user","id":"account"},"csrf_token":"test-token"}));
        assert_eq!(
            receive(Event::AccountOnly),
            json!({"id":"account","csrf":"test-token"})
        );
        assert!(matches!(
            job.events.recv_timeout(Duration::from_secs(3)),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        ));
    }

    // 伪造停迁标志或截断流程都不得将 OPAQUE 账号送往口令接口。
    #[test]
    fn only_explicit_paused_legacy_is_account_only() {
        let pin = "a".repeat(43);
        let flow = "b".repeat(22);
        let mut plan = json!({"scheme":"legacy", "pin":pin});
        assert!(select_plan(&plan).is_err());
        plan["account_only"] = json!(true);
        assert!(matches!(select_plan(&plan), Ok(Plan::AccountOnly)));
        plan["flow"] = Value::Null;
        assert!(select_plan(&plan).is_err());
        plan["flow"] = json!(flow);
        assert!(select_plan(&plan).is_err());
        plan["scheme"] = json!("p256-scrypt-v1");
        assert!(select_plan(&plan).is_err());
        plan.as_object_mut().unwrap().remove("account_only");
        assert!(matches!(select_plan(&plan), Ok(Plan::Opaque(_))));
        plan["scheme"] = json!("legacy");
        assert!(matches!(select_plan(&plan), Ok(Plan::Upgrade(_))));
        for bad in [
            json!({"scheme":"legacy","account_only":true}),
            json!({"scheme":"legacy","account_only":"true","pin":pin}),
            json!({"scheme":"p256-scrypt-v1","account_only":true,"pin":pin}),
            json!({"scheme":"legacy","flow":"bad","pin":pin}),
        ] {
            assert!(select_plan(&bad).is_err());
        }
    }
}
