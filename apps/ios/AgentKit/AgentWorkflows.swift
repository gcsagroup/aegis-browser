import Foundation

public enum AgentWorkflowKind: String, CaseIterable, Codable, Identifiable, Sendable {
    case research
    case browserManager
    case safeDownload
    case shopping

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .research: "研究比较"
        case .browserManager: "整理收藏与撤销"
        case .safeDownload: "校验下载"
        case .shopping: "商品比较"
        }
    }

    public var symbol: String {
        switch self {
        case .research: "doc.text.magnifyingglass"
        case .browserManager: "square.grid.2x2"
        case .safeDownload: "checkmark.shield"
        case .shopping: "cart"
        }
    }
}

public struct WorkflowCitation: Identifiable, Equatable, Sendable {
    public let id: UUID
    public let title: String
    public let source: String
    public let summary: String
    public let visitedAt: Date

    public init(id: UUID = UUID(), title: String, source: String, summary: String, visitedAt: Date) {
        self.id = id
        self.title = title
        self.source = source
        self.summary = summary
        self.visitedAt = visitedAt
    }
}

public struct WorkflowResult: Equatable, Sendable {
    public let kind: AgentWorkflowKind
    public let headline: String
    public let summary: String
    public let steps: [String]
    public let evidence: [String]
    public let citations: [WorkflowCitation]
    public let requiresUserHandoff: Bool
    public let handoffReason: String?
    public let undoAvailable: Bool
}

public struct AgentWorkflowEngine: Sendable {
    public init() {}

    public func browserManagerResult(
        beforeCount: Int,
        afterCount: Int,
        changedCount: Int,
        removedDuplicateCount: Int,
        undoAvailable: Bool
    ) -> WorkflowResult {
        let headline = undoAvailable ? AegisLocalization.string("收藏夹整理已应用") : AegisLocalization.string("收藏夹无需变更")
        let summary = undoAvailable
            ? AegisLocalization.string("已将当前 \(beforeCount) 条收藏整理为 \(afterCount) 条；重启 App 后仍可撤销。")
            : AegisLocalization.string("当前共有 \(beforeCount) 条收藏，检查后无需更改。")
        return WorkflowResult(
            kind: .browserManager,
            headline: headline,
            summary: summary,
            steps: [AegisLocalization.string("读取当前收藏"), AegisLocalization.string("清理追踪参数"), AegisLocalization.string("去除重复项并排序"), AegisLocalization.string("应用整理并保存撤销记录")],
            evidence: [
                AegisLocalization.string("整理前 \(beforeCount) 条"),
                AegisLocalization.string("整理后 \(afterCount) 条"),
                AegisLocalization.string("变更 \(changedCount) 条"),
                AegisLocalization.string("精确去重 \(removedDuplicateCount) 条"),
            ],
            citations: [],
            requiresUserHandoff: false,
            handoffReason: nil,
            undoAvailable: undoAvailable
        )
    }

    public func browserManagerUndoResult(
        restoredCount: Int,
        transactionID: UUID,
        restoredDigest: String
    ) -> WorkflowResult {
        WorkflowResult(
            kind: .browserManager,
            headline: AegisLocalization.string("上次收藏整理已撤销"),
            summary: AegisLocalization.string("已通过新的任务授权和动作确认恢复整理前的 \(restoredCount) 条收藏。"),
            steps: [AegisLocalization.string("读取已保存的撤销记录"), AegisLocalization.string("核对整理记录与当前收藏"), AegisLocalization.string("重新取得用户授权"), AegisLocalization.string("恢复整理前的收藏")],
            evidence: [
                AegisLocalization.string("恢复后 \(restoredCount) 条"),
                AegisLocalization.string("事务 \(transactionID.uuidString.lowercased())"),
                "Tree before \(restoredDigest)",
                AegisLocalization.string("跨重启自动写入 0 次"),
            ],
            citations: [],
            requiresUserHandoff: false,
            handoffReason: nil,
            undoAvailable: false
        )
    }
}
