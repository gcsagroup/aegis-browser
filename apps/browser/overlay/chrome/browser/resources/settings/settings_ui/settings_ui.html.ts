// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import {html} from 'chrome://resources/lit/v3_0/lit.rollup.js';

import type {SettingsUiElement} from './settings_ui.js';

export function getHtml(this: SettingsUiElement) {
  const {
    onCrToolbarMenuClick_,
    onSearchChanged_,
    onToolbarNarrowChanged_,
    onSettingsHomeClick_,
    onMenuClose_,
    onIronActivate_,
    onToolbarSpinnerActiveChanged_,
    onSearchFinished_,
    onSearchResultInteraction_,
  } = this;
  return html`<!--_html_template_start_-->
<cr-toolbar id="toolbar" page-name="$i18n{settings}"
    clear-label="$i18n{clearSearch}" autofocus
    search-prompt="$i18n{searchPrompt}"
    @cr-toolbar-menu-click="${onCrToolbarMenuClick_}"
    ?spinner-active="${this.toolbarSpinnerActive_}"
    menu-label="$i18n{menuButtonLabel}"
    @search-changed="${onSearchChanged_}" role="banner"
    ?narrow="${this.narrow_}" @narrow-changed="${onToolbarNarrowChanged_}"
    narrow-threshold="980" ?show-menu="${this.getLeftMenuHidden_()}">
<if expr="not _google_chrome and not _is_chrome_for_testing">
  <a slot="product-logo" href="/aegis" id="aegisSettingsLink"
      aria-label="$i18n{aegisSettingsTitle}" @click="${onSettingsHomeClick_}">
    <img id="settingsAppIcon" src="/aegis/account_icon.png" width="24" height="24" alt="">
  </a>
</if>
</cr-toolbar>
${this.isSettingsSearch2026Enabled_ ? html`
  <settings-search-dropdown .query="${this.lastSearchQuery_}">
  </settings-search-dropdown>
` : ''}
<cr-drawer id="drawer" @close="${onMenuClose_}" heading="$i18n{settings}"
    align="$i18n{textdirection}">
  <div slot="body">
    <cr-lazy-render-lit id="drawerMenu"
        .template="${() => html`
          <settings-menu @iron-activate="${onIronActivate_}">
          </settings-menu>
        `}">
    </cr-lazy-render-lit>
  </div>
</cr-drawer>
<div id="container" class="no-outline cr-scrollable">
  <div id="scrollableShadow" class="cr-scrollable-top-shadow"></div>
  <div id="left" ?hidden="${this.getLeftMenuHidden_()}">
    <settings-menu id="leftMenu"
        @iron-activate="${onIronActivate_}">
    </settings-menu>
  </div>
  <settings-main id="main" .toolbarSpinnerActive="${this.toolbarSpinnerActive_}"
      @toolbar-spinner-active-changed="${onToolbarSpinnerActiveChanged_}"
      @search-finished="${onSearchFinished_}"
      @search-result-interaction="${onSearchResultInteraction_}">
  </settings-main>
  <!-- An additional child of the flex #container to take up space,
       aligned with the right-hand child of the flex toolbar. -->
  <div id="right" ?hidden="${this.narrow_}"></div>
</div>
<!--_html_template_end_-->`;
}
