//! Chromium 单序列 ABI。所有不安全操作仅用于跨语言借用，绝不允许渲染进程传递指针。
#![deny(unsafe_op_in_unsafe_fn)]
mod account;
mod job;
mod matching;
mod sync;
use job::{Bytes, Event, Input, Job};
use std::{ptr, slice, sync::mpsc::TryRecvError};

/// 参数为定长字节视图，调用方持有内存。输入在启动时复制，输出仅有效至下一次调用。
#[repr(C)]
pub struct View {
    pub data: *const u8,
    pub len: usize,
}
impl View {
    // 安全前提与启动和回复入口一致，先拒绝不可信长度再构造切片。
    unsafe fn copy(&self, max: usize) -> Option<Bytes> {
        if self.len == 0 {
            return Some(Bytes::default());
        }
        if self.len > max || self.data.is_null() {
            return None;
        }
        // SAFETY: 宿主在调用期间持有连续且有效的 len 字节，只读复制。
        Some(Bytes::new(
            unsafe { slice::from_raw_parts(self.data, self.len) }.to_vec(),
        ))
    }
}

/// 开始一个原生操作，返回唯一所有权的句柄。失败不保留输入。
/// # Safety
/// fields 指向六个连续有效视图，依次为账号、设备、旧密码、附加输入、来源和用户名。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_start(mode: u32, fields: *const View) -> *mut Job {
    if !(1..=11).contains(&mode) || fields.is_null() {
        return ptr::null_mut();
    }
    // SAFETY: 只在本次调用内按固定 ABI 复制，后台线程不持有 C++ 缓冲区。
    let input = (|| unsafe {
        let v = slice::from_raw_parts(fields, 6);
        Some(Input {
            mode,
            owner: v[0].copy(13)?,
            seed: v[1].copy(32)?,
            password: v[2].copy(512)?,
            extra: v[3].copy(4096)?,
            realm: v[4].copy(2048)?,
            user: v[5].copy(1024)?,
        })
    })();
    input
        .and_then(|i| job::launch(i).ok())
        .map_or(ptr::null_mut(), |j| Box::into_raw(Box::new(j)))
}

/// 非阻塞轮询。0 表示等待，输出由 Rust 清理，不得交给网页。
/// # Safety
/// job 是启动返回的活动句柄，out 指向独立可写视图；所有操作串行。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn aegis_vault_poll(job: *mut Job, out: *mut View) -> u32 {
    // SAFETY: 调用者独占两个不重叠对象，均未跨线程共享。
    let (Some(j), Some(out)) = (unsafe { job.as_mut() }, unsafe { out.as_mut() }) else {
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
pub unsafe extern "C" fn aegis_vault_reply(job: *mut Job, reply: View) -> bool {
    // SAFETY: 引用均限制在当前 UI 序列调用期间。
    let Some(j) = (unsafe { job.as_mut() }) else {
        return false;
    };
    if !j.waiting {
        return false;
    }
    // SAFETY: 复制须在清理可能被宿主借用的输出前完成。
    let Some(data) = (unsafe { reply.copy(128 * 1024) }) else {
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
    job: *const Job,
    fields: *const View,
    version: *mut u64,
) -> bool {
    // SAFETY: 不保留调用方的地址，按协议上限复制到离开作用域时清零的缓冲区。
    let Some(version) = (unsafe { version.as_mut() }) else {
        return false;
    };
    *version = 0;
    let Some(job) = (unsafe { job.as_ref() }) else {
        return false;
    };
    if fields.is_null() {
        return false;
    }
    // SAFETY: 同一 UI 序列不会同时调用 poll、reply 或 drop。工作线程只共享受锁保护的索引。
    let matched = (|| unsafe {
        let v = slice::from_raw_parts(fields, 3);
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
pub unsafe extern "C" fn aegis_vault_drop(job: *mut Job) {
    if !job.is_null() {
        // SAFETY: 与 start 中的 Box::into_raw 配对，所有权唯一。
        drop(unsafe { Box::from_raw(job) })
    }
}
