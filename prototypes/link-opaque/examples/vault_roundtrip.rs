//! 仅使用匿名管道和合成账号验证真实协议。没有访问系统凭据、文件或网络的能力。
use aegis_link_opaque::{
    Error,
    native::{
        Action, Backup, Device, Host, Recovery, RecoveryChoice, Unlocked, account_binding,
        change_password,
    },
};
use serde_json::{Value, json};
use std::io::{self, Write};

const PASSWORD: &[u8] = b"correct horse battery staple";
const ITEM: &[u8] = b"https://site.invalid/|alice|only-synthetic-password";
struct Fixture(u8);

fn read() -> Result<Value, Error> {
    let mut line = String::new();
    io::stdin().read_line(&mut line).map_err(|_| Error)?;
    serde_json::from_str(&line).map_err(|_| Error)
}
fn call(input: Value) -> Result<Value, Error> {
    writeln!(io::stdout(), "{input}").map_err(|_| Error)?;
    io::stdout().flush().map_err(|_| Error)?;
    let reply = read()?;
    if reply.is_null() {
        return Err(Error);
    }
    Ok(reply)
}
impl Host for Fixture {
    fn post(&mut self, path: &'static str, body: Value) -> Result<Value, Error> {
        call(json!({"slot":self.0,"path":path,"body":body}))
    }
}

// 首次开通、新设备登录、轮换、退出旧授权和撤销。恢复码、主密钥和条目明文均不得出管道。
fn main() -> Result<(), Error> {
    // 参数只选择固定的隔离验收用例。非法模式和额外参数须在发起交互前拒绝。
    // 跳过不可信的程序名，不从它推断路径或权限。仅下方白名单内的用例名有效。
    // nosemgrep: rust.lang.security.args-os.args-os
    let mut args = std::env::args_os().skip(1);
    let scenario = args
        .next()
        .map(|arg| arg.into_string().map_err(|_| Error))
        .transpose()?;
    if args.next().is_some()
        || !matches!(
            scenario.as_deref(),
            None | Some("original" | "offline" | "empty" | "revoked" | "change")
        )
    {
        return Err(Error);
    }
    let owner = account_binding(read()?.as_str().ok_or(Error)?)?;
    let (mut a, mut b) = (Fixture(0), Fixture(1));
    let first = Device::create(|_| Ok(()))?;
    let second = Device::create(|_| Ok(()))?;
    // 首次登录不提供恢复密钥；仅主动生成并回输后建立离线备份。
    let created = Unlocked::sign_in(&mut a, &first, owner, PASSWORD)?;
    let backup = Backup::generate()?;
    let code = backup.display();
    created.replace_backup(&mut a, backup.confirm(&code)?)?;
    created.renew(&mut a)?;
    let id = created.login_id("https://site.invalid/", "alice")?;
    // 隔离宿主在此执行邮件重置和真实新口令登录，不向测试客户端传递口令或令牌。
    if let Some(mode @ ("original" | "offline" | "empty" | "revoked")) = scenario.as_deref() {
        created.save(&mut a, id, 1, ITEM)?;
        call(json!({"reset":true}))?;
        let password = b"changed synthetic password";
        if Unlocked::sign_in(&mut b, &second, owner, password).is_ok() {
            return Err(Error);
        }
        if mode == "revoked" {
            if Unlocked::sign_in(&mut a, &first, owner, password).is_ok() {
                return Err(Error);
            }
            return Ok(());
        }
        if mode == "empty" {
            // 新库只在显式操作后出现，未授权设备不能用旧标识读到已归档条目。
            let empty = Unlocked::restore_settings(
                &mut b,
                &second,
                owner,
                password,
                RecoveryChoice::StartOver,
            )?;
            if !empty.list(&mut b, None)?.is_empty()
                || empty.login_id("https://site.invalid/", "alice")? == id
            {
                return Err(Error);
            }
            empty.save(
                &mut b,
                empty.login_id("https://site.invalid/", "bob")?,
                1,
                ITEM,
            )?;
            return Ok(());
        }
        if mode == "original" {
            let restored = Unlocked::sign_in(&mut a, &first, owner, password)?;
            if restored.load(&mut a, id, 1)?.1.as_slice() != ITEM {
                return Err(Error);
            }
            // 邮件重置后旧备份仍有效，另一台设备可用新密码重新打开。
            let other = Unlocked::sign_in(&mut b, &second, owner, password)?;
            if other.load(&mut b, id, 1)?.1.as_slice() != ITEM {
                return Err(Error);
            }
            other.save(&mut b, id, 2, b"after-reset")?;
            if restored.load(&mut a, id, 2)?.1.as_slice() != b"after-reset" {
                return Err(Error);
            }
            return Ok(());
        }
        let restored = Unlocked::restore_settings(
            &mut b,
            &second,
            owner,
            password,
            RecoveryChoice::FromBackup(Recovery::parse(&code)?),
        )?;
        if restored.load(&mut b, id, 1)?.1.as_slice() != ITEM {
            return Err(Error);
        }
        return Ok(());
    }
    if scenario.as_deref() == Some("change") {
        created.save(&mut a, id, 1, ITEM)?;
        const NEW: &[u8] = b"changed synthetic password";
        // 第一次由数据库故障注入拒绝。旧密码和旧封装必须仍相互匹配。
        if change_password(&mut a, &first, owner, PASSWORD, NEW).is_ok() {
            return Err(Error);
        }
        let old = Unlocked::open(&mut a, &first, owner, PASSWORD, Action::Unlock)?;
        if old.load(&mut a, id, 1)?.1.as_slice() != ITEM {
            return Err(Error);
        }
        change_password(&mut a, &first, owner, PASSWORD, NEW)?;
        let changed = Unlocked::open(&mut b, &second, owner, NEW, Action::Unlock)?;
        if changed.login_id("https://site.invalid/", "alice")? != id
            || changed.load(&mut b, id, 1)?.1.as_slice() != ITEM
        {
            return Err(Error);
        }
        let fresh = Backup::generate()?;
        let new_code = fresh.display();
        let recovered = Unlocked::open(
            &mut b,
            &second,
            owner,
            NEW,
            Action::Recover(Recovery::parse(&code)?, fresh.confirm(&new_code)?),
        )?;
        if recovered.load(&mut b, id, 1)?.1.as_slice() != ITEM {
            return Err(Error);
        }
        return Ok(());
    }
    created.save(&mut a, id, 1, ITEM)?;
    let unlocked = Unlocked::sign_in(&mut b, &second, owner, PASSWORD)?;
    unlocked.renew(&mut b)?;
    let directory = unlocked.list(&mut b, None)?;
    let &[(discovered, version)] = directory.as_slice() else {
        return Err(Error);
    };
    if !unlocked.list(&mut b, Some(discovered))?.is_empty()
        || unlocked.load(&mut b, discovered, version)?.1.as_slice() != ITEM
    {
        return Err(Error);
    }
    if unlocked.save(&mut b, id, 1, b"conflict").is_ok() {
        return Err(Error);
    }
    // 夹具在冲突后提升账号凭据版本，验证已有设备授权不会绕过改密锁定。
    if unlocked.load(&mut b, id, 1).is_ok() {
        return Err(Error);
    }
    let fresh = Backup::generate()?;
    let new_code = fresh.display();
    let rotated = Unlocked::open(
        &mut a,
        &first,
        owner,
        PASSWORD,
        Action::Recover(Recovery::parse(&code)?, fresh.confirm(&new_code)?),
    )?;
    if unlocked.load(&mut b, id, 1).is_ok() || rotated.load(&mut a, id, 1)?.1.as_slice() != ITEM {
        return Err(Error);
    }
    let wrong = Backup::generate()?;
    let wrong_code = wrong.display();
    if Unlocked::open(
        &mut a,
        &first,
        owner,
        PASSWORD,
        Action::Recover(Recovery::parse(&code)?, wrong.confirm(&wrong_code)?),
    )
    .is_ok()
    {
        return Err(Error);
    }
    let other = Unlocked::open(&mut b, &second, owner, PASSWORD, Action::Unlock)?;
    if other.load(&mut b, id, 1)?.1.as_slice() != ITEM {
        return Err(Error);
    }
    rotated.revoke(&mut a, PASSWORD, second.public())?;
    if other.load(&mut b, id, 1).is_ok()
        || Unlocked::open(&mut b, &second, owner, PASSWORD, Action::Unlock).is_ok()
    {
        return Err(Error);
    }
    Ok(())
}
