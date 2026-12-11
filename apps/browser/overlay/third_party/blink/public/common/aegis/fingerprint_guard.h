// Copyright 2026 GCSA
// Intended path: third_party/blink/public/common/aegis/fingerprint_guard.h

#ifndef THIRD_PARTY_BLINK_PUBLIC_COMMON_AEGIS_FINGERPRINT_GUARD_H_
#define THIRD_PARTY_BLINK_PUBLIC_COMMON_AEGIS_FINGERPRINT_GUARD_H_

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>

#include "base/containers/span.h"
#include "third_party/blink/public/common/common_export.h"
#include "third_party/blink/public/common/user_agent/user_agent_metadata.h"

namespace blink::aegis {

inline constexpr size_t kFarblingSecretSize = 32;

enum class FarblingSurface : uint8_t {
  kCanvas = 1,
  kAudio = 2,
  kWebGL = 3,
  kWebGPU = 4,
};

// Renderer 进程级配置。密钥由 Browser Profile 持有，不直接编码到 JS 可见值。
BLINK_COMMON_EXPORT void SetFingerprintGuardConfiguration(
    bool enabled,
    base::span<const uint8_t> profile_secret,
    std::string_view paused_sites,
    base::span<const std::string> disabled_hosts = {});

// 兼容测试和早期初始化；生产代码应使用 SetFingerprintGuardConfiguration()。
BLINK_COMMON_EXPORT void SetFingerprintGuardEnabled(bool enabled);
BLINK_COMMON_EXPORT bool IsFingerprintGuardEnabled();
BLINK_COMMON_EXPORT bool IsFingerprintGuardEnabledForSite(
    std::string_view top_level_host);

// 对 Profile、schemeful 顶层站点、表面和 UTC 7 天周期保持稳定。
BLINK_COMMON_EXPORT uint64_t
FarblingTokenForSite(std::string_view schemeful_top_level_site,
                     FarblingSurface surface);

// 仅为原生回归测试保留；新 Renderer 代码应传入 schemeful 顶层站点。
BLINK_COMMON_EXPORT uint64_t FarblingTokenForHost(std::string_view host);

// 供原生测试锁定隐私契约的纯函数。
BLINK_COMMON_EXPORT uint64_t
ComputeFarblingTokenForTesting(base::span<const uint8_t> secret,
                               std::string_view schemeful_top_level_site,
                               FarblingSurface surface,
                               uint64_t epoch);
BLINK_COMMON_EXPORT bool FingerprintProtectionEnabledForSiteForTesting(
    bool enabled,
    std::string_view paused_sites,
    std::string_view top_level_host,
    int64_t now_unix_seconds);

// 本站指纹样本如何轮换。跟随全局使用原有的按站周期；固定跨重启不变；
// 启动随机只在浏览器进程内保持不变。
enum class FingerprintSampleMode : uint8_t { kFollow = 0, kFixed = 1, kLaunch = 2 };

// 语言、时区和样本模式按主机名下发到渲染进程。启动随机数每次浏览器进程生成一次。
BLINK_COMMON_EXPORT void SetSiteBrowsingRules(std::string_view content_languages,
                                              std::string_view time_zones,
                                              std::string_view sample_modes,
                                              std::string_view geolocation_pins,
                                              std::string_view user_agents,
                                              uint64_t launch_nonce);
BLINK_COMMON_EXPORT std::string SiteContentLanguageForHost(std::string_view host);
BLINK_COMMON_EXPORT std::string SiteTimeZoneForHost(std::string_view host);
// 本站地图选点。没有选点时返回 false，调用方继续使用设备定位。
BLINK_COMMON_EXPORT bool HasSiteGeolocationPinForHost(std::string_view host);
BLINK_COMMON_EXPORT bool SiteGeolocationPinForHost(std::string_view host,
                                                  double* latitude,
                                                  double* longitude);
// 本站 User-Agent。空字符串表示沿用浏览器原来的标识。
BLINK_COMMON_EXPORT std::string SiteUserAgentForHost(std::string_view host);
// 由 User-Agent 文本推出 navigator.platform，让标识和平台字段一致。
BLINK_COMMON_EXPORT std::string PlatformForSiteUserAgent(
    std::string_view user_agent);
// userAgentData.platform 使用的系统名，和 navigator.platform 不是同一个字符串。
BLINK_COMMON_EXPORT std::string ClientHintPlatformForUserAgent(
    std::string_view user_agent);
BLINK_COMMON_EXPORT bool SiteUserAgentIsMobile(std::string_view user_agent);
// 让请求头里的 Client Hints 和 navigator.userAgentData 使用同一套系统信息。
BLINK_COMMON_EXPORT void ApplySiteUserAgentMetadata(
    std::string_view host,
    UserAgentMetadata* metadata);
BLINK_COMMON_EXPORT FingerprintSampleMode
FingerprintSampleModeForHost(std::string_view host);
BLINK_COMMON_EXPORT uint64_t FingerprintEpochForMode(FingerprintSampleMode mode,
                                                    uint64_t launch_nonce,
                                                    int64_t now_unix_seconds);
BLINK_COMMON_EXPORT uint64_t CurrentFingerprintEpochForHost(std::string_view host);
BLINK_COMMON_EXPORT uint64_t
FarblingTokenForSiteAtEpoch(std::string_view schemeful_top_level_site,
                            FarblingSurface surface,
                            uint64_t epoch);
// 样本标记只用于本机核对是否轮换，不能还原防护密钥。
BLINK_COMMON_EXPORT std::string FingerprintSampleMark(std::string_view host,
                                                     base::span<const uint8_t> secret,
                                                     FingerprintSampleMode mode,
                                                     uint64_t launch_nonce,
                                                     int64_t now_unix_seconds);

BLINK_COMMON_EXPORT uint64_t BucketWebGPUMaxBufferSize(uint64_t actual);
BLINK_COMMON_EXPORT uint32_t BucketWebGPUMaxWorkgroupStorage(uint32_t actual);
BLINK_COMMON_EXPORT uint32_t BucketWebGPUMaxTexture3D(uint32_t actual);

}  // namespace blink::aegis

#endif  // THIRD_PARTY_BLINK_PUBLIC_COMMON_AEGIS_FINGERPRINT_GUARD_H_
