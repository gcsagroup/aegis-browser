//! 一个工作线程只处理一次操作或一个绑定会话，和 Chromium UI 通过有界消息握手。
//! 账号请求和密码库请求使用独立的固定端点。网站口令明文绝不进入网络。
use super::matching::Matches;
use aegis_link_opaque::{
    Error,
    native::{Action, Backup, Device, Host, Recovery, Unlocked, account_binding, change_password},
};
use serde_json::Value;
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

pub type Bytes = Zeroizing<Vec<u8>>;
pub struct Input {
    pub mode: u32,
    pub owner: Bytes,
    pub seed: Bytes,
    pub password: Bytes,
    pub extra: Bytes,
    pub realm: Bytes,
    pub user: Bytes,
}

// 事件数值与 link_vault_bridge.h 一致。只有 Fill 和 Delivered 交付已校验的同源填充结果。
#[repr(u32)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Event {
    Begin = 1,
    Step = 2,
    Backup = 5,
    Done = 6,
    Fill = 7,
    Failure = 8,
    Select = 9,
    Prepare = 10,
    Start = 11,
    Finish = 12,
    Legacy = 13,
    Stage = 14,
    Activate = 15,
    Authenticated = 16,
    Ready = 17,
    Delivered = 18,
    Synced = 19,
    // 停迁时只验证账号。AccountOnly 是终态，宿主不得回复种子或发起密码库请求。
    AccountLogin = 20,
    AccountOnly = 21,
}
pub struct Job {
    pub(super) matches: Arc<Matches>,
    pub events: Receiver<(Event, Bytes)>,
    pub replies: SyncSender<Bytes>,
    pub waiting: bool,
    pub output: Bytes,
}
pub(super) struct Channel {
    // 工作线程等待网络或回执时不延长比对密钥的生命周期。
    pub(super) matches: Weak<Matches>,
    events: SyncSender<(Event, Bytes)>,
    replies: Receiver<Bytes>,
    pub(super) deadline: Instant,
    transient: bool,
}

pub(super) fn utf8(b: &[u8]) -> Result<&str, Error> {
    std::str::from_utf8(b).map_err(|_| Error)
}

impl Channel {
    pub(super) fn exchange(&mut self, kind: Event, data: Bytes) -> Result<Bytes, Error> {
        if Instant::now() >= self.deadline {
            return Err(Error);
        }
        self.events.send((kind, data)).map_err(|_| Error)?;
        self.replies
            .recv_timeout(self.deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| Error)
    }
    fn backup(&mut self) -> Result<aegis_link_opaque::native::Confirmed, Error> {
        let backup = Backup::generate()?;
        let typed = self.exchange(
            Event::Backup,
            Bytes::new(backup.display().as_bytes().to_vec()),
        )?;
        backup.confirm(utf8(&typed)?)
    }
    fn run(&mut self, input: Input) -> Result<(Event, Bytes), Error> {
        if matches!(input.mode, 6..=8 | 10 | 11) {
            return self.login(input);
        }
        let owner = account_binding(utf8(&input.owner)?)?;
        let device = Device::restore(Zeroizing::new(
            input.seed[..].try_into().map_err(|_| Error)?,
        ));
        let done = (Event::Done, Bytes::default());
        if input.mode == 9 {
            // 只有同一设备绑定的原登录能备份，先核验双签会话，再生成新密钥。
            if !input.password.is_empty()
                || !input.extra.is_empty()
                || !input.user.is_empty()
                || !input.realm.is_empty()
            {
                return Err(Error);
            }
            let vault = Unlocked::resume(self, &device, owner)?;
            let confirmed = self.backup()?;
            vault.replace_backup(self, confirmed)?;
            return Ok(done);
        }
        if input.mode == 4 {
            change_password(self, &device, owner, &input.password, &input.extra)?;
            return Ok(done);
        }
        let action = match input.mode {
            1 => Action::Create(self.backup()?),
            2 | 3 => Action::Unlock,
            5 => Action::Recover(Recovery::parse(utf8(&input.extra)?)?, self.backup()?),
            _ => return Err(Error),
        };
        let opened = Unlocked::open(self, &device, owner, &input.password, action)?;
        if matches!(input.mode, 1 | 5) {
            return Ok(done);
        }
        let id = opened.login_id(utf8(&input.realm)?, utf8(&input.user)?)?;
        if input.mode == 2 {
            // 新增只写版本一，不将冲突、网络失败或账户切换误解释为覆盖许可。
            // 只有账号、设备和主密钥均已通过，才允许请求本机单条凭据。
            let selected = self.exchange(Event::Select, Bytes::default())?;
            if selected.is_empty() || selected.len() > 4096 || selected.contains(&0) {
                return Err(Error);
            }
            utf8(&selected)?;
            let record = Bytes::new(
                [
                    &input.realm[..],
                    b"\0",
                    &input.user[..],
                    b"\0",
                    &selected[..],
                ]
                .concat(),
            );
            opened.save(self, id, 1, &record)?;
            Ok(done)
        } else {
            let (_, record) = opened.load(self, id, 1)?;
            let password = super::sync::checked(&opened, id, &record)?;
            Ok((Event::Fill, password))
        }
    }
}

impl Host for Channel {
    fn post(&mut self, path: &'static str, body: Value) -> Result<Value, Error> {
        self.transient = false;
        let event = match path {
            "/api/v1/me/password-vault/begin" => Event::Begin,
            "/api/v1/me/password-vault/step" => Event::Step,
            _ => return Err(Error),
        };
        let payload = serde_json::to_vec(&body).map_err(|_| Error)?;
        let response = self.exchange(event, Bytes::new(payload))?;
        // 仅本机传输层可产生此带外标记。HTTP 200 必须通过 JSON 校验，不能充当网络错误。
        if response[..] == [0] {
            self.transient = true;
            return Err(Error);
        }
        let mut value: Value = serde_json::from_slice(&response).map_err(|_| Error)?;
        if !value["data"].is_object() {
            return Err(Error);
        }
        Ok(value["data"].take())
    }
    fn retry_transport(&mut self, attempt: u32) -> bool {
        // 等待时仍监听句柄断开，使退出、锁屏和切号能立即中断退避并释放密钥。
        let pause = Duration::from_secs(2_u64 << attempt.min(4));
        std::mem::take(&mut self.transient)
            && Instant::now() + pause < self.deadline
            && matches!(
                self.replies.recv_timeout(pause),
                Err(mpsc::RecvTimeoutError::Timeout)
            )
    }
}

// 限制进程内同时执行的 KSF 工作量。释放句柄会断开双向通道，阻止迟到的网络请求。
pub fn launch(input: Input) -> Result<Job, Error> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static ACTIVE: AtomicUsize = AtomicUsize::new(0);
    struct Slot;
    impl Drop for Slot {
        fn drop(&mut self) {
            ACTIVE.fetch_sub(1, Ordering::Relaxed);
        }
    }
    ACTIVE
        .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
            (n < 2).then_some(n + 1)
        })
        .map_err(|_| Error)?;
    let slot = Slot;
    let (events, out) = mpsc::sync_channel(1);
    let (tx, replies) = mpsc::sync_channel(1);
    let matches = Arc::new(Matches::default());
    let writer = Arc::downgrade(&matches);
    std::thread::Builder::new()
        .name("LinkVault".into())
        .spawn(move || {
            let _guard = slot;
            let mut host = Channel {
                matches: writer,
                events,
                replies,
                transient: false,
                deadline: Instant::now() + Duration::from_secs(180),
            };
            let result = host
                .run(input)
                .unwrap_or_else(|_| (Event::Failure, Bytes::default()));
            let _ = host.events.send(result);
        })
        .map_err(|_| Error)?;
    Ok(Job {
        matches,
        events: out,
        replies: tx,
        waiting: false,
        output: Bytes::default(),
    })
}
