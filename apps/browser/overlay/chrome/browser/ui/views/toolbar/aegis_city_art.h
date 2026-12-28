// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_CITY_ART_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_CITY_ART_H_

#include <cstdint>
#include <string_view>

#include "base/containers/span.h"

namespace aegis::shield {
// 使用 Chromium 自带的 Clang 直接嵌入本地 PNG。主题切换时只解码当前一张，
// 不将站点或城市发送到网络。自定义位置和“跟随本机”共用无地标的山景。
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wc23-extensions"
// 新版 Clang 将 C++ 中的 #embed 归入 C++26 扩展。
#if __has_warning("-Wc++26-extensions")
#pragma clang diagnostic ignored "-Wc++26-extensions"
#endif
inline base::span<const uint8_t> CityArt(std::string_view city, bool dark) {
  if (city == "berlin") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/berlin-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/berlin-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "cairo") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/cairo-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/cairo-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "johannesburg") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/johannesburg-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/johannesburg-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "london") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/london-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/london-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "los_angeles") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/los_angeles-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/los_angeles-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "mexico_city") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/mexico_city-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/mexico_city-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "new_york") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/new_york-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/new_york-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "paris") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/paris-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/paris-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "seoul") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/seoul-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/seoul-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "shanghai") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/shanghai-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/shanghai-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "singapore") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/singapore-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/singapore-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "sydney") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/sydney-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/sydney-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "taipei") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/taipei-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/taipei-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  if (city == "tokyo") {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/tokyo-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/tokyo-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
  {
    static constexpr uint8_t light_png[] = {
#embed "site-panel/device-light.png"
    };
    static constexpr uint8_t dark_png[] = {
#embed "site-panel/device-dark.png"
    };
    return dark ? base::span<const uint8_t>(dark_png)
                : base::span<const uint8_t>(light_png);
  }
}
#pragma clang diagnostic pop
}  // namespace aegis::shield

#endif  // CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_CITY_ART_H_
