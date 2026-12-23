import SwiftUI

/// 一级目录与搜索共用同一组目的地，别名只决定匹配，不产生第二份配置。
enum SettingsDestination: CaseIterable, Identifiable, Hashable {
    case account, browsing, privacy, network, model, scripts, downloads, reading, about
    case addTorrent, torrentPreferences, fingerprint, siteList, siteData, markdown, ocr
    case language, usage, diagnostics, readingAppearance, filters, location, security
    case appearance, notices, region, acceleration

    static let categories: [Self] = [.account, .browsing, .privacy, .network, .model, .scripts, .downloads, .reading, .about]

    var id: String {
        switch self {
        case .account: "link-bookmark-settings"
        case .browsing: "general-browser-settings"
        case .privacy: "aegis-privacy-settings"
        case .network: "network-settings"
        case .model: "model-service-settings"
        case .scripts: "enhancement-settings"
        case .downloads: "aegis-downloads-settings"
        case .reading: "aegis-reading-settings"
        case .about: "about-settings"
        case .addTorrent: "settings-add-torrent"
        case .torrentPreferences: "settings-torrent-preferences"
        case .fingerprint: "aegis-experiments-settings"
        case .siteList: "website-settings"
        case .siteData: "website-data-settings"
        case .markdown: "markdown-website-settings"
        case .ocr: "image-ocr-settings"
        case .language: "language-settings-link"
        case .usage: "access-usage-link"
        case .diagnostics: "access-diagnostics-settings"
        case .readingAppearance: "reading-preferences-settings"
        case .filters: "content-filter-settings"
        case .location: "site-location-privacy-link"
        case .security: "protection-options"
        case .appearance: "appearance-settings"
        case .notices: "third-party-notices-link"
        case .region: "access-region-link"
        case .acceleration: "domestic-acceleration-link"
        }
    }

    var category: Self {
        switch self {
        case .language, .appearance: .browsing
        case .fingerprint, .siteList, .siteData, .filters, .location, .security: .privacy
        case .diagnostics, .usage, .region, .acceleration: .network
        case .addTorrent, .torrentPreferences: .downloads
        case .markdown, .ocr, .readingAppearance: .reading
        case .notices: .about
        default: self
        }
    }

    var title: String {
        switch self {
        case .account: interfaceText("账号与同步")
        case .browsing: interfaceText("浏览与外观")
        case .privacy: interfaceText("隐私与网站权限")
        case .network: interfaceText("网络与代理")
        case .model: AegisLocalization.string("AI 与模型")
        case .scripts: interfaceText("脚本与网站增强")
        case .downloads: interfaceText("下载与存储")
        case .reading: interfaceText("阅读与文件")
        case .about: interfaceText("关于与支持")
        case .addTorrent: interfaceText("添加磁力链接")
        case .torrentPreferences: interfaceText("BT 下载偏好")
        case .fingerprint: AegisLocalization.string("指纹防护")
        case .siteList: AegisLocalization.string("网站设置与权限")
        case .siteData: AegisLocalization.string("网站数据管理")
        case .markdown: AegisLocalization.string("Markdown 自动预览网站")
        case .ocr: AegisLocalization.string("图片文字识别")
        case .language: AegisLocalization.string("语言")
        case .usage: AegisLocalization.string("流量管理")
        case .diagnostics: AegisLocalization.string("日志诊断")
        case .readingAppearance: AegisLocalization.string("阅读外观与图片权限")
        case .filters: AegisLocalization.string("广告与跟踪过滤")
        case .location: AegisLocalization.string("隐藏地理位置")
        case .security: AegisLocalization.string("保护选项")
        case .appearance: AegisLocalization.string("主题")
        case .notices: AegisLocalization.string("开源许可与鸣谢")
        case .region: AegisLocalization.string("网络环境")
        case .acceleration: AegisLocalization.string("网站加速")
        }
    }

    var icon: String {
        switch category {
        case .account: "person.crop.circle"
        case .browsing: "safari"
        case .privacy: "hand.raised"
        case .network: "network"
        case .model: "sparkles"
        case .scripts: "curlybraces"
        case .downloads: "arrow.down.circle"
        case .reading: "book"
        case .about: "info.circle"
        default: "gearshape"
        }
    }

    private var aliases: String {
        switch self {
        case .account: "aegis link 资料同步 資料同步 帳號 登錄 sync account"
        case .browsing: "搜索 主页 首頁 主頁 瀏覽 搜尋 網頁 默认浏览器 search homepage browser safari"
        case .privacy: "隐私与防护 隱私與網站權限 privacy 頁面"
        case .network: "網路 網絡 代理 proxy access 节点 節點"
        case .region: "网络环境 網路環境 地区 地區 network region"
        case .acceleration: "网络加速 网站加速 網站加速 acceleration"
        case .model: "模型服务 模型服務 接口 密钥 金鑰 api key 密鑰 ai assistant 助手 gemini anthropic openai"
        case .scripts: "脚本 腳本 網站增強 userjs user.js javascript userscript ai 编写 編寫"
        case .downloads: "下载增强 下載 存儲 存放 蜂窝 网络限制 容量 download storage"
        case .reading: "阅读 閱讀 閱讀與檔案 资料库 資料庫 pdf office csv 批注 翻译 翻譯"
        case .about: "关于 版本 支持 设置帮助 反馈 關於 支援 help version support"
        case .addTorrent: "bt 磁力 magnet torrent 种子 種子"
        case .torrentPreferences: "bt 磁力 magnet torrent 种子 種子 dht pex 上传限速 上傳限速"
        case .fingerprint: "指纹 嚴格指紋 严格指纹限制 实验功能 實驗功能 fingerprint"
        case .siteList: "站点设置 網站設定 網站權限 相机 麦克风 camera microphone permissions user agent"
        case .siteData: "网站数据 網站資料 cookie 缓存 storage"
        case .markdown: "markdown md 自动预览 自動預覽"
        case .ocr: "ocr 图片识字 图片识别 圖片識字 圖片文字識別 圖片辨識"
        case .language: "语言 語言 language"
        case .usage: "流量管理 额度 額度 配额 quota"
        case .diagnostics: "日志诊断 記錄 日誌 診斷 diagnostics log"
        case .readingAppearance: "阅读外观 閱讀外觀 字号 字級 图片权限"
        case .filters: "广告 拦截 廣告 過濾 filter block"
        case .security: "隐私 防钓鱼 網頁安全 安全 防护 过滤规则 安全加固 webkit"
        case .location: "位置 隱藏地理位置 geolocation"
        case .appearance: "主题 主題 深色 浅色 淺色 暗黑 dark light theme"
        case .notices: "开源 開源 license"
        }
    }

    static func matches(_ input: String) -> [Self] {
        func normalized(_ text: String) -> String {
            text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: .current)
                .filter { !$0.isWhitespace }
        }
        let value = normalized(input)
        if value.isEmpty { return categories }
        return allCases.filter { normalized($0.title).contains(value) || normalized($0.aliases).contains(value) }
    }
}

struct SettingsDraftKey: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

struct AppearanceSettings: View {
    @EnvironmentObject private var settings: BrowserSettings
    var body: some View {
        SettingsPicker("主题", selection: $settings.appearance,
                       value: settings.appearance == "dark" ? "深色" : settings.appearance == "light" ? "浅色" : "跟随系统") {
            Text("跟随系统").tag("system")
            Text("浅色").tag("light")
            Text("深色").tag("dark")
        }
    }
}

extension View {
    func guardSettingsDraft(_ dirty: Bool, editing: FocusState<Bool>.Binding? = nil) -> some View {
        modifier(SettingsDraftGuard(dirty: dirty, editing: editing))
    }
}

private struct SettingsDraftGuard: ViewModifier {
    let dirty: Bool
    let editing: FocusState<Bool>.Binding?
    @Environment(\.dismiss) private var dismiss
    @State private var leaving = false

    func body(content: Content) -> some View {
        content
            .navigationBarBackButtonHidden(dirty)
            .interactiveDismissDisabled(dirty)
            .preference(key: SettingsDraftKey.self, value: dirty)
            .toolbar {
                if dirty {
                    ToolbarItem(placement: .cancellationAction) {
                        if let editing {
                            Button(interfaceText("返回")) { editing.wrappedValue = false; leaving = true }
                                .accessibilityIdentifier("model-back")
                        } else {
                            Button("取消") { leaving = true }
                        }
                    }
                }
            }
            .alert(interfaceText("放弃未保存的修改？"), isPresented: $leaving) {
                if editing != nil {
                    Button(interfaceText("放弃更改"), role: .destructive) { dismiss() }
                    Button(interfaceText("继续编辑"), role: .cancel) {}
                } else {
                    Button(interfaceText("放弃修改"), role: .destructive) { dismiss() }
                    Button("取消", role: .cancel) {}
                }
            }
    }
}

/// 在系统允许的空间内给 iPad 足够的编辑宽度，窄分屏仍由容器实际尺寸决定是否并列。
struct DirectoryPresentationSize: PresentationSizing {
    static func showsSidebar(width: CGFloat, idiom: UIUserInterfaceIdiom, textSize: DynamicTypeSize) -> Bool {
        idiom == .pad && width >= 700 && !textSize.isAccessibilitySize
    }

    func proposedSize(for root: PresentationSizingRoot, context: PresentationSizingContext) -> ProposedViewSize {
        ProposedViewSize(width: 920, height: 840)
    }
}
