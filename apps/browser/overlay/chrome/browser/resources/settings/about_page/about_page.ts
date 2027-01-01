// Copyright 2016 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * @fileoverview 关于页展示版本及更新状态，下载、校验和安装归原生后端管理。
 */

// <if expr="not is_chromeos">
import '../relaunch_confirmation_dialog.js';
// </if>
import '../icons.html.js';
import '../settings_page/settings_section.js';
import 'chrome://resources/cr_elements/cr_button/cr_button.js';
import 'chrome://resources/cr_elements/cr_icon_button/cr_icon_button.js';
import 'chrome://resources/cr_elements/cr_icon/cr_icon.js';
import 'chrome://resources/cr_elements/cr_link_row/cr_link_row.js';
import 'chrome://resources/cr_elements/icons.html.js';

import {PrefServiceObserverMixinLit} from '/shared/settings/prefs2/pref_service_observer_mixin_lit.js';
import {I18nMixinLit} from 'chrome://resources/cr_elements/i18n_mixin_lit.js';
import {WebUiListenerMixinLit} from 'chrome://resources/cr_elements/web_ui_listener_mixin_lit.js';
import {assert} from 'chrome://resources/js/assert.js';
// <if expr="_google_chrome">
import {OpenWindowProxyImpl} from 'chrome://resources/js/open_window_proxy.js';
// </if>
import {sanitizeInnerHtml} from 'chrome://resources/js/parse_html_subset.js';
import {CrLitElement} from 'chrome://resources/lit/v3_0/lit.rollup.js';

import {loadTimeData} from '../i18n_setup.js';
import {RelaunchMixinLit, RestartType} from '../relaunch_mixin_lit.js';
import type {SettingsPlugin} from '../settings_main/settings_plugin.js';

import {getCss} from './about_page.css.js';
import {getHtml} from './about_page.html.js';
import type {AboutPageBrowserProxy, UpdateStatusChangedEvent} from './about_page_browser_proxy.js';
import {AboutPageBrowserProxyImpl, UpdateStatus} from './about_page_browser_proxy.js';
// clang-format off
// <if expr="_google_chrome and is_macosx">
import type {PromoteUpdaterStatus} from './about_page_browser_proxy.js';
// </if>
// clang-format on

// <if expr="_google_chrome">
export const ABOUT_PAGE_PRIVACY_POLICY_URL: string =
    'https://policies.google.com/privacy';
// </if>

export interface SettingsAboutPageElement {
  $: {
    productLogo: HTMLElement,
    // <if expr="not is_chromeos">
    deprecationWarning: HTMLElement,
    updateStatusMessage: HTMLElement,
    // </if>
  };
}

const SettingsAboutPageElementBase =
    RelaunchMixinLit(PrefServiceObserverMixinLit(
        WebUiListenerMixinLit(I18nMixinLit(CrLitElement))));

export class SettingsAboutPageElement extends SettingsAboutPageElementBase
    implements SettingsPlugin {
  static get is() {
    return 'settings-about-page';
  }

  static override get styles() {
    return getCss();
  }

  override render() {
    return getHtml.bind(this)();
  }

  static override get properties() {
    return {
      currentUpdateStatusEvent_: {type: Object},
      isManaged_: {type: Boolean},
      managedByIcon_: {type: String},

      // <if expr="_google_chrome and is_macosx">
      promoteUpdaterStatus_: {type: Object},
      // </if>

      // <if expr="not is_chromeos">
      obsoleteSystemInfo_: {type: Object},
      // </if>

      // <if expr="_google_chrome">
      feedbackAllowedPref_: {type: Object},
      // </if>
    };
  }

  // 挂载即请求检查，首帧保留状态行，避免首条回调把版本信息向下挤。
  private accessor currentUpdateStatusEvent_: UpdateStatusChangedEvent = {
    message: '',
    progress: 0,
    status: UpdateStatus.CHECKING,
  };
  protected accessor isManaged_: boolean = loadTimeData.getBoolean('isManaged');
  protected accessor managedByIcon_: string =
      loadTimeData.getString('managedByIcon');

  // <if expr="_google_chrome and is_macosx">
  protected accessor promoteUpdaterStatus_: PromoteUpdaterStatus = {
    hidden: true,
    disabled: true,
    actionable: false,
    text: '',
  };
  // </if>

  // <if expr="not is_chromeos">
  protected accessor obsoleteSystemInfo_:
      {obsolete: boolean, endOfLine: boolean} = {
        obsolete: loadTimeData.getBoolean('aboutObsoleteNowOrSoon'),
        endOfLine: loadTimeData.getBoolean('aboutObsoleteEndOfTheLine'),
      };
  // </if>

  // <if expr="_google_chrome">
  protected accessor feedbackAllowedPref_:
      chrome.settingsPrivate.PrefObject<boolean>|undefined;
  // </if>

  private aboutBrowserProxy_: AboutPageBrowserProxy =
      AboutPageBrowserProxyImpl.getInstance();

  override connectedCallback() {
    super.connectedCallback();

    this.aboutBrowserProxy_.pageReady();

    // <if expr="not is_chromeos">
    this.startListening_();
    // </if>

    // <if expr="_google_chrome">
    this.mirrorPref('feedback_allowed', 'feedbackAllowedPref_');
    // </if>
  }

  protected getPromoteUpdaterClass_(): string {
    // <if expr="_google_chrome and is_macosx">
    if (this.promoteUpdaterStatus_.disabled) {
      return 'cr-secondary-text';
    }
    // </if>

    return '';
  }

  // <if expr="not is_chromeos">
  private startListening_() {
    this.addWebUiListener(
        'update-status-changed', this.onUpdateStatusChanged_.bind(this));
    // <if expr="_google_chrome and is_macosx">
    this.addWebUiListener(
        'promotion-state-changed',
        this.onPromoteUpdaterStatusChanged_.bind(this));
    // </if>
    // 打开或刷新页面时只发起一次，先订阅以接住同步回放，不轮询或自动重试。
    this.aboutBrowserProxy_.refreshUpdateStatus();
  }

  private onUpdateStatusChanged_(event: UpdateStatusChangedEvent) {
    // 旧下载器也可能连续上报同一个整数百分比。阶段或操作入口变化
    // 仍需立即展示，不能仅按数字过滤安装开始、失败或待重启通知。
    const previous = this.currentUpdateStatusEvent_;
    if (event.status === UpdateStatus.UPDATING &&
        event.status === previous.status && event.progress === previous.progress &&
        event.message === previous.message &&
        event.aegisNative === previous.aegisNative &&
        event.aegisUpdateReady === previous.aegisUpdateReady) {
      return;
    }
    this.currentUpdateStatusEvent_ = event;
  }
  // </if>

  // <if expr="_google_chrome and is_macosx">
  private onPromoteUpdaterStatusChanged_(status: PromoteUpdaterStatus) {
    this.promoteUpdaterStatus_ = status;
  }

  /**
   * If #promoteUpdater isn't disabled, trigger update promotion.
   */
  protected onPromoteUpdaterClick_() {
    // This is necessary because #promoteUpdater is not a button, so by default
    // disable doesn't do anything.
    if (this.promoteUpdaterStatus_.disabled) {
      return;
    }
    this.aboutBrowserProxy_.promoteUpdater();
  }
  // </if>

  protected onLearnMoreClick_(event: Event) {
    // Stop the propagation of events, so that clicking on links inside
    // actionable items won't trigger action.
    event.stopPropagation();
  }

  protected onHelpClick_() {
    this.aboutBrowserProxy_.openHelpPage();
  }

  // 等首个更新事件后再显示旧下载器说明，避免原生模式闪现错误操作。
  protected showManualInstall_(): boolean {
    return this.currentUpdateStatusEvent_.aegisNative === false;
  }

  protected shouldShowAegisUpdate_(): boolean {
    return !!this.currentUpdateStatusEvent_.aegisUpdateReady;
  }

  protected onAegisShowUpdateClick_() {
    chrome.send('showAegisUpdate');
  }

  // <if expr="is_macosx">
  // Sparkle 的交互检查由用户触发，不能在页面挂载时主动弹出其窗口。
  protected getAegisCheckLabel_(): string {
    return this.currentUpdateStatusEvent_.status === UpdateStatus.FAILED ?
        this.i18n('retry') : this.i18n('aegisCheckUpdate');
  }

  protected onAegisCheckUpdateClick_() {
    this.aboutBrowserProxy_.refreshUpdateStatus(true);
  }
  // </if>

  protected onRelaunchClick_() {
    this.performRestart(RestartType.RELAUNCH);
  }

  // <if expr="not is_chromeos">
  protected shouldShowUpdateStatus_(): boolean {
    const {status, message} = this.currentUpdateStatusEvent_;
    return !this.obsoleteSystemInfo_.endOfLine &&
        (status !== UpdateStatus.DISABLED || !!message);
  }

  protected shouldShowRelaunch_(): boolean {
    return this.currentUpdateStatusEvent_.status === UpdateStatus.NEARLY_UPDATED;
  }

  protected shouldShowLearnMoreLink_(): boolean {
    return this.currentUpdateStatusEvent_.status === UpdateStatus.FAILED;
  }

  protected getUpdateStatusMessage_(): TrustedHTML {
    // 产品更新消息由本地后端生成，渲染前仍执行 HTML 清洗。
    // <if expr="not _google_chrome and not _is_chrome_for_testing">
    const event = this.currentUpdateStatusEvent_;
    if (event.message) {
      // 旧版静默安装器可能没有进度。此时只显示本地化的阶段名称。
      const percent = event.progress ?? 0;
      const suffix = event.status === UpdateStatus.UPDATING && percent > 0 &&
              percent <= 100 ?
          ` (${percent}%)` : '';
      return sanitizeInnerHtml(event.message + suffix, {tags: ['br', 'pre']});
    }
    // </if>
    switch (this.currentUpdateStatusEvent_.status) {
      case UpdateStatus.CHECKING:
      case UpdateStatus.NEED_PERMISSION_TO_UPDATE:
        return this.i18nAdvanced('aboutUpgradeCheckStarted');
      case UpdateStatus.NEARLY_UPDATED:
        return this.i18nAdvanced('aboutUpgradeRelaunch');
      case UpdateStatus.UPDATED:
        return this.i18nAdvanced('aboutUpgradeUpToDate');
      case UpdateStatus.UPDATING:
        assert(typeof this.currentUpdateStatusEvent_.progress === 'number');
        const progressPercent = this.currentUpdateStatusEvent_.progress + '%';

        if (this.currentUpdateStatusEvent_.progress > 0) {
          // NOTE(dbeam): some platforms (i.e. Mac) always send 0% while
          // updating (they don't support incremental upgrade progress). Though
          // it's certainly quite possible to validly end up here with 0% on
          // platforms that support incremental progress, nobody really likes
          // seeing that they're 0% done with something.
          return this.i18nAdvanced('aboutUpgradeUpdatingPercent', {
            substitutions: [progressPercent],
          });
        }
        return this.i18nAdvanced('aboutUpgradeUpdating');
      default:
        let result = '';
        const message = this.currentUpdateStatusEvent_.message;
        if (message) {
          result += message;
        }
        const connectMessage = this.currentUpdateStatusEvent_.connectionTypes;
        if (connectMessage) {
          result += `<div>${connectMessage}</div>`;
        }

        return sanitizeInnerHtml(result, {tags: ['br', 'pre']});
    }
  }

  protected getUpdateStatusIcon_(): string {
    // If this platform has reached the end of the line, display an error icon
    // and ignore UpdateStatus.
    if (this.obsoleteSystemInfo_.endOfLine) {
      return 'cr:error-filled';
    }

    switch (this.currentUpdateStatusEvent_.status) {
      case UpdateStatus.DISABLED_BY_ADMIN:
        return 'cr20:domain';
      case UpdateStatus.DISABLED:
        return this.currentUpdateStatusEvent_.message ? 'cr:info-outline' : '';
      case UpdateStatus.FAILED:
        return 'cr:error-filled';
      case UpdateStatus.UPDATED:
      case UpdateStatus.NEARLY_UPDATED:
        return 'cr:check-circle';
      default:
        return '';
    }
  }

  protected isAegisDownloadActive_(): boolean {
    return this.currentUpdateStatusEvent_.status === UpdateStatus.UPDATING;
  }

  protected shouldShowThrobber_(): boolean {
    if (this.obsoleteSystemInfo_.endOfLine) {
      return false;
    }

    switch (this.currentUpdateStatusEvent_.status) {
      case UpdateStatus.CHECKING:
      case UpdateStatus.UPDATING:
        return true;
      default:
        return false;
    }
  }
  // </if>

  protected onManagementPageClick_() {
    window.location.href = loadTimeData.getString('managementPageUrl');
  }

  protected onProductLogoClick_() {
    this.$.productLogo.animate(
        {
          transform: ['none', 'rotate(-10turn)'],
        },
        {
          duration: 500,
          easing: 'cubic-bezier(1, 0, 0, 1)',
        });
  }

  // <if expr="_google_chrome">
  protected onReportIssueClick_() {
    this.aboutBrowserProxy_.openFeedbackDialog();
  }

  protected onPrivacyPolicyClick_() {
    OpenWindowProxyImpl.getInstance().openUrl(ABOUT_PAGE_PRIVACY_POLICY_URL);
  }
  // </if>

  // <if expr="not is_chromeos">
  protected shouldShowIcons_(): boolean {
    if (this.obsoleteSystemInfo_.endOfLine) {
      return true;
    }
    return this.shouldShowUpdateStatus_();
  }
  // </if>

  // SettingsPlugin implementation
  searchContents(query: string) {
    // settings-about-page is intentionally not included in search.
    return Promise.resolve({
      canceled: false,
      matchCount: 0,
      wasClearSearch: query === '',
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'settings-about-page': SettingsAboutPageElement;
  }
}

customElements.define(SettingsAboutPageElement.is, SettingsAboutPageElement);
