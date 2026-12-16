import SwiftUI

/// 浏览时显示主机名，取得焦点后切换为完整网址并选中，避免快捷键输入残留旧文字。
struct BrowserAddressField: UIViewRepresentable {
    @Environment(\.locale) private var localizationLocale
    @Binding var address: String
    @Binding var focused: Bool
    let displayText: String
    var displayAddress: String? = nil
    let selectionRequest: Int
    let submit: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = AegisLocalization.string("搜索或输入网址")
        field.accessibilityIdentifier = "address-field"
        field.accessibilityLabel = AegisLocalization.string("搜索或输入网址")
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.keyboardType = .webSearch
        field.returnKeyType = .go
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        let _ = localizationLocale
        field.refreshPlaceholder(AegisLocalization.string("搜索或输入网址"))
        let coordinator = context.coordinator
        coordinator.parent = self
        let text = focused ? address : displayText
        if field.text != text, field.markedTextRange == nil { field.text = text }
        let alignment: NSTextAlignment = focused ? .left : .center
        if field.textAlignment != alignment { field.textAlignment = alignment }
        field.accessibilityValue = focused ? address : (displayAddress ?? address)
        if focused {
            let needsSelection = coordinator.lastSelectionRequest != selectionRequest || !field.isFirstResponder
            coordinator.lastSelectionRequest = selectionRequest
            if needsSelection {
                // 等 SwiftUI 完成地址栏布局后再交接焦点，原生输入框保留至少 44 点点击区域。
                Task { @MainActor [weak field, weak coordinator] in
                    guard let field, let coordinator, coordinator.parent.focused, field.window != nil else { return }
                    if !field.isFirstResponder { field.becomeFirstResponder() }
                    guard field.markedTextRange == nil else { return }
                    field.selectAll(nil)
                }
            }
        } else if field.isFirstResponder {
            field.resignFirstResponder()
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextField, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 200, height: max(44, uiView.font?.lineHeight ?? 0))
    }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: BrowserAddressField
        var lastSelectionRequest = -1

        init(_ parent: BrowserAddressField) { self.parent = parent }

        func textFieldDidBeginEditing(_ field: UITextField) {
            // 程序主动聚焦时由 updateUIView 负责选中，避免第二次异步全选清除输入法组合文字。
            guard !parent.focused else { return }
            parent.address = parent.displayAddress ?? parent.address
            if field.markedTextRange == nil { field.text = parent.address }
            field.textAlignment = .left
            parent.focused = true
            Task { @MainActor [weak field] in
                guard let field, field.isFirstResponder, field.markedTextRange == nil else { return }
                field.selectAll(nil)
            }
        }

        func textFieldDidEndEditing(_ field: UITextField) {
            // updateUIView 主动结束编辑时状态已经是 false，避免在视图更新中重复写入。
            if parent.focused { parent.focused = false }
            field.text = parent.displayText
            field.accessibilityValue = parent.displayAddress ?? parent.address
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            let destination = field.text ?? ""
            parent.address = destination
            parent.focused = false
            // Finish editing synchronously before navigation can replace the
            // WebView. A deferred SwiftUI update can otherwise leave the old
            // input session's keyboard covering the newly loaded page.
            field.resignFirstResponder()
            parent.submit(destination)
            return true
        }

        @objc func changed(_ field: UITextField) {
            parent.address = field.text ?? ""
            field.accessibilityValue = parent.address
        }
    }
}

extension UITextField {
    /// 系统会在更新占位文字时重建输入状态。保留原有组合文字和选区，不提前提交用户正在选词的内容。
    func refreshPlaceholder(_ label: String) {
        guard placeholder != label || accessibilityLabel != label else { return }
        let marked = markedTextRange
        let composition = marked.flatMap { text(in: $0) }
        let previous = text
        let start = marked.map { offset(from: beginningOfDocument, to: $0.start) }
        let selection = selectedTextRange
        let cursor = selection.map { offset(from: beginningOfDocument, to: $0.start) }
        let length = selection.map { offset(from: $0.start, to: $0.end) } ?? 0
        placeholder = label
        accessibilityLabel = label
        guard isFirstResponder, markedTextRange == nil, let composition, !composition.isEmpty,
              let previous, let start, start >= 0, start + composition.utf16.count <= previous.utf16.count else { return }
        text = (previous as NSString).replacingCharacters(in: NSRange(location: start, length: composition.utf16.count), with: "")
        guard let position = position(from: beginningOfDocument, offset: start) else { return }
        selectedTextRange = textRange(from: position, to: position)
        let relative = max(0, min((cursor ?? start) - start, composition.utf16.count))
        setMarkedText(composition, selectedRange: NSRange(location: relative, length: min(length, composition.utf16.count - relative)))
    }
}
