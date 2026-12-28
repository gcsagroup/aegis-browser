//! Link 账号登录内核，供门户和浏览器专用登录页的独立 Worker 使用。密码库仍为原型。
#![forbid(unsafe_code)]

#[cfg(all(feature = "link-vault", not(target_arch = "wasm32")))]
pub mod native;
mod protocol;
mod upgrade;
#[cfg(not(target_arch = "wasm32"))]
pub mod vault;
#[cfg(target_arch = "wasm32")]
mod web;

pub use protocol::{Error, Login, Registration};
pub use upgrade::AccountUpgrade;
