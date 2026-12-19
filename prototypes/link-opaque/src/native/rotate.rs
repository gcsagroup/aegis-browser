//! 已开库用户在原生输入一次旧密码和新密码。服务端确认双试登录前不可丢弃原密钥。
use super::{Device, Error, Flow, Host, bytes};
use crate::{Login, Registration, protocol::Purpose};
use subtle::ConstantTimeEq;

/// 完成账号和密码库的原子改密。成功后所有会话均被撤销，回执丢失应重新登录确认。
pub fn change_password(
    host: &mut impl Host,
    device: &Device,
    owner: [u8; 32],
    old: &[u8],
    new: &[u8],
) -> Result<(), Error> {
    let count = std::str::from_utf8(new).map_err(|_| Error)?.chars().count();
    if !(15..=128).contains(&count) || bool::from(old.ct_eq(new)) {
        return Err(Error);
    }
    let mut flow = Flow::authenticate(host, device, owner, "change", old)?;
    let previous = flow.handshake(host, old)?;
    let keys = flow.scope.unlock(&previous, &bytes(&flow.reply["wrap"])?)?;
    drop(previous);
    let account = Registration::new(new)?;
    let vault = Registration::new(new)?;
    let mut request = [account.request(), vault.request()].concat();
    request.extend(keys.proof(&flow.message("master", "rotate", &request)?)?);
    flow.send(host, "rotate", &request)?;
    let ids = bytes(&flow.reply["id"])?;
    let replies = bytes(&flow.reply["response"])?;
    if ids.len() != 64 || replies.len() != 132 || ids[..32] == ids[32..] {
        return Err(Error);
    }
    let mut data = Vec::new();
    let mut trials = Vec::new();
    for (i, (purpose, reg)) in [(Purpose::Account, account), (Purpose::Vault, vault)]
        .into_iter()
        .enumerate()
    {
        let id = ids[i * 32..i * 32 + 32].try_into().map_err(|_| Error)?;
        let (record, expected) = reg.finalize(purpose, &id, &replies[i * 66..i * 66 + 66])?;
        let login = Login::new(new)?;
        data.extend(record);
        data.extend(login.request());
        trials.push((purpose, id, expected, login));
    }
    flow.send(host, "rotate-trial", &data)?;
    let replies = bytes(&flow.reply["response"])?;
    if replies.is_empty() || replies.len() % 2 != 0 {
        return Err(Error);
    }
    let mut commit = Vec::new();
    let mut export = None;
    // 两个域分别比较注册值和试登录值，绝不以账号域导出值封装主密钥。
    for ((purpose, id, expected, login), ke2) in trials
        .into_iter()
        .zip(replies.chunks_exact(replies.len() / 2))
    {
        let (ke3, actual) = login.finalize(purpose, &id, ke2)?;
        if !bool::from(actual.ct_eq(&expected[..])) {
            return Err(Error);
        }
        commit.extend(ke3);
        if matches!(purpose, Purpose::Vault) {
            export = Some(actual)
        }
    }
    commit.extend(keys.rewrap(&export.ok_or(Error)?)?);
    commit.extend(keys.proof(&flow.message("master", "rotate-commit", &commit)?)?);
    flow.send(host, "rotate-commit", &commit)?;
    flow.expect("done")
}
