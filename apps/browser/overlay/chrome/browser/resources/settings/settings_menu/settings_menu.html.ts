// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import {html} from 'chrome://resources/lit/v3_0/lit.rollup.js';

import type {SettingsMenuElement} from './settings_menu.js';

export function getHtml(this: SettingsMenuElement) {
  const {onIronActivate_, onLinkClick_} = this;
  return html`<!--_html_template_start_-->
<div role="navigation">
  <cr-menu-selector id="menu" selectable="a:not(#extensionsLink)"
      attr-for-selected="href" @iron-activate="${onIronActivate_}"
      @click="${onLinkClick_}" selected-attribute="selected">
    <!-- 个人资料和自动填充保留原生控件 ID，即使因资料限制而隐藏也可查询。 -->
    <a role="menuitem" id="link" href="/aegisLink" class="cr-nav-menu-item category"
        ?hidden="${!this.account_}">
      <cr-icon icon="settings:person" aria-hidden="true"></cr-icon>
      <span class="menu-label">${this.account_?.title}</span>
      <cr-ripple></cr-ripple>
    </a>
    <a role="menuitem" id="people" href="/people"
        class="cr-nav-menu-item ${this.profile_?.primary ? 'category' : 'child'}"
        ?hidden="${!this.profile_ || (!this.profile_.primary && this.profile_.group !== this.activeGroup_)}">
      ${this.profile_?.primary ? html`<cr-icon icon="settings:person" aria-hidden="true"></cr-icon>` : ''}
      <span class="menu-label">${this.profile_?.title}</span>
      <cr-ripple></cr-ripple>
    </a>
    <a role="menuitem" id="autofill" href="/autofill"
        class="cr-nav-menu-item ${this.autofill_?.primary ? 'category' : 'child'}"
        ?hidden="${!this.autofill_ || (!this.autofill_.primary && this.autofill_.group !== this.activeGroup_)}">
      ${this.autofill_?.primary ? html`<cr-icon icon="settings:person" aria-hidden="true"></cr-icon>` : ''}
      <span class="menu-label">${this.autofill_?.title}</span>
      <cr-ripple></cr-ripple>
    </a>
    ${this.categories_.map(item => html`
      <a role="menuitem" id="${item.id}" href="${item.path}"
          class="cr-nav-menu-item ${item.primary ? 'category' : 'child'}"
          ?hidden="${!item.primary && (this.collapsed || item.group !== this.activeGroup_)}"
          ?active-group="${item.primary && item.group === this.activeGroup_}"
          title="${item.title}" target="${item.id === 'extensionsLink' ? '_blank' : '_self'}">
        ${item.primary ? html`<cr-icon icon="${item.icon}" aria-hidden="true"></cr-icon>` : ''}
        <span class="menu-label">${item.title}</span>
        ${item.id === 'extensionsLink' ? html`<div class="cr-icon icon-external"></div>` : ''}
        <cr-ripple></cr-ripple>
      </a>
    `)}
  </cr-menu-selector>
</div>
<!--_html_template_end_-->`;
}
