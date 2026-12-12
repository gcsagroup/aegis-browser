import SwiftUI

// 原生菜单仍负责选择；当前值独占一行，长名称和辅助字号不被截断。
struct SettingsPicker<Value: Hashable, Options: View>: View {
    let title: LocalizedStringKey
    @Binding var selection: Value
    let selectedValue: String
    let options: Options

    init(_ title: LocalizedStringKey, selection: Binding<Value>, value: String,
         @ViewBuilder content: () -> Options) {
        self.title = title
        _selection = selection
        selectedValue = value
        options = content()
    }

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        Menu {
            Picker(title, selection: $selection) { options }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(title).foregroundStyle(.primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
                }
                Text(LocalizedStringKey(selectedValue)).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// 输入后仍显示字段名称，所有输入框共用左边界。
struct SettingsField<Content: View>: View {
    let title: LocalizedStringKey
    @ViewBuilder let content: () -> Content

    init(_ title: LocalizedStringKey, @ViewBuilder content: @escaping () -> Content) {
        self.title = title
        self.content = content
    }

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            content().frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// 同一组设置使用等宽列。宽度不足或辅助字号较大时，按阅读顺序改为纵排。
struct SettingsColumns<Content: View>: View {
    @ScaledMetric private var minimumWidth: CGFloat
    @Environment(\.dynamicTypeSize) private var typeSize
    let content: Content

    init(minimumWidth: CGFloat = 135, @ViewBuilder content: () -> Content) {
        _minimumWidth = ScaledMetric(wrappedValue: minimumWidth, relativeTo: .body)
        self.content = content()
    }

    var body: some View {
        SettingsColumnLayout(minimumWidth: typeSize.isAccessibilitySize ? .infinity : minimumWidth) {
            content
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
    }
}

private struct SettingsColumnLayout: Layout {
    let minimumWidth: CGFloat
    private let spacing: CGFloat = 12

    private func frames(width: CGFloat, subviews: Subviews) -> [CGRect] {
        let visible = subviews.indices.filter { subviews[$0].sizeThatFits(.unspecified) != .zero }
        guard !visible.isEmpty else { return Array(repeating: .zero, count: subviews.count) }
        let shared = (width - CGFloat(visible.count - 1) * spacing) / CGFloat(visible.count)
        let horizontal = shared >= minimumWidth
        let columnWidth = horizontal ? shared : width
        let offer = ProposedViewSize(width: columnWidth, height: nil)
        var offset: CGFloat = 0
        var result = Array(repeating: CGRect.zero, count: subviews.count)
        for index in visible {
            let height = max(44, subviews[index].sizeThatFits(offer).height)
            result[index] = CGRect(x: horizontal ? offset : 0, y: horizontal ? 0 : offset,
                                   width: columnWidth, height: height)
            offset += horizontal ? columnWidth + spacing : height + 4
        }
        if horizontal, let tallest = result.map(\.height).max() {
            for index in visible { result[index].origin.y = (tallest - result[index].height) / 2 }
        }
        return result
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let ideal = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? ideal
        return CGSize(width: width, height: frames(width: width, subviews: subviews).map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (index, frame) in frames(width: bounds.width, subviews: subviews).enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.midY),
                                  anchor: .leading, proposal: ProposedViewSize(frame.size))
        }
    }
}

struct SettingsTileLabel: View {
    let title: LocalizedStringKey
    let detail: String?
    let symbol: String?

    init(_ title: LocalizedStringKey, detail: String? = nil, symbol: String? = nil) {
        self.title = title
        self.detail = detail
        self.symbol = symbol
    }

    var body: some View {
        HStack(spacing: 5) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                if let detail { Text(verbatim: detail).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 0)
            if let symbol {
                Image(systemName: symbol).font(.caption.weight(.semibold)).foregroundStyle(.secondary).accessibilityHidden(true)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
}


struct SettingsRowActionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(configuration.role == .destructive ? Color.red : Color.accentColor)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
