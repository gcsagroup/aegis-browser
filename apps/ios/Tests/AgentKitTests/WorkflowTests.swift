import XCTest
@testable import AgentKit

final class WorkflowTests: XCTestCase {
    func testBookmarkResultsReflectVerifiedChangesOnly() {
        let engine = AgentWorkflowEngine()
        let unchanged = engine.browserManagerResult(
            beforeCount: 4, afterCount: 4, changedCount: 0, removedDuplicateCount: 0, undoAvailable: false)
        let changed = engine.browserManagerResult(
            beforeCount: 4, afterCount: 3, changedCount: 2, removedDuplicateCount: 1, undoAvailable: true)
        XCTAssertFalse(unchanged.undoAvailable)
        XCTAssertTrue(changed.undoAvailable)
        XCTAssertNotEqual(unchanged.headline, changed.headline)
        XCTAssertNotEqual(unchanged.evidence, changed.evidence)
        XCTAssertEqual(changed.kind, .browserManager)
        XCTAssertTrue(changed.citations.isEmpty)
    }

    func testPersistenceSchemasRoundTripWithoutRawPageFields() throws {
        let taskID = UUID()
        let checkpoint = Checkpoint(
            checkpointID: UUID(),
            taskID: taskID,
            timestamp: Date(timeIntervalSince1970: 1_700_000_000),
            state: .recovering,
            redactedGoalSummary: "整理收藏夹",
            lastActionID: UUID(),
            reconciliationReference: "bookmark-tree-hash:abc",
            undoRecordID: UUID()
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(checkpoint)
        let json = try XCTUnwrap(String(data: data, encoding: .utf8))
        XCTAssertFalse(json.contains("documentNonce"))
        XCTAssertFalse(json.contains("formValue"))
        XCTAssertFalse(json.contains("rawPrompt"))
        XCTAssertEqual(try JSONDecoder().decode(Checkpoint.self, from: data), checkpoint)
    }
}
