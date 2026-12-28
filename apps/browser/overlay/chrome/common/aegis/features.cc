// Copyright 2026 GCSA
// Intended path: chrome/common/aegis/features.cc

#include "chrome/common/aegis/features.h"

#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/path_service.h"
#include "base/version.h"
#include "build/build_config.h"

namespace aegis::features {

// Chromium 120+ uses the 2-arg BASE_FEATURE form (name derived from
// identifier).
BASE_FEATURE(kAegisEnabled, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisTrackerBlocking, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisPhishInterstitial, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisFingerprintGuard, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisMinerGuard, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisBytecodeShadow, base::FEATURE_DISABLED_BY_DEFAULT);
BASE_FEATURE(kAegisFilterListUpdater, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisLinkSanitize, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisCookieJanitor, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisCnameUncloak, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisBounceTracking, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisPolicyWorker, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisPrivacyAi, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAiControl, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAgent, base::FEATURE_ENABLED_BY_DEFAULT);
#if BUILDFLAG(IS_WIN)
BASE_FEATURE(kAegisLegacyTaskPanel, base::FEATURE_DISABLED_BY_DEFAULT);
#else
BASE_FEATURE(kAegisLegacyTaskPanel, base::FEATURE_ENABLED_BY_DEFAULT);
#endif

base::FilePath BundledAssistantRoot() {
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  // Installed chrome.dll only. Never search PATH or mix development runtimes.
  base::FilePath assets;
  base::FilePath application;
  if (!base::CommandLine::ForCurrentProcess()->HasSwitch(kAssistantRuntimeSwitch) &&
      base::PathService::Get(base::DIR_ASSETS, &assets) &&
      base::PathService::Get(base::DIR_EXE, &application) &&
      assets.DirName() == application &&
      base::Version(assets.BaseName().AsUTF8Unsafe()).IsValid()) {
    return assets.AppendASCII("AegisAssistant");
  }
#endif
  return {};
}

bool IsAgentPanelEnabled() {
  return base::FeatureList::IsEnabled(kAegisAgent) &&
         (base::CommandLine::ForCurrentProcess()->HasSwitch(kAssistantRuntimeSwitch) ||
          !BundledAssistantRoot().empty() ||
          base::FeatureList::IsEnabled(kAegisLegacyTaskPanel));
}

BASE_FEATURE(kAegisAgentPageActions, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAgentBrowserTools, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAgentWebMcp, base::FEATURE_DISABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAgentWorkflows, base::FEATURE_ENABLED_BY_DEFAULT);
BASE_FEATURE(kAegisAgentTransactionPilot, base::FEATURE_DISABLED_BY_DEFAULT);

bool IsFingerprintGuardGloballyEnabled(bool pref_enabled) {
  return pref_enabled && base::FeatureList::IsEnabled(kAegisEnabled) &&
         base::FeatureList::IsEnabled(kAegisFingerprintGuard);
}

bool IsMinerGuardGloballyEnabled(bool pref_enabled) {
  return pref_enabled && base::FeatureList::IsEnabled(kAegisEnabled) &&
         base::FeatureList::IsEnabled(kAegisMinerGuard);
}

bool IsBytecodeShadowGloballyEnabled() {
  return base::FeatureList::IsEnabled(kAegisEnabled) &&
         base::FeatureList::IsEnabled(kAegisBytecodeShadow);
}

}  // namespace aegis::features
