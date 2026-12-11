# Android 网站加速运行库

Android 浏览器通过 C ABI 调用与 iOS 共用的 Xray 运行时。每个句柄独立管理一个出口、监听端口和数据流，出口配置由浏览器生成。账号节点使用每次会话随机生成的 Basic 凭据验证本机 HTTP 代理请求。供内部 DEV/Alpha 验证的无认证接口也支持 SOCKS5。所有监听仅绑定到 IPv4 回环地址。

## 浏览器调用

1. 确认构建渠道、用户资料和授权后创建核心，加载出口配置。调用 `AegisAndroidCorePrepareAuthenticatedHTTPLoopback` 预留端口。传入端口 0 可让系统分配端口。
2. 验证上游并等待 Chromium 网络服务确认登记，然后调用 `AegisAndroidCoreActivateLoopback`。监听器在此之前拒绝连接。
3. 撤销时先调用 `AegisAndroidCoreRevokeLoopback`，关闭现有隧道并保留端口。网络服务移除登记后再销毁句柄。上游中断会终止隧道，浏览器可据此显示失败。

HTTP 转发会去除逐跳标头与本机代理认证标头。C 调用方负责缓冲区，应在工作线程上执行阻塞的读写。Android 11 及以上使用 anet 的地址枚举，避免依赖受限制的网络接口信息。

## 构建与验证

产品入口 `apps/browser/scripts/build-android.sh` 会为支持网站加速的 arm64 APK 和 App Bundle 编译运行库。Linux 使用该 Chromium checkout 的 clang 和 NDK sysroot，Go 版本由本目录的 `go.mod` 固定。APK 内可核查 `lib/arm64-v8a/libaegis_android_access_core.so` 和 `assets/AegisAccessNotices.txt`。后者按实际编入的 Go 模块生成。

直接使用 GN 和 Ninja 时，先从产品仓库为本次输出目录准备库和许可文件，再按通常方式运行 GN。目录示例如下。

```sh
python3 apps/browser/scripts/build-android-access-core.py "$CHROMIUM_ROOT/src" "$CHROMIUM_ROOT/src/out/AegisAndroid"
```

从本目录运行核心测试。受控 VLESS 用例验证 HTTP CONNECT 和 SOCKS5 的双向传输、撤销以及上游失联后的行为。

```sh
go test -race -mod=readonly ./...
```
