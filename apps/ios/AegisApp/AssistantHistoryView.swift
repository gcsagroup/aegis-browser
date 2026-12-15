import AgentKit
import BrowserKit
import SwiftUI

struct AssistantHistoryView: View {
    @EnvironmentObject private var tasks: AssistantTaskStore
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: PageAssistantModel
    let privateMode: Bool
    let resume: (AssistantTaskRecord) -> Void
    private enum Filter { case all, pending, running, interrupted, finished }
    private var showsPending: Bool {
        model.awaitingConfirmation && (filter == .all || filter == .pending)
    }
    @State private var filter = Filter.all
    private var visible: [AssistantTaskRecord] {
        tasks.records.filter { $0.visible(inPrivateMode: privateMode) }
    }
    private var records: [AssistantTaskRecord] {
        visible.filter {
            switch filter {
            case .all: true
            case .pending: false
            case .running: $0.state == .running
            case .interrupted: $0.state == .interrupted
            case .finished: $0.state == .failed || $0.state == .completed
            }
        }
    }
    @State private var error: AegisLocalizedMessage?
    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        NavigationStack {
            List {
                if privateMode {
                    Label(interfaceText("私密浏览只显示主动保存的私密回答。"), systemImage: "lock")
                }
                Text("记录会保留目标和来源。继续任务时需重新读取网页、确认发送。只有主动保存的研究结果才会保留。")
                    .font(.footnote).foregroundStyle(.secondary)
                if let error { Text(error.text).foregroundStyle(.red) }
                if !visible.isEmpty || model.awaitingConfirmation || filter != .all {
                    Picker("任务记录", selection: $filter) {
                        Text("全部").tag(Filter.all)
                        Text("等待确认").tag(Filter.pending)
                        Text("进行中").tag(Filter.running)
                        Text("已暂停").tag(Filter.interrupted)
                        Text(interfaceText("已结束")).tag(Filter.finished)
                    }.pickerStyle(.menu).accessibilityIdentifier("assistant-history-filter")
                }
                if showsPending {
                    Section("等待确认发送") {
                        Text(model.resolvedGoal).lineLimit(3)
                        ForEach(model.snapshots) { source in
                            Label(source.url.host ?? source.title, systemImage: "doc.text")
                        }
                        Label(interfaceText("这些资料只在本次助手中保留，尚未发送。"), systemImage: "lock")
                            .font(.footnote).foregroundStyle(.secondary)
                        Button("继续此任务") { dismiss() }.accessibilityIdentifier("assistant-pending-return")
                        Button(interfaceText("移除资料"), role: .destructive) {
                            model.removePendingSources()
                            filter = .all
                        }.accessibilityIdentifier("assistant-pending-revoke")
                    }
                }
                if records.isEmpty && !showsPending {
                    ContentUnavailableView("暂无任务记录", systemImage: "clock")
                }
                ForEach(records) { record in
                    DisclosureGroup {
                        ForEach(Array(record.sources.enumerated()), id: \.offset) { _, url in
                            Text(verbatim: url.absoluteString).font(.caption)
                        }
                        if record.state != .running {
                            Button("继续此任务") { resume(record) }
                                .disabled(model.busy).accessibilityIdentifier("resume-assistant-task")
                        } else if record.id == model.taskID {
                            Button("取消任务", role: .cancel) { model.cancel() }
                        }
                        if let report = record.savedReport {
                            Text(report).textSelection(.enabled).accessibilityIdentifier("saved-assistant-report")
                            ShareLink(item: report) { Label("分享研究结果", systemImage: "square.and.arrow.up") }
                        }
                        Button("删除记录", role: .destructive) {
                            do { try tasks.remove(record.id) } catch { self.error = .error(error) }
                        }.disabled(record.state == .running)
                    } label: {
                        VStack(alignment: .leading) {
                            Text(record.goal).lineLimit(3)
                            Text(stateTitle(record.state)).font(.subheadline)
                            Text(record.updatedAt, style: .date).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .localizedNavigationTitle("任务记录")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
    private func stateTitle(_ state: AssistantTaskRecord.State) -> String {
        switch state {
        case .running: AegisLocalization.string("正在分析")
        case .completed: AegisLocalization.string("已完成")
        case .interrupted: AegisLocalization.string("已暂停，可重新运行")
        case .failed: AegisLocalization.string("分析失败")
        }
    }
}
