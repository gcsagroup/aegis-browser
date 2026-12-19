//! 只接受标准输入的合成互通夹具。不同进程模拟全新设备，禁止读写真实口令和用户目录。
use aegis_link_opaque::{AccountUpgrade, Error, Login, Registration, vault};
use rand::{TryRng, rngs::SysRng};
use sha2::{Digest, Sha256};
use std::io::{self, Write};

const FIXTURE: &[u8] = " 密碼e\u{301} ".as_bytes();
const ITEM: &[u8] = b"example.invalid|fixture|synthetic";

fn read() -> Result<Vec<u8>, Error> {
    let mut line = String::new();
    io::stdin().read_line(&mut line).map_err(|_| Error)?;
    hex::decode(line.trim_end()).map_err(|_| Error)
}
fn send(value: &[u8]) -> Result<(), Error> {
    writeln!(io::stdout(), "{}", hex::encode(value)).map_err(|_| Error)?;
    io::stdout().flush().map_err(|_| Error)
}

// 仅此模式模拟旧密码验证，同时发送绑定盲化请求的操作承诺。测试夹具通过匿名管道传递。
fn upgrade() -> Result<(), Error> {
    let mut state = AccountUpgrade::new(FIXTURE)?;
    let mut proof = [0; 32];
    SysRng.try_fill_bytes(&mut proof).map_err(|_| Error)?;
    let commitment = Sha256::new()
        .chain_update(proof)
        .chain_update(state.request())
        .finalize();
    send(FIXTURE)?;
    send(state.request())?;
    send(&commitment)?;
    let id = read()?.try_into().map_err(|_| Error)?;
    send(&state.stage(id, &read()?)?)?;
    send(state.trial_request())?;
    send(&proof)?;
    send(&state.finish(&read()?)?)?;
    accepted()
}

// 服务端拒绝时不得进入下一阶段。
fn accepted() -> Result<(), Error> {
    if read()? == [1] { Ok(()) } else { Err(Error) }
}

// 开库和新设备解锁都先完成账号认证。真实设备还必须另行验证第二因素。
fn account_login() -> Result<(), Error> {
    let id: [u8; 32] = read()?.try_into().map_err(|_| Error)?;
    let state = Login::new(FIXTURE)?;
    send(state.request())?;
    send(&state.finish(&id, &read()?)?)?;
    accepted()
}

// 使用同一输入和独立盲化状态，确认回调只转发 KE3，不暴露导出值。
fn unlock(id: [u8; 32]) -> Result<vault::Unlock, Error> {
    let state = Login::new(FIXTURE)?;
    send(state.request())?;
    vault::Unlock::authenticate(state, id, &read()?, |ke3| {
        send(ke3)?;
        accepted()
    })
}

// 仅模拟已通过独立设备验证的测试环境，私钥及导出值不出进程。
fn main() -> Result<(), Error> {
    // 命令行只能选择一个合成互通用例，绝不从命令行接受凭据、密钥或地址。
    // 跳过不可信的程序名，不从它推断路径或权限。仅下方白名单内的用例名有效。
    // nosemgrep: rust.lang.security.args-os.args-os
    let mut args = std::env::args_os().skip(1);
    let mode = args.next().ok_or(Error)?.into_string().map_err(|_| Error)?;
    if args.next().is_some()
        || !matches!(
            mode.as_str(),
            "upgrade" | "login" | "vault-register" | "expect-rejection" | "seal" | "open"
        )
    {
        return Err(Error);
    }
    if mode == "upgrade" {
        return upgrade();
    }
    account_login()?;
    if mode == "login" {
        return Ok(());
    }
    let id: [u8; 32] = read()?.try_into().map_err(|_| Error)?;
    match mode.as_str() {
        "vault-register" => {
            let state = Registration::new(FIXTURE)?;
            send(state.request())?;
            send(&vault::register(state, &id, &read()?)?)
        }
        "expect-rejection" => {
            // 只在服务端明确拒绝或替换了认证用途时使用。不得有本地解密能力产生。
            if unlock(id).is_ok() {
                return Err(Error);
            }
            send(&[0])
        }
        "seal" | "open" => {
            let unlock = unlock(id)?;
            if mode == "seal" {
                return send(&unlock.seal(ITEM)?);
            }
            if unlock.open(&read()?)?.as_slice() != ITEM {
                return Err(Error);
            }
            send(&[1])
        }
        _ => Err(Error),
    }
}
