// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import {html} from '//resources/lit/v3_0/lit.rollup.js';

// clang-format off
export function getHtml() {
  return html`<!--_html_template_start_-->
<if expr="_google_chrome">
  <img src="chrome://resources/cr_components/searchbox/icons/google_g_gradient.svg"
      class="top-toolbar-logo"
      alt=""
      aria-hidden="true">
</if>
<if expr="not _google_chrome">
<if expr="(is_win or is_macosx or is_linux) and not _is_chrome_for_testing">
  <!-- 桌面产品图标自带背景，深浅主题共用同一组倍率资源。 -->
  <img class="top-toolbar-logo" alt="" aria-hidden="true"
      srcset="chrome://theme/current-channel-logo@1x 1x,
              chrome://theme/current-channel-logo@2x 2x">
</if>
<if expr="not (is_win or is_macosx or is_linux) or _is_chrome_for_testing">
  <img class="top-toolbar-logo chrome-logo-light"
      src="chrome://resources/cr_components/searchbox/icons/chrome_product_cr23.svg"
      alt=""
      aria-hidden="true">
  <img class="top-toolbar-logo chrome-logo-dark"
      src="chrome://resources/images/chrome_logo_dark.svg"
      alt=""
      aria-hidden="true">
</if>
</if>
<!--_html_template_end_-->`;
}
// clang-format on
