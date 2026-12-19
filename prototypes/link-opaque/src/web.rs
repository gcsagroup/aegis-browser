//! 网页绑定只提供账号握手，密码库代码在构建时排除。调用方须在取消时 free 状态并清理输入缓冲区。
use crate::Login;
#[cfg(not(feature = "link-account"))]
use crate::Registration;
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

// 两个独立的一次性句柄避免 JS 持有序列化私有握手状态。
macro_rules! account_exchange {
    ($name:ident, $inner:ident) => {
        #[wasm_bindgen]
        pub struct $name($inner);

        #[wasm_bindgen]
        impl $name {
            /// 仅接受调用组件本次输入的 UTF-8 字节。
            #[wasm_bindgen(constructor)]
            pub fn new(password: Vec<u8>) -> Result<Self, JsError> {
                $inner::new(&Zeroizing::new(password))
                    .map(Self)
                    .map_err(|_| JsError::new("opaque rejected"))
            }
            /// 返回可传输的协议消息。
            pub fn request(&self) -> Vec<u8> {
                self.0.request().to_vec()
            }
            /// 消费状态并完成本轮，出错时禁止回退到旧密码接口。
            pub fn finish(self, id: &[u8], response: &[u8]) -> Result<Vec<u8>, JsError> {
                let id = id.try_into().map_err(|_| JsError::new("opaque rejected"))?;
                self.0
                    .finish(id, response)
                    .map_err(|_| JsError::new("opaque rejected"))
            }
        }
    };
}
#[cfg(not(feature = "link-account"))]
account_exchange!(AccountRegistration, Registration);
account_exchange!(AccountLogin, Login);

/// 只向网页暴露一次性操作和协议消息，出错或取消后由调用方释放句柄。
#[wasm_bindgen(js_name = AccountUpgrade)]
pub struct WebUpgrade(crate::AccountUpgrade);

#[wasm_bindgen(js_class = AccountUpgrade)]
impl WebUpgrade {
    /// 取得本次旧登录的同一份输入，擦除绑定层转交的副本。
    #[wasm_bindgen(constructor)]
    pub fn new(password: Vec<u8>) -> Result<Self, JsError> {
        crate::AccountUpgrade::new(&Zeroizing::new(password))
            .map(Self)
            .map_err(|_| JsError::new("opaque rejected"))
    }

    /// 旧登录只携带盲化请求，口令验证成功后再处理注册响应。
    pub fn request(&self) -> Vec<u8> {
        self.0.request().to_vec()
    }

    /// 生成账号注册记录，不将密钥暴露给 JS。
    pub fn stage(&mut self, id: &[u8], response: &[u8]) -> Result<Vec<u8>, JsError> {
        let id = id.try_into().map_err(|_| JsError::new("opaque rejected"))?;
        self.0
            .stage(id, response)
            .map_err(|_| JsError::new("opaque rejected"))
    }

    /// 返回绑定本轮注册的试登录 KE1。
    #[wasm_bindgen(js_name = trialRequest)]
    pub fn trial_request(&self) -> Vec<u8> {
        self.0.trial_request().to_vec()
    }

    /// 完成一次性试登录，提交 KE3 之前必须在 WASM 内比较导出值。
    pub fn finish(self, response: &[u8]) -> Result<Vec<u8>, JsError> {
        self.0
            .finish(response)
            .map_err(|_| JsError::new("opaque rejected"))
    }
}
