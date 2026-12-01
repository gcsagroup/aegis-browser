import MBProgressHUD
import SwiftUI
import UIKit

struct GeoSiteRuleUpdateHUD: UIViewRepresentable {
    enum Status: Equatable {
        case checking
        case downloading(fraction: Double, size: String)
        case verifying

        var title: LocalizedStringResource {
            switch self {
            case .checking: "正在检查更新…"
            case .downloading: "正在下载规则…"
            case .verifying: "正在校验规则…"
            }
        }
    }

    let status: Status?
    let cancel: () -> Void
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> UIView {
        let container = UIView()
        container.isUserInteractionEnabled = false
        return container
    }

    private func makeHUD(in container: UIView, coordinator: Coordinator) -> MBProgressHUD {
        let hud = MBProgressHUD(view: container)
        hud.accessibilityViewIsModal = true
        hud.backgroundView.style = .solidColor
        hud.backgroundView.color = UIColor.black.withAlphaComponent(0.18)
        hud.bezelView.blurEffectStyle = .systemMaterial
        hud.contentColor = .label
        hud.label.font = .preferredFont(forTextStyle: .headline)
        hud.label.adjustsFontForContentSizeCategory = true
        hud.label.numberOfLines = 0
        hud.label.accessibilityIdentifier = "geosite-hud-status"
        hud.detailsLabel.font = .preferredFont(forTextStyle: .subheadline)
        hud.detailsLabel.adjustsFontForContentSizeCategory = true
        hud.detailsLabel.accessibilityIdentifier = "geosite-hud-size"
        hud.button.titleLabel?.font = .preferredFont(forTextStyle: .body)
        hud.button.titleLabel?.adjustsFontForContentSizeCategory = true
        hud.button.accessibilityIdentifier = "geosite-cancel-update"
        hud.button.addTarget(coordinator, action: #selector(Coordinator.cancelDownload), for: .touchUpInside)
        NSLayoutConstraint.activate([
            hud.button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            hud.button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        container.addSubview(hud)
        return hud
    }

    func updateUIView(_ container: UIView, context: Context) {
        let coordinator = context.coordinator
        guard let status else {
            Self.dismiss(in: container, coordinator: coordinator)
            return
        }
        coordinator.cancel = cancel
        let needsPresentation = coordinator.hud == nil
        let hud = coordinator.hud ?? makeHUD(in: container, coordinator: coordinator)
        coordinator.hud = hud
        container.isUserInteractionEnabled = true
        let title = AegisLocalization.string(status.title)
        if hud.label.text != title { hud.label.text = title }
        let cancelTitle = AegisLocalization.string("取消")
        if hud.button.title(for: .normal) != cancelTitle { hud.button.setTitle(cancelTitle, for: .normal) }
        switch status {
        case .checking, .verifying:
            hud.mode = .indeterminate
            hud.detailsLabel.text = nil
            hud.label.accessibilityValue = nil
        case .downloading(let fraction, let size):
            hud.mode = .annularDeterminate
            hud.progress = Float(fraction)
            hud.detailsLabel.text = size
            hud.label.accessibilityValue = fraction.formatted(.percent.precision(.fractionLength(0)).locale(locale))
        }
        if needsPresentation { hud.show(animated: !reduceMotion) }
    }

    private static func dismiss(in container: UIView, coordinator: Coordinator) {
        container.isUserInteractionEnabled = false
        coordinator.cancel = {}
        coordinator.hud?.hide(animated: false)
        coordinator.hud?.removeFromSuperview()
        coordinator.hud = nil
    }

    static func dismantleUIView(_ container: UIView, coordinator: Coordinator) {
        dismiss(in: container, coordinator: coordinator)
    }

    @MainActor
    final class Coordinator: NSObject {
        var hud: MBProgressHUD?
        var cancel: () -> Void = {}

        @objc func cancelDownload() { cancel() }
    }
}
