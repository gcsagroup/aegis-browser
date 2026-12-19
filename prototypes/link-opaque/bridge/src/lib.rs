//! Chromium 单序列 ABI。所有不安全操作仅用于跨语言借用，绝不允许渲染进程传递指针。
#![deny(unsafe_op_in_unsafe_fn)]
mod account;
mod job;
mod matching;
mod sync;
use job::{Bytes, Event, Input, Job};
use std::{slice, sync::mpsc::TryRecvError};

/// 参数为定长字节视图，调用方持有内存。输入在启动时复制，输出仅有效至下一次调用。
#[repr(C)]
pub struct View {
    data: *const u8,
    len: usize,
}
impl View {
    // 视图只在本模块由原生调用借入。调用方必须在本次调用结束前保证内存有效。
    // 拒绝空指针和超限长度，绝不把 C++ 借用或未清零的副本交给工作线程。
    fn copy(&self, max: usize) -> Option<Bytes> {
        if self.len == 0 {
            return Some(Bytes::default());
        }
        if self.len > max || self.data.is_null() {
            return None;
        }
        // SAFETY: 唯一的裸指针读取。长度已按字段限制，宿主持有连续有效的字节，结果不借用原始内存。
        // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage
        let bytes = unsafe { slice::from_raw_parts(self.data, self.len) };
        Some(Bytes::new(bytes.to_vec()))
    }
}

/// 开始一个原生操作，返回唯一所有权的句柄。失败不保留输入。
/// # Safety
/// fields 指向六个连续有效视图，依次为账号、设备、旧密码、附加输入、来源和用户名。
/// 固定数组借用与可空 Box 各对应一个 C 指针。C++ 只能原样传回句柄，不能自行解引用或释放。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_start(
    mode: u32,
    fields: Option<&[View; 6]>,
) -> Option<Box<Job>> {
    if !(1..=11).contains(&mode) {
        return None;
    }
    let v = fields?;
    let input = Input {
        mode,
        owner: v[0].copy(13)?,
        seed: v[1].copy(32)?,
        password: v[2].copy(512)?,
        extra: v[3].copy(4096)?,
        realm: v[4].copy(2048)?,
        user: v[5].copy(1024)?,
    };
    job::launch(input).ok().map(Box::new)
}

/// 非阻塞轮询。0 表示等待，输出由 Rust 清理，不得交给网页。
/// # Safety
/// job 是启动返回的活动句柄，out 指向独立可写视图；所有操作串行。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_poll(job: Option<&mut Job>, out: Option<&mut View>) -> u32 {
    let (Some(j), Some(out)) = (job, out) else {
        return Event::Failure as u32;
    };
    if j.waiting {
        return Event::Failure as u32;
    }
    match j.events.try_recv() {
        Ok((kind, bytes)) => {
            j.waiting = !matches!(
                kind,
                Event::Done | Event::Failure | Event::Fill | Event::AccountOnly
            );
            j.output = bytes;
            *out = View {
                data: j.output.as_ptr(),
                len: j.output.len(),
            };
            kind as u32
        }
        Err(TryRecvError::Empty) => 0,
        Err(TryRecvError::Disconnected) => Event::Failure as u32,
    }
}

/// 仅响应最近一次轮询，同一步骤拒绝重复回复。
/// # Safety
/// job 独占且有效，reply 在复制期间有效；不得保留上次输出的引用。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_reply(job: Option<&mut Job>, reply: View) -> bool {
    let Some(j) = job else {
        return false;
    };
    if !j.waiting {
        return false;
    }
    // 必须在清理宿主可能仍在借用的输出前完成复制。
    let Some(data) = reply.copy(128 * 1024) else {
        return false;
    };
    j.output = Bytes::default();
    j.waiting = false;
    j.replies.try_send(data).is_ok()
}

/// 仅供原生保存提示查询。返回值表示完全相同，版本为零表示没有可靠匹配。
/// # Safety
/// 句柄由 UI 序列独占。三个输入视图在调用期间有效，版本输出独立可写。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_compare(
    job: Option<&Job>,
    fields: Option<&[View; 3]>,
    version: Option<&mut u64>,
) -> bool {
    let Some(version) = version else {
        return false;
    };
    *version = 0;
    let (Some(job), Some(v)) = (job, fields) else {
        return false;
    };
    // 同一 UI 序列不会同时调用 poll、reply 或 drop。工作线程只共享受锁保护的索引。
    let matched = (|| {
        job.matches
            .compare(&v[0].copy(2048)?, &v[1].copy(1024)?, &v[2].copy(4096)?)
    })();
    if let Some((revision, same)) = matched {
        *version = revision;
        return same;
    }
    false
}

/// 取消流程，立即撤回队列中未交付的操作。
/// # Safety
/// 句柄只允许释放一次，销毁后不得再次传入任一接口。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_drop(job: Option<Box<Job>>) {
    // 取回 start 唯一交出的所有权，空句柄无操作。
    drop(job);
}
