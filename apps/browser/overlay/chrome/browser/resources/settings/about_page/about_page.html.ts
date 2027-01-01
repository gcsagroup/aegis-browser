// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import {html} from '//resources/lit/v3_0/lit.rollup.js';

import {RestartType} from '../relaunch_mixin_lit.js';

import type {SettingsAboutPageElement} from './about_page.js';

// 关于页只展示本地版本和后端更新状态，下载、安装由各平台更新器负责。
export function getHtml(this: SettingsAboutPageElement) {
  return html`<!--_html_template_start_-->
<settings-section page-title="$i18n{aboutPageTitle}">
  <div class="cr-row two-line first">
<if expr="_google_chrome or _is_chrome_for_testing">
    <img id="productLogo" @click="${this.onProductLogoClick_}"
        srcset="chrome://theme/current-channel-logo@1x 1x,
                chrome://theme/current-channel-logo@2x 2x"
        alt="$i18n{aboutProductLogoAlt}"
        role="presentation">
</if>
<if expr="not _google_chrome and not _is_chrome_for_testing">
    <img id="productLogo" @click="${this.onProductLogoClick_}"
        src="/aegis/account_icon.png"
        alt="$i18n{aboutProductLogoAlt}"
        title="$i18n{aboutProductDescription}"
        role="presentation">
</if>
    <div class="product-heading">
      <div class="product-title">$i18n{aboutProductTitle}</div>
<if expr="is_chromeos">
      <div class="secondary">$i18n{aboutBrowserVersion}</div>
</if>
    </div>
  </div>
  <div class="cr-row two-line">
    <div class="flex cr-padded-text">
<if expr="not is_chromeos">
      <div class="aegis-update-status">
        <div class="aegis-update-message">
          <div class="icon-container" aria-hidden="true">
            <cr-icon id="updateStatusIcon"
                ?hidden="${!this.shouldShowIcons_() || this.shouldShowThrobber_()}"
                icon="${this.getUpdateStatusIcon_()}">
            </cr-icon>
            <span id="throbber" ?hidden="${!this.shouldShowThrobber_()}"></span>
          </div>
          <div class="update-details">
            <div id="updateStatusMessage" ?hidden="${!this.shouldShowUpdateStatus_()}">
              <div role="status"
                  .innerHTML="${this.getUpdateStatusMessage_()}">
              </div>
<if expr="_google_chrome or _is_chrome_for_testing">
              <a ?hidden="${!this.shouldShowLearnMoreLink_()}" target="_blank"
                  href="https://support.google.com/chrome?p=update_error"
                  aria-label="$i18nPolymer{aboutLearnMoreUpdatingErrors}">
                $i18n{learnMore}
              </a>
</if>
            </div>
            <span id="deprecationWarning"
                ?hidden="${!this.obsoleteSystemInfo_.obsolete}">
              $i18n{aboutObsoleteSystem}
<if expr="_google_chrome or _is_chrome_for_testing">
              <a href="$i18n{aboutObsoleteSystemURL}" target="_blank"
                  aria-label="$i18nPolymer{aboutLearnMoreSystemRequirements}">
                $i18n{learnMore}
              </a>
</if>
            </span>
            <div class="secondary version-info">
<if expr="not _google_chrome and not _is_chrome_for_testing">
              <span>$i18n{aegisProductVersion}</span>
</if>
              <span>$i18n{aboutBrowserVersion}</span>
            </div>
          </div>
        </div>
<if expr="not _google_chrome and not _is_chrome_for_testing">
<if expr="is_macosx">
        <cr-button id="aegisCheckUpdate" @click="${this.onAegisCheckUpdateClick_}"
            ?disabled="${this.shouldShowThrobber_()}"
            ?hidden="${this.shouldShowAegisUpdate_()}">
          ${this.getAegisCheckLabel_()}
        </cr-button>
</if>
        <cr-button id="aegisShowUpdate" @click="${this.onAegisShowUpdateClick_}"
            ?hidden="${!this.shouldShowAegisUpdate_()}">$i18n{aegisShowUpdate}</cr-button>
</if>
        <cr-button id="relaunch" class="action-button"
            ?hidden="${!this.shouldShowRelaunch_()}" @click="${this.onRelaunchClick_}">
          $i18n{aboutRelaunch}
        </cr-button>
      </div>
<if expr="not _google_chrome and not _is_chrome_for_testing">
      <div class="aegis-update-actions"
          ?hidden="${!this.showManualInstall_()}">
<if expr="not is_macosx">
        <div class="secondary">$i18n{aegisUpdateHint}</div>
        <div class="secondary" ?hidden="${!this.isAegisDownloadActive_()}">
          $i18n{aegisDownloadPageHint}
        </div>
</if>
        <a id="aegisReleases" href="https://github.com/gcsagroup/aegis-browser/releases"
            target="_blank" rel="noopener">$i18n{aegisReleases}</a>
      </div>
</if>
</if>
    </div>
  </div>
<if expr="_google_chrome and is_macosx">
  ${!this.promoteUpdaterStatus_.hidden ? html`
    <div id="promoteUpdater" class="cr-row ${this.getPromoteUpdaterClass_()}"
        ?actionable="${this.promoteUpdaterStatus_.actionable}"
        @click="${this.onPromoteUpdaterClick_}">
      <div class="flex">
        ${this.promoteUpdaterStatus_.text}
        <a href="https://support.google.com/chrome/answer/95414" target="_blank"
            id="updaterLearnMore" @click="${this.onLearnMoreClick_.bind(this)}"
            aria-label="$i18nPolymer{aboutLearnMoreUpdating}">
          $i18n{learnMore}
        </a>
      </div>
      <cr-icon-button class="subpage-arrow"
          ?hidden="${!this.promoteUpdaterStatus_.actionable}"
          ?disabled="${this.promoteUpdaterStatus_.disabled}"
          aria-label="${this.promoteUpdaterStatus_.text}">
      </cr-icon-button>
    </div>
  ` : ''}
</if>
<if expr="_google_chrome or _is_chrome_for_testing">
  <cr-link-row class="hr" id="help" @click="${this.onHelpClick_}"
      label="$i18n{aboutGetHelpUsingChrome}" external>
  </cr-link-row>
</if>
<if expr="_google_chrome">
  <cr-link-row class="hr" id="reportIssue" @click="${this.onReportIssueClick_}"
      ?hidden="${!this.feedbackAllowedPref_?.value}"
      label="$i18n{aboutReportAnIssue}" external>
  </cr-link-row>
  <cr-link-row class="hr" id="privacyPolicy"
      @click="${this.onPrivacyPolicyClick_}" label="$i18n{aboutPrivacyPolicy}"
      external>
  </cr-link-row>
</if>
  <cr-link-row class="hr" @click="${this.onManagementPageClick_}"
      start-icon="${this.managedByIcon_}" label="$i18n{managementPage}"
      role-description="$i18n{subpageArrowRoleDescription}"
      ?hidden="${!this.isManaged_}">
  </cr-link-row>
</settings-section>

<if expr="not _google_chrome and not _is_chrome_for_testing">
<settings-section page-title="$i18n{aegisCreditsTitle}">
</if>
<if expr="_google_chrome or _is_chrome_for_testing">
<settings-section>
</if>
  <div class="info-sections">
    <div class="info-section">
<if expr="not _google_chrome and not _is_chrome_for_testing">
      <div class="secondary">$i18n{aegisCreditsDescription}</div>
</if>
<if expr="_google_chrome or _is_chrome_for_testing">
      <div class="secondary">$i18n{aboutProductTitle}</div>
</if>
      <div class="secondary">$i18n{aboutProductCopyright}</div>
    </div>

    <div class="info-section">
      <div class="secondary">$i18nRaw{aboutProductLicense}</div>
    </div>
<if expr="_google_chrome or _is_chrome_for_testing_branded">
    <div class="secondary">
      <a id="tos" href="$i18n{aboutTermsURL}">$i18n{aboutProductTos}</a>
    </div>
</if>
<if expr="not is_chromeos">
    ${this.shouldShowRelaunchDialog ? html`
      <relaunch-confirmation-dialog .restartType="${RestartType.RELAUNCH}"
          @close="${this.onRelaunchDialogClose}">
      </relaunch-confirmation-dialog>
    ` : ''}
</if>
  </div>
</settings-section>
<!--_html_template_end_-->`;
}
