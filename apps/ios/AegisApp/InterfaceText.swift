import SwiftUI

/// 沿用用户在浏览器内选择的语言和地区，缺少译文时使用英文。
func interfaceText(_ key: String.LocalizationValue) -> String {
    AegisLocalization.string(LocalizedStringResource(key, table: "Interface"))
}

extension Text {
    /// 这几张业务词表有独立的语言范围。明确按浏览器语言回退，避免直接显示简体中文键。
    init(browserKey key: String, table: String) {
        let resource = LocalizedStringResource(String.LocalizationValue(key), table: table)
        self.init(verbatim: AegisLocalization.string(resource))
    }
}

extension Color {
    // 实色按钮沿用白色前景，深色模式下的浅绿仅用于透明底上的文字与图标。
    static let browserAction = Color(red: 0.03, green: 0.38, blue: 0.29)
    static let browserAccent = Color(uiColor: UIColor { traits in
        if traits.userInterfaceStyle == .dark {
            return traits.accessibilityContrast == .high
                ? UIColor(red: 0.67, green: 1, blue: 0.86, alpha: 1)
                : UIColor(red: 0.36, green: 0.86, blue: 0.71, alpha: 1)
        }
        return UIColor(red: 0.03, green: traits.accessibilityContrast == .high ? 0.30 : 0.41, blue: 0.32, alpha: 1)
    })
}

extension View {
    /// 原生提示留空后，输入框仍需保留名称。示例地址等提示另传字段名称。
    func visibleHint(_ hint: String, whenEmpty empty: Bool, label: Text? = nil) -> some View {
        accessibilityLabel(label ?? Text(verbatim: hint))
            .overlay(alignment: .leading) {
                if empty {
                    Text(verbatim: hint).foregroundStyle(.primary.opacity(0.72))
                        .lineLimit(1).allowsHitTesting(false).accessibilityHidden(true)
                }
            }
    }
}
