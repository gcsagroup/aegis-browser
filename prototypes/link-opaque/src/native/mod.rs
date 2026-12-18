//! 原生密码库客户端。仅可信浏览器提供登录界面和同源传输；网页构建完全排除此模块。
//! 一次操作在后台序列内完成，宿主取消、会话变化、网络或服务端错误都必须返回 Error。
mod keys;
mod rotate;
use crate::{
    Error, Login, Registration,
    protocol::{Purpose, Secret},
};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
pub use keys::{Backup, Confirmed, Device, Recovery};
use keys::{Keys, Scope};
pub use rotate::change_password;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

/// 仅允许固定门户的两个 POST 路径。宿主绑定 Profile、会话与 CSRF，禁止跳转并拒绝非成功响应。
pub trait Host {
    /// 返回统一成功回执中的 data，不记录请求、响应或流程标识。
    fn post(&mut self, path: &'static str, body: Value) -> Result<Value, Error>;
    /// 宿主确认临时故障或未授权预备冲突并完成退避后才能重新开始。默认拒绝。
    fn retry_transport(&mut self, _attempt: u32) -> bool {
        false
    }
}

/// 浏览器密码登录自动开库，恢复仍须主动选择并确认新的恢复码。
pub enum Action {
    Create(Confirmed),
    Unlock,
    Recover(Recovery, Confirmed),
}

/// 恢复码缺失或错误时禁止自动尝试 StartOver。
pub enum RecoveryChoice {
    FromBackup(Recovery),
    StartOver,
}

/// 解锁后的本次能力仅存在内存，宿主在锁屏、超时、切号和销毁时释放整个对象。
pub struct Unlocked<'a> {
    device: &'a Device,
    keys: Keys,
}

fn bytes(value: &Value) -> Result<Vec<u8>, Error> {
    B64.decode(value.as_str().ok_or(Error)?).map_err(|_| Error)
}
fn id(value: &Value) -> Result<[u8; 32], Error> {
    bytes(value)?.try_into().map_err(|_| Error)
}

struct Flow<'a> {
    device: &'a Device,
    operation: &'static str,
    scope: Scope,
    reply: Value,
}
impl<'a> Flow<'a> {
    fn begin(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        op: &'static str,
        ke1: &[u8],
    ) -> Result<Self, Error> {
        let reply = host.post(
            "/api/v1/me/password-vault/begin",
            json!({
                "device":B64.encode(device.public()),"operation":op,"ke1":B64.encode(ke1)
            }),
        )?;
        // 只有明确的登录和同意流程允许选择库状态，签名仍覆盖实际操作名。
        let op = match (op, reply.get("opened").and_then(Value::as_str)) {
            ("open" | "prepare" | "enable", Some("create")) => "create",
            ("open" | "prepare" | "enable", Some("unlock")) => "unlock",
            ("open", Some("restore")) => "restore",
            ("enable", Some("resume")) => "resume",
            ("open" | "prepare" | "enable", _) | (_, Some(_)) => return Err(Error),
            (op, None) => op,
        };
        let scope = Scope {
            owner: id(&reply["owner"])?,
            vault: id(&reply["vault"])?,
            revision: reply["revision"].as_u64().ok_or(Error)?,
        };
        if owner != scope.owner || scope.revision == 0 || scope.revision > i64::MAX as u64 {
            return Err(Error);
        }
        Ok(Self {
            device,
            operation: op,
            scope,
            reply,
        })
    }
    fn expect(&self, step: &str) -> Result<(), Error> {
        if self.reply["next"] != step {
            return Err(Error);
        }
        Ok(())
    }
    fn message(&self, domain: &str, step: &str, data: &[u8]) -> Result<Vec<u8>, Error> {
        self.expect(step)?;
        let mut b = format!(
            "aegis-link/vault/v1/{domain}/POST/api/v1/me/password-vault/step/{}/{step}/",
            self.operation
        )
        .into_bytes();
        for v in [
            self.scope.owner,
            self.scope.vault,
            self.device.public(),
            id(&self.reply["nonce"])?,
        ] {
            b.extend(v)
        }
        b.extend(self.scope.revision.to_be_bytes());
        b.extend(Sha256::digest(data));
        Ok(b)
    }
    fn send(&mut self, host: &mut impl Host, step: &str, data: &[u8]) -> Result<(), Error> {
        let signature = self.device.sign(&self.message("device", step, data)?);
        let token = self.reply["flow"].as_str().ok_or(Error)?;
        self.reply = host.post(
            "/api/v1/me/password-vault/step",
            json!({
                "flow":token,"signature":B64.encode(signature),"data":B64.encode(data)
            }),
        )?;
        Ok(())
    }
    // 账号 KE3 和密码库 KE3 分属不同挑战。禁止远端插入额外注册步骤。
    fn authenticate(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        op: &'static str,
        password: &[u8],
    ) -> Result<Self, Error> {
        let login = Login::new(password)?;
        let mut f = Self::begin(host, device, owner, op, login.request())?;
        let ke3 = login.finish(&id(&f.reply["id"])?, &bytes(&f.reply["response"])?)?;
        f.send(host, "account", &ke3)?;
        f.expect(if op == "revoke" { "target" } else { "start" })?;
        Ok(f)
    }
    fn handshake(&mut self, host: &mut impl Host, password: &[u8]) -> Result<Secret, Error> {
        let export = self.prove(host, password)?;
        self.expect(if self.operation == "change" {
            "rotate"
        } else {
            "commit"
        })?;
        Ok(export)
    }
    // 两个认证域均成功后，调用方仍须核对下一步，预备流程不得接受直接授权。
    fn prove(&mut self, host: &mut impl Host, password: &[u8]) -> Result<Secret, Error> {
        let vault_id = id(&self.reply["id"])?;
        let login = Login::new(password)?;
        let mut expected = None;
        if matches!(self.operation, "unlock" | "change") {
            self.send(host, "start", login.request())?;
        } else {
            let registration = Registration::new(password)?;
            self.send(host, "start", registration.request())?;
            let (mut record, export) = registration.finalize(
                Purpose::Vault,
                &vault_id,
                &bytes(&self.reply["response"])?,
            )?;
            expected = Some(export);
            record.extend(login.request());
            self.send(host, "trial", &record)?;
        }
        let (ke3, export) =
            login.finalize(Purpose::Vault, &vault_id, &bytes(&self.reply["response"])?)?;
        if expected.is_some_and(|key| !bool::from(key.ct_eq(&export[..]))) {
            return Err(Error);
        }
        self.send(host, "finish", &ke3)?;
        Ok(export)
    }
}

/// 从已核实的 Link 用户 ID 得到稳定绑定值，不能使用邮箱或门户临时响应代替。
pub fn account_binding(user_id: &str) -> Result<[u8; 32], Error> {
    if user_id.is_empty()
        || user_id.len() > 13
        || !user_id.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return Err(Error);
    }
    Ok(Sha256::new()
        .chain_update(b"aegis-link/vault/owner/v1/")
        .chain_update(user_id)
        .finalize()
        .into())
}

impl<'a> Unlocked<'a> {
    /// 同步已开启时登录。只有服务器明确匹配已登记设备时才尝试恢复，解封失败绝不重建。
    pub fn sign_in(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        password: &[u8],
    ) -> Result<Self, Error> {
        let mut f = Flow::authenticate(host, device, owner, "open", password)?;
        if f.operation == "restore" {
            let keys = f.scope.restore_device(device, &bytes(&f.reply["wrap"])?)?;
            let export = f.handshake(host, password)?;
            let body = keys.password_wrap(&export)?;
            return Self::commit_keys(host, f, keys, body);
        }
        let action = if f.operation == "create" {
            Action::Create(Backup::generate()?.for_new_account())
        } else {
            Action::Unlock
        };
        Self::complete(host, f, password, action)
    }

    /// 设置页独立确认的恢复或重新开始。两者都需要当前账号口令并重新登记设备；
    /// 恢复使用原主密钥，明确重新开始才生成全新的库。任何失败都不会互相回退。
    pub fn restore_settings(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        password: &[u8],
        choice: RecoveryChoice,
    ) -> Result<Self, Error> {
        let op = match choice {
            RecoveryChoice::FromBackup(_) => "recover-login",
            RecoveryChoice::StartOver => "restart",
        };
        let f = Flow::authenticate(host, device, owner, op, password)?;
        // 离线密钥消费后作废。选择再次备份时才生成用户可见的新密钥。
        let fresh = Backup::generate()?.for_new_account();
        let action = match choice {
            RecoveryChoice::FromBackup(key) => Action::Recover(key, fresh),
            RecoveryChoice::StartOver => Action::Create(fresh),
        };
        Self::complete(host, f, password, action)
    }

    /// 仅在用户主动确认新密钥后替换离线封装，取消或输错不发出替换请求。
    pub fn replace_backup(&self, host: &mut impl Host, backup: Confirmed) -> Result<(), Error> {
        let mut f = Flow::begin(host, self.device, self.keys.scope.owner, "backup", &[])?;
        if f.scope != self.keys.scope {
            return Err(Error);
        }
        let mut body = self.keys.backup_wrap(backup)?;
        let proof = self.keys.proof(&f.message("master", "backup", &body)?)?;
        body.extend(proof);
        f.send(host, "backup", &body)?;
        f.expect("done")
    }

    /// 登录时仅证明口令并封存设备专属的待确认材料。不请求库封装、条目或读写授权。
    pub fn prepare_sync(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        password: &[u8],
    ) -> Result<(), Error> {
        let mut flow = Flow::authenticate(host, device, owner, "prepare", password)?;
        let export = flow.prove(host, password)?;
        flow.expect("stage")?;
        if flow.reply.get("wrap").is_some() {
            return Err(Error);
        }
        let pending = flow
            .scope
            .seal_pending(device, &id(&flow.reply["id"])?, &export)?;
        flow.send(host, "stage", &pending)?;
        flow.expect("done")
    }

    /// 仅用户确认开启时调用。若同一登录已有授权，走原双签恢复；否则须先签署一次
    /// 全新挑战，解开本设备登录时封存的材料。缺失或失效都不允许降级建库。
    pub fn enable_sync(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
    ) -> Result<Self, Error> {
        let mut flow = Flow::begin(host, device, owner, "enable", &[])?;
        if flow.operation == "resume" {
            return Self::finish_resume(host, flow);
        }
        flow.send(host, "enable", &[])?;
        flow.expect("commit")?;
        let export = flow.scope.open_pending(
            device,
            &id(&flow.reply["id"])?,
            &bytes(&flow.reply["response"])?,
        )?;
        let created = if flow.operation == "create" {
            if flow.reply.get("wrap").is_some() {
                return Err(Error);
            }
            Some((flow.scope.create()?, Backup::generate()?.for_new_account()))
        } else {
            None
        };
        Self::commit(host, flow, export, created)
    }

    /// 重启只复用同一登录会话。先签设备挑战取得会话封装，再签第二个新挑战。
    /// 只有服务端原子确认两份证明后才能使用条目，失败不能转向建库或账号登录。
    pub fn resume(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
    ) -> Result<Self, Error> {
        let flow = Flow::begin(host, device, owner, "resume", &[])?;
        Self::finish_resume(host, flow)
    }

    fn finish_resume(host: &mut impl Host, mut flow: Flow<'a>) -> Result<Self, Error> {
        let device = flow.device;
        flow.send(host, "resume", &[])?;
        let keys = flow.scope.resume(
            device,
            &id(&flow.reply["id"])?,
            &bytes(&flow.reply["wrap"])?,
        )?;
        // 旧版资料升级时首次成功恢复会话即可登记，无需重输账号密码。
        let mut body = Vec::new();
        if flow.reply["protect"] == true {
            body.extend(keys.device_wrap(device)?);
        }
        let proof = keys.proof(&flow.message("master", "resume-proof", &body)?)?;
        body.extend(proof);
        flow.send(host, "resume-proof", &body)?;
        flow.expect("done")?;
        Ok(Self { device, keys })
    }
    /// 普通续期必须在短期授权到期前完成，不具备重启恢复权限。
    pub fn renew(&self, host: &mut impl Host) -> Result<(), Error> {
        self.item(host, "renew", &[]).map(|_| ())
    }

    /// 新服务端在双签续期事务中返回目录首页。旧版无标记时仍走已授权的分页读取。
    pub fn renew_page(&self, host: &mut impl Host) -> Result<Vec<([u8; 32], u64)>, Error> {
        let reply = self.item(host, "renew", &[])?;
        if reply.get("catalog").is_none() {
            return self.list(host, None);
        }
        if reply["catalog"] != true {
            return Err(Error);
        }
        Self::page(&reply, None)
    }

    /// 首次建库或在新设备解锁。恢复先校验旧恢复码，再试登录、轮换两份封装，提交失败不交付密钥。
    pub fn open(
        host: &mut impl Host,
        device: &'a Device,
        owner: [u8; 32],
        password: &[u8],
        action: Action,
    ) -> Result<Self, Error> {
        let op = match action {
            Action::Create(_) => "create",
            Action::Unlock => "unlock",
            Action::Recover(..) => "recover",
        };
        let f = Flow::authenticate(host, device, owner, op, password)?;
        Self::complete(host, f, password, action)
    }
    fn complete(
        host: &mut impl Host,
        mut f: Flow<'a>,
        password: &[u8],
        action: Action,
    ) -> Result<Self, Error> {
        let recovered = if let Action::Recover(old, new) = action {
            Some((
                f.scope.recover(
                    old,
                    f.reply["revision"].as_u64().ok_or(Error)?,
                    &bytes(&f.reply["wrap"])?,
                )?,
                new,
            ))
        } else if let Action::Create(new) = action {
            Some((f.scope.create()?, new))
        } else {
            None
        };
        let export = f.handshake(host, password)?;
        Self::commit(host, f, export, recovered)
    }
    // 开启、恢复、正常登录共享完整主密钥证明，不能由单个设备签名代替。
    fn commit(
        host: &mut impl Host,
        f: Flow<'a>,
        export: Secret,
        recovered: Option<(Keys, Confirmed)>,
    ) -> Result<Self, Error> {
        let (keys, body) = if let Some((keys, backup)) = recovered {
            let body = keys.wraps(&export, backup)?;
            (keys, body)
        } else {
            (
                f.scope.unlock(&export, &bytes(&f.reply["wrap"])?)?,
                Vec::new(),
            )
        };
        Self::commit_keys(host, f, keys, body)
    }
    // 设备恢复与短期会话分别封装。同一提交中的全部字节都由设备和原主密钥签名。
    fn commit_keys(
        host: &mut impl Host,
        mut f: Flow<'a>,
        keys: Keys,
        mut body: Vec<u8>,
    ) -> Result<Self, Error> {
        let device = f.device;
        if let Some(tag) = f.reply.get("id") {
            if !matches!(
                f.operation,
                "create" | "unlock" | "restore" | "restart" | "recover-login"
            ) {
                return Err(Error);
            }
            body.extend(keys.resume_wrap(device, &id(tag)?)?);
            if f.reply["protect"] == true {
                body.extend(keys.device_wrap(device)?);
            } else if f.operation != "unlock" {
                // 不在缺少原设备恢复能力的旧服务上静默新建密码库。
                return Err(Error);
            }
        } else if f.operation == "restore" {
            return Err(Error);
        }
        let proof = keys.proof(&f.message("master", "commit", &body)?)?;
        body.extend(proof);
        f.send(host, "commit", &body)?;
        f.expect("done")?;
        Ok(Self { device, keys })
    }
    fn item(&self, host: &mut impl Host, op: &'static str, data: &[u8]) -> Result<Value, Error> {
        // 仅可重试已解锁操作。获取全新票据和挑战，绝不重放 step。写入保持同一
        // 版本和完全相同的密文，响应丢失时由 Link 的幂等比较防止重复写入。
        for attempt in 0..=8 {
            match self.item_once(host, op, data) {
                Err(_) if attempt < 8 && host.retry_transport(attempt) => continue,
                result => return result,
            }
        }
        Err(Error)
    }
    fn item_once(
        &self,
        host: &mut impl Host,
        op: &'static str,
        data: &[u8],
    ) -> Result<Value, Error> {
        let mut f = Flow::begin(host, self.device, self.keys.scope.owner, op, &[])?;
        if f.scope != self.keys.scope {
            return Err(Error);
        }
        if op == "renew" {
            let proof = self.keys.proof(&f.message("master", "renew", &[])?)?;
            f.send(host, "renew", &proof)?;
        } else {
            f.send(host, "item", data)?;
        }
        f.expect("done")?;
        Ok(f.reply)
    }
    /// 新设备分页取随机标识和版本。空页不能当作删除指令，需逐条验证 AEAD 后才可展示。
    pub fn list(
        &self,
        host: &mut impl Host,
        after: Option<[u8; 32]>,
    ) -> Result<Vec<([u8; 32], u64)>, Error> {
        let reply = self.item(host, "list", after.as_ref().map_or(&[][..], |id| &id[..]))?;
        Self::page(&reply, after)
    }
    fn page(reply: &Value, after: Option<[u8; 32]>) -> Result<Vec<([u8; 32], u64)>, Error> {
        let Some(value) = reply.get("response") else {
            return Ok(Vec::new());
        };
        let data = bytes(value)?;
        if data.len() > 4000 || data.len() % 40 != 0 {
            return Err(Error);
        }
        let mut previous = after;
        let mut rows = Vec::new();
        for entry in data.as_chunks::<40>().0 {
            let key: [u8; 32] = entry[..32].try_into().map_err(|_| Error)?;
            let version = u64::from_be_bytes(entry[32..].try_into().map_err(|_| Error)?);
            if previous.is_some_and(|p| p >= key) || version == 0 || version > i64::MAX as u64 {
                return Err(Error);
            }
            rows.push((key, version));
            previous = Some(key);
        }
        Ok(rows)
    }
    /// 用户明确选择的 HTTPS 账号，使用主密钥派生不透明索引，避免下载整库。
    pub fn login_id(&self, realm: &str, user: &str) -> Result<[u8; 32], Error> {
        self.keys.login_id(realm, user)
    }
    /// 仅接受本次由用户明确选定的单条原生凭据。版本不匹配时由宿主提示冲突。
    pub fn save(
        &self,
        host: &mut impl Host,
        id: [u8; 32],
        version: u64,
        record: &[u8],
    ) -> Result<(), Error> {
        let cipher = self.keys.seal(&id, version, record)?;
        self.item(
            host,
            "put",
            &[&id[..], &version.to_be_bytes(), &cipher].concat(),
        )?;
        Ok(())
    }
    /// 只向原生密码管理器交付认证通过且不低于本地版本的条目。
    pub fn load(
        &self,
        host: &mut impl Host,
        id: [u8; 32],
        minimum: u64,
    ) -> Result<(u64, Zeroizing<Vec<u8>>), Error> {
        let reply = self.item(host, "get", &id)?;
        let data = bytes(&reply["response"])?;
        let version =
            u64::from_be_bytes(data.get(..8).ok_or(Error)?.try_into().map_err(|_| Error)?);
        if version < minimum {
            return Err(Error);
        }
        Ok((version, self.keys.open(&id, version, &data[8..])?))
    }
    /// 撤销必须重新验证，目标必须仍在服务器返回的当前设备清单中。回收本地解锁能力。
    pub fn revoke(
        self,
        host: &mut impl Host,
        password: &[u8],
        target: [u8; 32],
    ) -> Result<(), Error> {
        let mut f =
            Flow::authenticate(host, self.device, self.keys.scope.owner, "revoke", password)?;
        if f.scope != self.keys.scope
            || !f.reply["devices"]
                .as_array()
                .ok_or(Error)?
                .iter()
                .any(|v| id(v) == Ok(target))
        {
            return Err(Error);
        }
        f.send(host, "target", &target)?;
        f.expect("done")
    }
}
