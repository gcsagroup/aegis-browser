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

    /// 返回本轮账号与设备种子。宿主须以独立的 session 查询核对用户和 CSRF 后才能回复。
    pub(super) fn authenticate(
        &mut self,
        email: &str,
        password: &[u8],
    ) -> Result<(String, Bytes), Error> {
        let email = email.trim();
        if email.is_empty() || email.len() > 320 || password.is_empty() {
            return Err(Error);
        }
        let plan = self.request(Event::Prepare, json!({"email":email}))?;
        let flow = plan["flow"]
            .as_str()
            .filter(|s| {
                s.len() == 22
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            })
            .ok_or(Error)?;
        let session = match plan["scheme"].as_str() {
            Some("p256-scrypt-v1") => {
                let login = Login::new(password)?;
                let start = self.request(
                    Event::Start,
                    json!({"flow":flow,"ke1":B64.encode(login.request())}),
                )?;
                let id = decoded(&start["id"])?.try_into().map_err(|_| Error)?;
                let ke3 = login.finish(&id, &decoded(&start["response"])?)?;
                self.request(Event::Finish, json!({"flow":flow,"ke3":B64.encode(ke3)}))?
            }
            Some("legacy") => self.enroll(flow, password)?,
            _ => return Err(Error),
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
        let seed = self.exchange(
            Event::Authenticated,
            Bytes::new(serde_json::to_vec(&binding).map_err(|_| Error)?),
        )?;
        Ok((owner.to_owned(), seed))
    }
}
