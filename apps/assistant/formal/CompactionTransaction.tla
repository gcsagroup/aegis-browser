------------------------ MODULE CompactionTransaction ------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Mode, Scenario, Fault
VARIABLE s
vars == <<s>>

\* One official transaction, one optional supplied-seed restore, and a new
\* admission probe. Message bodies and auxiliary summary meaning are opaque.
\* H/R are historical text/source; C is current work; N/F are outside appends.
Nodes == {"H", "R", "C", "N", "Q", "U", "F", "K"}
Sources == {"R", "F"}
LivePhases == {"observing", "awaiting", "ready", "flush"}
Stable == s.spanVersion = s.capturedSpan /\
          (Mode = "manual" \/ s.surfaceVersion = s.capturedSurface)
LiveOrphan == s.startWritten /\ s.endKind = "none" /\ s.epoch = 1
ColdOrphan == s.startWritten /\ s.endKind = "none" /\ s.epoch = 2
KnownSources == (s.surface \cap Sources) \cup
                (IF "K" \in s.surface THEN s.parents \cap Sources ELSE {})

Init ==
  s = [phase |-> "select", epoch |-> 1,
       surface |-> IF Mode = "auto" THEN {"H", "R", "C"} ELSE {"H", "R"},
       inputs |-> IF Mode = "auto" THEN {"C"} ELSE {}, requiredSources |-> {"R"},
       selected |-> {}, spanVersion |-> 0, surfaceVersion |-> 0,
       capturedSpan |-> 0, capturedSurface |-> 0,
       appended |-> FALSE, rewritten |-> FALSE,
       abortIssued |-> FALSE, abortObserved |-> FALSE, stopped |-> FALSE,
       startWritten |-> FALSE, summaryWritten |-> FALSE, checkpoint |-> FALSE,
       parents |-> {}, committedFresh |-> FALSE,
       endKind |-> "none", endAttempts |-> 0, pendingSuccess |-> FALSE,
       flushed |-> FALSE, result |-> "pending",
       probe |-> "none", liveProbe |-> "none", coldProbe |-> "none",
       suppliedSeed |-> FALSE, restoreSurface |-> {}, restoreSummary |-> FALSE,
       restoreCheckpoint |-> FALSE, restoreEndAttempts |-> 0,
       oldWorkerResumed |-> FALSE,
       owner |-> 1, prepOwner |-> 1, prepAbort |-> FALSE,
       prepRetried |-> FALSE, prepDisturbed |-> FALSE,
       tagged |-> {}, historyRequired |-> {}, freshID |-> "none",
       pendingInputs |-> IF Mode = "auto" THEN {"C"} ELSE {},
       nextPrepared |-> FALSE]

\* Selection, validation, start append, and the initial measurement are
\* synchronous. Bad-active represents a balanced earlier step of this turn,
\* not a fabricated permission to select an unfinished tool pair.
Begin ==
  /\ s.phase = "select"
  /\ \E active \in (IF Mode = "auto" /\ Scenario \in {"all", "active"}
                     THEN IF Scenario = "active" THEN {TRUE} ELSE BOOLEAN
                     ELSE {FALSE}) :
       s' = [s EXCEPT !.phase = "observing", !.startWritten = TRUE,
             !.selected = IF active THEN {"H", "R", "C"} ELSE {"H", "R"},
             !.capturedSpan = s.spanVersion, !.capturedSurface = s.surfaceVersion]

\* Exactly one end append is attempted after start, including on failure.
\* Failed end append leaves a live orphan; there is no compensating rollback.
CloseFailure(observed) ==
  \E closeOK \in (IF Scenario = "orphan" THEN {FALSE}
                  ELSE IF Scenario = "all" THEN BOOLEAN ELSE {TRUE}) :
    LET waiting == Mode = "manual" /\ closeOK
    IN s' = [s EXCEPT !.phase = IF waiting THEN "flush" ELSE "settled",
             !.endAttempts = @ + (IF Fault = "double-end" THEN 2 ELSE 1),
             !.endKind = IF closeOK THEN "error" ELSE "none",
             !.pendingSuccess = FALSE,
             !.result = IF waiting THEN "pending" ELSE "failure",
             !.abortObserved = @ \/ observed \/
               (Mode = "manual" /\ ~waiting /\ s.abortIssued)]

\* HistoricalCompaction observes the session asynchronously, then checks the
\* signal and active message IDs before asking the auxiliary summarizer.
ObserveProductGuard ==
  /\ s.phase = "observing"
  /\ IF s.abortIssued
       THEN CloseFailure(TRUE)
       ELSE IF "C" \in s.selected /\ ~s.stopped /\ Fault # "skip-active"
         THEN CloseFailure(FALSE)
         ELSE s' = [s EXCEPT !.phase = "awaiting"]

AppendOutside ==
  /\ s.phase \in {"observing", "awaiting", "ready"} /\ ~s.appended
  /\ Scenario \in {"all", "manual-append"}
  /\ s' = [s EXCEPT !.appended = TRUE,
            !.surface = @ \cup {"N", "F"}, !.inputs = @ \cup {"N"},
            !.requiredSources = @ \cup {"F"}, !.pendingInputs = @ \cup {"N"},
            !.surfaceVersion = @ + 1]

\* Same selected IDs/range, changed measured node content. Session replacement
\* can still address these IDs: skipping stability is a genuine single gate.
RewriteSpan ==
  /\ s.phase \in {"observing", "awaiting", "ready"} /\ ~s.rewritten
  /\ Scenario \in {"all", "span"}
  /\ s' = [s EXCEPT !.rewritten = TRUE, !.spanVersion = @ + 1,
            !.surfaceVersion = @ + 1]

IssueAbort ==
  /\ s.phase \in LivePhases /\ ~s.abortIssued
  /\ Scenario = "all" \/ (Scenario = "cancel-after-commit" /\ s.phase = "flush")
  /\ s' = [s EXCEPT !.abortIssued = TRUE]

Stop ==
  /\ Mode = "auto" /\ s.phase \in {"observing", "awaiting", "ready"}
  /\ ~s.stopped /\ Scenario \in {"all", "stop"}
  /\ (Scenario # "stop" \/ s.phase = "awaiting")
  /\ s' = [s EXCEPT !.stopped = TRUE, !.abortIssued = TRUE]

ReplyReady ==
  /\ (Scenario # "manual-append" \/ s.appended)
  /\ (Scenario # "span" \/ s.rewritten)
  /\ (Scenario # "stop" \/ s.stopped)

\* The product post-super check observes aborts here. A later environment
\* abort between this return and the outer automatic continuation is allowed.
SummaryReply ==
  /\ s.phase = "awaiting" /\ Scenario \notin {"orphan", "cold-await"}
  /\ ReplyReady
  /\ IF s.abortIssued THEN CloseFailure(TRUE)
     ELSE s' = [s EXCEPT !.phase = "ready"]

SummaryFailure ==
  /\ s.phase = "awaiting" /\ Scenario \in {"all", "orphan"}
  /\ CloseFailure(s.abortIssued)

\* No await separates final validation, summary append, checkpoint replacement,
\* and the end attempt. Prefixes none/summary-only/full represent real append
\* failures; a replacement can exist even when end or later flush fails.
Commit ==
  /\ s.phase = "ready"
  /\ IF Mode = "manual" /\ s.abortIssued THEN CloseFailure(TRUE)
     ELSE IF ~Stable /\ Fault # "skip-span" THEN CloseFailure(FALSE)
     ELSE \E prefix \in (IF Fault = "false-success" THEN {"none"}
                          ELSE IF Scenario = "all" THEN {"none", "summary-only", "full"}
                          ELSE {"full"}),
              closeOK \in (IF Scenario = "all" THEN BOOLEAN ELSE {TRUE}) :
       LET full == prefix = "full"
           bodyOK == full /\ closeOK
           waiting == Mode = "manual" /\ closeOK
           success == bodyOK \/ Fault = "false-success"
           replacement == IF Fault = "replace-whole-surface" THEN {"K"}
                          ELSE (s.surface \ s.selected) \cup {"K"}
       IN s' = [s EXCEPT
          !.phase = IF waiting THEN "flush" ELSE "settled",
          !.summaryWritten = prefix # "none", !.checkpoint = full,
          !.surface = IF full THEN replacement ELSE @,
          !.parents = IF full THEN
            (IF Fault = "drop-source-parent" THEN {"start", "summary"} \cup (s.selected \ Sources)
             ELSE {"start", "summary"} \cup s.selected) ELSE {},
          !.committedFresh = full /\ Stable,
          !.endAttempts = @ + (IF Fault = "double-end" THEN 2 ELSE 1),
          !.endKind = IF closeOK THEN IF full THEN "ok" ELSE "error" ELSE "none",
          !.pendingSuccess = success,
          !.result = IF waiting THEN "pending" ELSE IF success THEN "success" ELSE "failure"]

FinishFlush ==
  /\ s.phase = "flush"
  /\ (Scenario # "cancel-after-commit" \/ s.abortIssued)
  /\ \E flushOK \in (IF Scenario = "all" THEN BOOLEAN ELSE {TRUE}) :
       LET observed == s.abortIssued /\ Fault # "skip-manual-final-abort"
       IN s' = [s EXCEPT !.phase = "settled", !.flushed = flushOK,
             !.abortObserved = @ \/ observed,
             !.result = IF s.pendingSuccess /\ flushOK /\ ~observed
                       THEN "success" ELSE "failure"]

\* This is a NEW explicit request, not continuation of an abandoned promise.
\* The probe does not write a second transaction and cannot change history.
ProbeAdmission ==
  /\ s.phase \in {"settled", "restored"} /\ s.probe = "none"
  /\ LET blocked == (LiveOrphan /\ Fault # "ignore-live-lock") \/
                    (ColdOrphan /\ Fault = "stale-lock-after-seed")
         answer == IF blocked THEN "busy" ELSE "allowed"
     IN s' = [s EXCEPT !.probe = answer,
             !.liveProbe = IF s.epoch = 1 THEN answer ELSE @,
             !.coldProbe = IF s.epoch = 2 THEN answer ELSE @]

\* The environment SUPPLIES this exact durable seed prefix. This is not an
\* assertion that unflushed appends survive arbitrary power loss. Constructor
\* session/end-seed changes lifecycle; it neither appends old end nor rolls
\* back the prefix. No old auxiliary promise is reconstructed.
RestoreSuppliedSeed ==
  /\ s.epoch = 1 /\ s.startWritten /\ s.endKind = "none"
  /\ (Scenario = "cold-await" /\ s.phase = "awaiting") \/
     (Scenario \in {"all", "orphan"} /\ s.phase = "settled" /\ s.probe = "busy")
  /\ s' = [s EXCEPT !.phase = "restored", !.epoch = 2, !.suppliedSeed = TRUE,
            !.probe = "none", !.restoreSurface = s.surface,
            !.restoreSummary = s.summaryWritten, !.restoreCheckpoint = s.checkpoint,
            !.restoreEndAttempts = s.endAttempts]

ResurrectOldWorker ==
  /\ Fault = "resume-old-worker" /\ s.phase = "restored" /\ ~s.oldWorkerResumed
  /\ s' = [s EXCEPT !.oldWorkerResumed = TRUE,
            !.summaryWritten = TRUE, !.checkpoint = TRUE,
            !.surface = (@ \ {"H", "R"}) \cup {"K"}]

\* stopped-history runs only on a fresh natural input after the old turn has
\* ended. Every stopped natural occurrence keeps its ID/content as history;
\* a distinct N/Q/U remains the current actual input.
BeginFreshStep ==
  /\ Mode = "auto" /\ Scenario \in {"all", "stop"}
  /\ s.phase = "settled" /\ s.stopped /\ "C" \in s.surface
  /\ LET fresh == IF "N" \in s.inputs THEN "Q" ELSE "N"
     IN s' = [s EXCEPT !.phase = "history-read", !.prepOwner = s.owner,
            !.prepAbort = FALSE, !.surface = @ \cup {fresh}, !.freshID = fresh,
            !.historyRequired = s.pendingInputs,
            !.inputs = @ \cup {fresh}, !.pendingInputs = @ \cup {fresh}]

DisturbHistoryRead ==
  /\ Scenario = "all" /\ s.phase = "history-read" /\ ~s.prepDisturbed
  /\ \E kind \in {"abort", "new-owner"} :
       s' = [s EXCEPT !.prepDisturbed = TRUE,
             !.prepAbort = kind = "abort", !.owner = IF kind = "new-owner" THEN 2 ELSE @,
             !.historyRequired = IF kind = "abort" THEN @ \cup {s.freshID} ELSE @]

FinishFreshStep ==
  /\ s.phase = "history-read"
  /\ IF s.prepAbort \/ s.owner # s.prepOwner
     THEN s' = [s EXCEPT !.phase = "history-deferred"]
     ELSE s' = [s EXCEPT !.phase = "finished", !.nextPrepared = TRUE,
             !.tagged = IF Fault = "skip-stopped-tag" THEN {} ELSE s.historyRequired,
             !.pendingInputs = IF Fault = "skip-stopped-tag" THEN @ ELSE @ \ s.historyRequired]

\* A subsequent real fresh input can retry preparation skipped by cancellation;
\* the old cancelled read itself never replaces history after its await.
RetryFreshStep ==
  /\ s.phase = "history-deferred" /\ ~s.prepRetried
  /\ s' = [s EXCEPT !.phase = "history-read", !.prepRetried = TRUE,
            !.prepOwner = s.owner, !.prepAbort = FALSE, !.freshID = "U",
            !.surface = @ \cup {"U"}, !.inputs = @ \cup {"U"},
            !.pendingInputs = @ \cup {"U"}]

Next == Begin \/ ObserveProductGuard \/ AppendOutside \/ RewriteSpan \/ IssueAbort
        \/ Stop \/ SummaryReply \/ SummaryFailure \/ Commit \/ FinishFlush
        \/ ProbeAdmission \/ RestoreSuppliedSeed \/ ResurrectOldWorker
        \/ BeginFreshStep \/ DisturbHistoryRead \/ FinishFreshStep \/ RetryFreshStep
Spec == Init /\ [][Next]_vars
\* Controlled auxiliary replies and local actions eventually settle. This does
\* not assert a real remote model/network will always answer or summarize well.
FairSpec == Spec /\ WF_vars(Next)

TypeOK ==
  /\ Mode \in {"auto", "manual"}
  /\ Scenario \in {"all", "stable", "active", "span", "manual-append",
                    "cancel-after-commit", "orphan", "cold-await", "stop"}
  /\ Fault \in {"none", "skip-active", "skip-span", "replace-whole-surface",
       "drop-source-parent", "double-end", "ignore-live-lock", "stale-lock-after-seed",
       "false-success", "skip-manual-final-abort", "skip-stopped-tag", "resume-old-worker"}
  /\ s.phase \in {"select", "observing", "awaiting", "ready", "flush", "settled",
                  "restored", "history-read", "history-deferred", "finished"}
  /\ s.epoch \in {1, 2} /\ s.surface \subseteq Nodes
  /\ s.inputs \subseteq {"C", "N", "Q", "U"} /\ s.selected \subseteq {"H", "R", "C"}
  /\ s.requiredSources \subseteq Sources /\ s.parents \subseteq Nodes \cup {"start", "summary"}
  /\ s.spanVersion \in 0..1 /\ s.surfaceVersion \in 0..2
  /\ s.capturedSpan \in 0..1 /\ s.capturedSurface \in 0..2
  /\ s.endKind \in {"none", "error", "ok"} /\ s.endAttempts \in 0..2
  /\ s.result \in {"pending", "failure", "success"}
  /\ s.probe \in {"none", "busy", "allowed"}
  /\ s.liveProbe \in {"none", "busy", "allowed"}
  /\ s.coldProbe \in {"none", "busy", "allowed"}
  /\ s.owner \in {1, 2} /\ s.prepOwner \in {1, 2}
  /\ s.tagged \subseteq {"C", "N", "Q"} /\ s.pendingInputs \subseteq {"C", "N", "Q", "U"}
  /\ s.historyRequired \subseteq {"C", "N", "Q"} /\ s.freshID \in {"none", "N", "Q", "U"}
  /\ s.restoreSurface \subseteq Nodes /\ s.restoreEndAttempts \in 0..2
  /\ \A key \in {"appended", "rewritten", "abortIssued", "abortObserved", "stopped",
       "startWritten", "summaryWritten", "checkpoint", "committedFresh", "pendingSuccess",
       "flushed", "suppliedSeed", "restoreSummary", "restoreCheckpoint", "oldWorkerResumed",
       "prepAbort", "prepRetried", "prepDisturbed", "nextPrepared"} : s[key] \in BOOLEAN

ActiveVerbatim == Mode = "auto" /\ ~s.stopped => "C" \in s.surface
OutsideInputsPreserved == s.inputs \subseteq s.surface
SpanCommitFresh == s.checkpoint => s.committedFresh
CheckpointProvenance == s.checkpoint =>
  s.startWritten /\ s.summaryWritten /\ {"start", "summary"} \cup s.selected \subseteq s.parents
SourceLineagePreserved == s.requiredSources \subseteq KnownSources
OneEndAttempt == s.endAttempts <= 1
SettledAttemptClosed == s.epoch = 1 /\ s.startWritten /\
  s.phase \in {"settled", "history-read", "history-deferred", "finished"} => s.endAttempts = 1
LiveOrphanBlocks == s.liveProbe = "allowed" => s.endKind # "none"
SeedRetiresOrphan == s.coldProbe # "none" => s.coldProbe = "allowed"
NoResumedOldWorker == s.epoch = 2 =>
  s.suppliedSeed /\ ~s.oldWorkerResumed /\ s.surface = s.restoreSurface /\
  s.summaryWritten = s.restoreSummary /\ s.checkpoint = s.restoreCheckpoint /\
  s.endAttempts = s.restoreEndAttempts
NoFalseSuccess == s.result = "success" =>
  s.startWritten /\ s.summaryWritten /\ s.checkpoint /\ s.endKind = "ok" /\
  (Mode = "auto" \/ s.flushed)
ManualCancellationAuthority == Mode = "manual" /\ s.result = "success" => ~s.abortIssued
StoppedNotPending == s.nextPrepared /\ s.stopped =>
  s.tagged = s.historyRequired /\ s.historyRequired \cap s.pendingInputs = {} /\
  s.freshID \in s.pendingInputs
StalePreparationCannotWrite == s.phase = "history-deferred" =>
  ~s.nextPrepared /\ s.tagged = {}

EventuallySettled == <> (s.result # "pending")
EventuallyCommitted == <> (s.result = "success" /\ s.checkpoint)
EventuallyCommittedCancellation == <> (s.result = "failure" /\ s.checkpoint /\ s.abortObserved)
EventuallyColdAdmission == <> (s.epoch = 2 /\ s.coldProbe = "allowed")
EventuallyStoppedHistory == <> s.nextPrepared
=============================================================================
