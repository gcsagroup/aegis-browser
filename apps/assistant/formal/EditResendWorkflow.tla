-------------------------- MODULE EditResendWorkflow --------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE s
vars == <<s>>

Scenarios == {"basic", "aba", "leave", "duplicate", "tamper", "queued", "busy",
              "abort-fork", "post-cancel", "cold", "interference", "external-inbox",
              "history", "model-before", "compacted", "unshare", "approval", "closed-view"}
LostReceiptCase == Scenario \in {"duplicate", "tamper", "cold"}
NeedsSetup == Scenario \in {"model-before", "compacted"}
NeedsMidEvent == Scenario \in {"interference", "external-inbox", "unshare", "approval"}
Init ==
  s = [phase |-> "editing", attempt |-> 1, action |-> "action-1",
       view |-> "A", selectionSerial |-> 0, capturedSerial |-> 0,
       editorText |-> "edited", capturedText |-> "edited", storedText |-> "none",
       parentRunning |-> Scenario = "busy", parentQueued |-> Scenario = "queued",
       parentModel |-> 0, capturedModel |-> 0, childModel |-> 0,
       setupDone |-> ~NeedsSetup, midDone |-> ~NeedsMidEvent, compacted |-> FALSE,
       shared |-> TRUE, oldApproval |-> TRUE, disposed |-> FALSE,
       admission |-> FALSE, maintenance |-> FALSE, overlapAccepted |-> FALSE,
       ambientAccepted |-> FALSE, parentWake |-> FALSE, doubleConfirmed |-> FALSE,
       requestAborted |-> FALSE, abortEvent |-> FALSE, postCancel |-> FALSE,
       admittedWhileAborted |-> FALSE, acceptedEver |-> FALSE,
       forks |-> 0, child |-> 0, witnessChild |-> 0, target |-> 0,
       inputsWritten |-> 0, witness |-> FALSE, durableWitness |-> FALSE,
       prefixExcludesOriginal |-> TRUE, parentRewritten |-> FALSE,
       historical |-> FALSE, childGrant |-> FALSE, imageQuotePreserved |-> TRUE,
       mismatchedReuse |-> FALSE, replayedCold |-> FALSE, replayedHistory |-> FALSE,
       lifecycle |-> 1, coldDone |-> FALSE, historyVisits |-> 0,
       openedFrom |-> "none", selectionStolen |-> FALSE, result |-> "pending"]

Setup ==
  /\ s.phase = "editing" /\ ~s.setupDone
  /\ s' = [s EXCEPT !.setupDone = TRUE,
            !.parentModel = IF Scenario = "model-before" THEN 1 ELSE @,
            !.compacted = Scenario = "compacted"]

\* Inline editor is DOM-local. Confirm captures text/action; it is not yet a
\* user/message, branch, model result or browser grant.
Confirm ==
  /\ s.phase = "editing" /\ s.setupDone
  /\ IF s.parentRunning \/ s.disposed
     THEN s' = [s EXCEPT !.phase = "finished", !.result = "refused"]
     ELSE s' = [s EXCEPT !.phase = "request", !.capturedText = s.editorText,
               !.capturedSerial = s.selectionSerial]

\* Product HTTP has a per-parent admission fence. DSH maintenance is distinct:
\* externally idle, rejects another activity, but permits inbox insertion/wake.
Acquire ==
  /\ s.phase = "request" /\ ~s.admission /\ ~s.maintenance
  /\ s' = [s EXCEPT !.phase = "maintenance", !.admission = TRUE, !.maintenance = TRUE]

\* A synchronous duplicate button activation while its promise is pending
\* creates no second HTTP edit. A later retry is a separate explicit action.
DoubleConfirm ==
  /\ s.phase \in {"request", "maintenance", "prepared", "forked"} /\ ~s.doubleConfirmed
  /\ s' = [s EXCEPT !.doubleConfirmed = TRUE]

\* Recovery searches the actual child's own persisted/spliced aegisEdit input.
\* Empty children do not carry this witness and do not deduplicate a later retry.
RecoverOrPrepare ==
  /\ s.phase = "maintenance"
  /\ IF s.witness /\ Fault # "skip-idempotency"
     THEN IF s.capturedText # s.storedText /\ Fault # "reuse-mismatched-origin"
          THEN s' = [s EXCEPT !.phase = "finished", !.result = "refused",
                             !.admission = FALSE, !.maintenance = FALSE]
          ELSE s' = [s EXCEPT !.phase = "receipt-held", !.target = s.witnessChild,
                   !.mismatchedReuse = s.capturedText # s.storedText,
                   !.result = "saved", !.admission = FALSE, !.maintenance = FALSE]
     ELSE IF s.parentQueued
          THEN s' = [s EXCEPT !.phase = "finished", !.result = "refused",
                             !.admission = FALSE, !.maintenance = FALSE]
          ELSE s' = [s EXCEPT !.phase = "prepared", !.capturedModel = s.parentModel]

MidEvent ==
  /\ s.phase = "prepared" /\ ~s.midDone
  /\ IF Scenario = "interference"
     THEN s' = [s EXCEPT !.midDone = TRUE,
                        !.overlapAccepted = Fault = "bypass-http-admission"]
     ELSE IF Scenario = "external-inbox"
          THEN s' = [s EXCEPT !.midDone = TRUE, !.parentQueued = TRUE, !.ambientAccepted = TRUE]
          ELSE IF Scenario = "unshare"
               THEN s' = [s EXCEPT !.midDone = TRUE, !.shared = FALSE]
               ELSE s' = [s EXCEPT !.midDone = TRUE, !.oldApproval = FALSE]

\* editedMaterial cuts before original inbox admission, not user/message.
\* Model one original occurrence and at most two numeric child slots; no child
\* history/driver internals. Quotes/images are opaque. Files are NOT modeled:
\* current editedMaterial preserves file blocks; copying needs separate tests.
\* The prior file omission evidence remains historical; this finite model makes
\* no all-attachments or real Native window guarantee.
Fork ==
  /\ s.phase = "prepared" /\ s.midDone /\ s.forks < 2
  /\ s' = [s EXCEPT !.phase = "forked", !.forks = @ + 1, !.child = s.forks + 1,
            !.prefixExcludesOriginal = Fault # "cut-before-message",
            !.parentRewritten = FALSE]

AbortFork ==
  /\ s.phase = "forked" /\ s.attempt = 1 /\ ~s.abortEvent
  /\ Scenario \in {"abort-fork", "closed-view"}
  /\ s' = [s EXCEPT !.requestAborted = TRUE, !.abortEvent = TRUE,
            !.disposed = Scenario = "closed-view"]

Admit ==
  /\ s.phase = "forked"
  /\ (Scenario \notin {"abort-fork", "closed-view"} \/ s.attempt = 2 \/ s.abortEvent)
  /\ IF s.requestAborted /\ Fault # "ignore-observed-abort"
     THEN s' = [s EXCEPT !.phase = "finished", !.result = "cancelled",
                        !.admission = FALSE, !.maintenance = FALSE]
     ELSE s' = [s EXCEPT !.phase = "admitted",
               !.witness = TRUE, !.witnessChild = s.child, !.target = s.child,
               !.inputsWritten = @ + 1, !.acceptedEver = TRUE,
               !.storedText = s.capturedText, !.childModel = s.capturedModel,
               !.historical = TRUE, !.childGrant = Fault = "copy-live-grant",
               !.admittedWhileAborted = @ \/ s.requestAborted]

\* Cancel after child.followup cannot revoke that already independent child.
\* No rollback is invented for the parent's HTTP request/maintenance signal.
PostAdmitCancel ==
  /\ Scenario = "post-cancel" /\ s.phase = "admitted" /\ ~s.postCancel
  /\ s' = [s EXCEPT !.postCancel = TRUE, !.requestAborted = TRUE,
            !.witness = IF Fault = "rollback-on-parent-cancel" THEN FALSE ELSE @]

FinishHost ==
  /\ s.phase = "admitted" /\ (Scenario # "post-cancel" \/ s.postCancel)
  /\ s' = [s EXCEPT !.phase = "receipt-held", !.admission = FALSE, !.maintenance = FALSE,
            !.parentWake = s.ambientAccepted, !.result = "saved"]

\* Receipt loss is not transaction rollback. Cold case requires an explicitly
\* supplied successful durability boundary for this witness, not arbitrary
\* survival of unflushed data. No automatic old Promise or model run resumes.
LoseReceipt ==
  /\ s.phase = "receipt-held" /\ s.attempt = 1 /\ LostReceiptCase
  /\ s' = [s EXCEPT !.phase = "retry-ready", !.result = "unknown",
            !.durableWitness = Scenario = "cold"]

RestoreSuppliedWitness ==
  /\ Scenario = "cold" /\ s.phase = "retry-ready" /\ s.durableWitness /\ ~s.coldDone
  /\ s' = [s EXCEPT !.lifecycle = 2, !.coldDone = TRUE]

Retry ==
  /\ ((s.phase = "retry-ready" /\ (Scenario # "cold" \/ s.coldDone)) \/
      (s.phase = "finished" /\ Scenario = "abort-fork" /\ s.result = "cancelled"))
  /\ s.attempt = 1
  /\ s' = [s EXCEPT !.phase = "request", !.attempt = 2,
            !.capturedText = IF Scenario = "tamper" THEN "changed" ELSE s.editorText,
            !.capturedSerial = s.selectionSerial, !.requestAborted = FALSE,
            !.result = "pending"]

SelectB ==
  /\ s.phase = "receipt-held" /\ Scenario \in {"aba", "leave"} /\ s.selectionSerial = 0
  /\ s' = [s EXCEPT !.view = "B", !.selectionSerial = 1]
SelectA ==
  /\ s.phase = "receipt-held" /\ Scenario = "aba" /\ s.selectionSerial = 1
  /\ s' = [s EXCEPT !.view = "A", !.selectionSerial = 2]

\* Current Web UI captures selection intent before awaiting the edit receipt.
\* A->B->A changes the serial even when the current SID again matches A.
\* The old real risk is preserved separately; ignore-selection-intent regresses it.
\* Native selectionKey/openHistory CAS is outside this finite Web-UI model.
DeliverReceipt ==
  /\ s.phase = "receipt-held"
  /\ ~(LostReceiptCase /\ s.attempt = 1)
  /\ (Scenario # "aba" \/ s.selectionSerial = 2)
  /\ (Scenario # "leave" \/ s.selectionSerial = 1)
  /\ LET ownerFence == ~s.disposed /\ s.view = "A" /\
                        (s.selectionSerial = s.capturedSerial \/ Fault = "ignore-selection-intent")
         opens == ownerFence \/ Fault = "retarget-any-view"
     IN s' = [s EXCEPT !.phase = "finished",
             !.openedFrom = IF opens THEN s.view ELSE "none",
             !.view = IF opens THEN "child" ELSE @,
             !.selectionStolen = @ \/ (opens /\ s.selectionSerial # s.capturedSerial)]

\* Opening history is read-only; it does not resubmit the edited input or restore
\* the original page's present authorization. This model stops before model work.
OpenHistory ==
  /\ Scenario = "history" /\ s.phase = "finished" /\ s.historyVisits < 2
  /\ s' = [s EXCEPT !.historyVisits = @ + 1,
            !.view = IF s.historyVisits = 0 THEN "A" ELSE "child"]

Next == Setup \/ Confirm \/ Acquire \/ DoubleConfirm \/ RecoverOrPrepare
        \/ MidEvent \/ Fork \/ AbortFork \/ Admit \/ PostAdmitCancel \/ FinishHost
        \/ LoseReceipt \/ RestoreSuppliedWitness \/ Retry \/ SelectB \/ SelectA
        \/ DeliverReceipt \/ OpenHistory
Spec == Init /\ [][Next]_vars
\* Local HTTP/fixture awaits and the scenario's explicitly requested retry,
\* history selection or supplied seed eventually complete. Not remote liveness.
FairSpec == Spec /\ WF_vars(Next)

TypeOK ==
  /\ Scenario \in Scenarios
  /\ Fault \in {"none", "cut-before-message", "skip-idempotency", "reuse-mismatched-origin",
                "copy-live-grant", "ignore-observed-abort", "rollback-on-parent-cancel",
                "bypass-http-admission", "retarget-any-view", "ignore-selection-intent"}
  /\ s.phase \in {"editing", "request", "maintenance", "prepared", "forked", "admitted",
                  "receipt-held", "retry-ready", "finished"}
  /\ s.attempt \in 1..2 /\ s.action = "action-1"
  /\ s.view \in {"A", "B", "child"} /\ s.openedFrom \in {"none", "A", "B", "child"}
  /\ s.selectionSerial \in 0..2 /\ s.capturedSerial \in 0..2
  /\ s.editorText \in {"edited", "changed"} /\ s.capturedText \in {"edited", "changed"}
  /\ s.storedText \in {"none", "edited", "changed"}
  /\ s.parentModel \in 0..1 /\ s.capturedModel \in 0..1 /\ s.childModel \in 0..1
  /\ s.forks \in 0..2 /\ s.child \in 0..2 /\ s.witnessChild \in 0..2 /\ s.target \in 0..2
  /\ s.inputsWritten \in 0..2 /\ s.lifecycle \in 1..2 /\ s.historyVisits \in 0..2
  /\ s.result \in {"pending", "refused", "cancelled", "saved", "unknown"}
  /\ \A k \in {"parentRunning", "parentQueued", "setupDone", "midDone", "compacted",
       "shared", "oldApproval", "disposed", "admission", "maintenance", "overlapAccepted",
       "ambientAccepted", "parentWake", "doubleConfirmed", "requestAborted", "abortEvent",
       "postCancel", "admittedWhileAborted", "acceptedEver", "witness", "durableWitness",
       "prefixExcludesOriginal", "parentRewritten", "historical", "childGrant",
       "imageQuotePreserved", "mismatchedReuse", "replayedCold", "replayedHistory",
       "coldDone", "selectionStolen"} : s[k] \in BOOLEAN
CutBeforeAdmission == s.witness => s.prefixExcludesOriginal
ParentPrefixUntouched == ~s.parentRewritten
AtMostOneEditedInputPerAction == s.inputsWritten <= 1
ExactActionReuse == ~s.mismatchedReuse
CapturedModelCopied == s.witness => s.childModel = s.capturedModel
HistoricalSnapshotNoGrant == s.witness => s.historical /\ ~s.childGrant
\* Opaque material assumption calibrated by existing image/quote tests; this
\* fixed field does not formally verify attachment bytes or copying algorithms.
ImageQuotePreserved == s.witness => s.imageQuotePreserved
HTTPAdmissionExclusive == ~s.overlapAccepted
NoAdmissionAfterObservedAbort == ~s.admittedWhileAborted
AcceptedChildPersists == s.acceptedEver => s.witness
NoForeignViewRetarget == s.openedFrom \in {"none", "A"}
NoStaleViewSteal == ~s.selectionStolen
NoFalseSaved == s.result = "saved" => s.witness /\ s.target = s.witnessChild /\ s.inputsWritten > 0
AmbientInputNotLost == s.ambientAccepted => s.parentQueued \/ s.parentWake
HistoryReadOnly == ~s.replayedHistory
NoColdReplay == ~s.replayedCold
EventuallyFinished == <> (s.phase = "finished" /\ ~(Scenario = "abort-fork" /\ s.attempt = 1))
EventuallySaved == <> (s.phase = "finished" /\ s.result = "saved")
EventuallyRefused == <> (s.phase = "finished" /\ s.result = "refused")
EventuallyHistoryRead == <> (s.historyVisits = 2)
=============================================================================
