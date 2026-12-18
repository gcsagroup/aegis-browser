// Copyright 2015 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * @fileoverview
 * 'settings-menu' shows a menu with a hardcoded set of pages and subpages.
 */
import 'chrome://resources/cr_elements/cr_menu_selector/cr_menu_selector.js';
import 'chrome://resources/cr_elements/cr_ripple/cr_ripple.js';
import 'chrome://resources/cr_elements/icons.html.js';
import 'chrome://resources/cr_elements/cr_icon/cr_icon.js';
import '../icons.html.js';
// <if expr="_google_chrome">
import '../internal/icons.html.js';

// </if>

import type {CrMenuSelectorElement} from 'chrome://resources/cr_elements/cr_menu_selector/cr_menu_selector.js';
import {assert} from 'chrome://resources/js/assert.js';
import {CrLitElement} from 'chrome://resources/lit/v3_0/lit.rollup.js';

import {loadTimeData} from '../i18n_setup.js';
import {getSettingsCatalog, getTopLevelRoute} from '../route.js';
import type {MetricsBrowserProxy} from '../metrics_browser_proxy.js';
import {AutofillSettingsReferrer, MetricsBrowserProxyImpl} from '../metrics_browser_proxy.js';
import type {Route} from '../router.js';
import {RouteObserverMixinLit, Router} from '../router.js';

import {getCss} from './settings_menu.css.js';
import {getHtml} from './settings_menu.html.js';

export interface SettingsMenuElement {
  $: {
    autofill: HTMLLinkElement,
    menu: CrMenuSelectorElement,
  };
}

const SettingsMenuElementBase = RouteObserverMixinLit(CrLitElement);

export class SettingsMenuElement extends SettingsMenuElementBase {
  static get is() {
    return 'settings-menu';
  }

  static override get styles() {
    return getCss();
  }

  override render() {
    return getHtml.bind(this)();
  }

  static override get properties() {
    return {
      collapsed: {
        type: Boolean,
        reflect: true,
      },

      activeGroup_: {type: String},
    };
  }

  accessor collapsed: boolean = false;
  protected accessor activeGroup_: string = '';
  private readonly entries_ = getSettingsCatalog().filter(item => !item.searchOnly);
  protected readonly account_ = this.entries_.find(item => item.id === 'link');
  protected readonly profile_ = this.entries_.find(item => item.id === 'people');
  protected readonly autofill_ = this.entries_.find(item => item.id === 'autofill');
  protected readonly categories_ = this.entries_.filter(item =>
      item !== this.account_ && item !== this.profile_ && item !== this.autofill_);
  private pathToActionMap_: Map<string, string>;
  private metricsBrowserProxy_: MetricsBrowserProxy =
      MetricsBrowserProxyImpl.getInstance();

  constructor() {
    super();

    this.pathToActionMap_ = new Map([
      ['/people', 'SettingsMenu_PeopleClicked'],
      ['/autofill', 'SettingsMenu_AutofillClicked'],
      ['/privacy', 'SettingsMenu_PrivacyClicked'],
      ['/performance', 'SettingsMenu_PerformanceClicked'],
      ['/ai', 'SettingsMenu_AiPageEntryPointClicked'],
      ['/appearance', 'SettingsMenu_AppearanceClicked'],
      ['/search', 'SettingsMenu_SearchClicked'],
      ['/defaultBrowser', 'SettingsMenu_DefaultBrowserClicked'],
      ['/onStartup', 'SettingsMenu_OnStartupClicked'],
      ['/languages', 'SettingsMenu_LanguagesClicked'],
      ['/downloads', 'SettingsMenu_DownloadsClicked'],
      ['/accessibility', 'SettingsMenu_AccessibilityClicked'],
      ['/system', 'SettingsMenu_SystemClicked'],
      ['/reset', 'SettingsMenu_ResetClicked'],
      ['/help', 'SettingsMenu_AboutClicked'],
    ]);
    if (loadTimeData.getString('settingsRefresh2026') !== '') {
      this.pathToActionMap_.set('/', 'SettingsMenu_HomeClicked');
      this.pathToActionMap_.set('/general', 'SettingsMenu_GeneralClicked');
    }
  }

  override currentRouteChanged(newRoute: Route) {
    const router = Router.getInstance();
    if (router.getQueryParameters().get('search')) {
      this.activeGroup_ = '';
      this.setSelectedPath_('');
      return;
    }
    const current = newRoute.path === '/' || newRoute.path === '/aegis' ?
        getTopLevelRoute() : newRoute;
    // 先找精确地址，避免网站规则吞掉其旧的脚本子路由。
    const selected = this.entries_.find(item => item.path === current.path) ??
        this.entries_.find(item => router.getRouteForPath(item.path)?.contains(current));
    this.activeGroup_ = selected?.group || '';
    this.setSelectedPath_(selected?.path || '');
  }

  focusFirstItem() {
    const firstFocusableItem = this.shadowRoot.querySelector<HTMLElement>(
        '[role=menuitem]:not([hidden])');
    if (firstFocusableItem) {
      firstFocusableItem.focus();
    }
  }

  /**
   * Prevent clicks on sidebar items from navigating. These are only links for
   * accessibility purposes, taps are handled separately.
   */
  protected readonly onLinkClick_ = (event: Event) => {
    const link = (event.target as HTMLElement).closest('a');
    if (!link) return;
    if (link.id === 'extensionsLink') {
      this.onExtensionsLinkClick_();
      return;
    }
    if (link.id === 'autofill') this.onAutofillClick_();
    event.preventDefault();
  };

  /**
   * Keeps both menus in sync. `path` needs to come from
   * `element.getAttribute('href')`. Using `element.href` will not work as it
   * would pass the entire URL instead of just the path.
   */
  private setSelectedPath_(path: string) {
    this.$.menu.selected = path;
  }

  protected readonly onIronActivate_ = (event: CustomEvent<{selected: string}>) => {
    const path = event.detail.selected;
    this.metricsBrowserProxy_.recordSettingsNavCategoryClicked();

    const action = this.pathToActionMap_.get(path);
    if (action) {
      this.metricsBrowserProxy_.recordAction(action);
    }

    const route = Router.getInstance().getRouteForPath(path);
    assert(route, `settings-menu encountered invalid path '${path}'`);
    Router.getInstance().navigateTo(
        route, /* dynamicParams */ undefined, /* removeSearch */ true);
    // 用户选择保留未保存的草稿后，菜单应继续指向正在编辑的页面。
    if (Router.getInstance().currentRoute !== route) {
      event.preventDefault();
      this.currentRouteChanged(Router.getInstance().currentRoute);
    }
  };

  protected onExtensionsLinkClick_() {
    chrome.metricsPrivate.recordUserAction(
        'SettingsMenu_ExtensionsLinkClicked');
  }

  protected onAutofillClick_() {
    this.metricsBrowserProxy_.recordAutofillSettingsReferrer(
        'Autofill.YourSavedInfoSettingsPage.VisitReferrer',
        AutofillSettingsReferrer.SETTINGS_MENU);
  }

}

declare global {
  interface HTMLElementTagNameMap {
    'settings-menu': SettingsMenuElement;
  }
}

customElements.define(SettingsMenuElement.is, SettingsMenuElement);
