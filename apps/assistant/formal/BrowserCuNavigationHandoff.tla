--------------------- MODULE BrowserCuNavigationHandoff ---------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>

\* Approved v2 contract, not executable-source equivalence. One exact SID/RID,
\* frozen source, current navigation, old CU owner, and one external disturbance.
Disturbances == IF Scenario = "stable" THEN {"none"}
                ELSE IF Scenario = "manual-aba" THEN {"manual"}
                ELSE {"none", "stop", "revoke", "owner", "manual", "parent"}
OwnerEpoch == IF r.disturbance = "owner" THEN r.epoch ELSE 0
ManualEpoch == IF r.disturbance = "manual" THEN r.epoch ELSE 0
PermissionEpoch == IF r.disturbance = "revoke" THEN r.epoch ELSE 0
CallerStopped == r.disturbance = "stop" /\ r.epoch = 1
ParentClosed == r.disturbance = "parent" /\ r.epoch = 1
OwnerPresent == OwnerEpoch # 1
Shared == ManualEpoch # 1
PermissionAllowed == PermissionEpoch # 1
NavigationOwnerLive == ~CallerStopped /\ ~ParentClosed /\ OwnerEpoch = 0
OriginalAlive == ~r.nativeEnded /\ ~r.nodeEnded /\ r.epoch = 0
                /\ NavigationOwnerLive /\ Shared /\ PermissionAllowed
NewDocId == IF r.changeKind = "new-document" THEN 1 ELSE 0

Init ==
  \E d \in Disturbances, dest \in {"same-origin", "cross-origin"},
     change \in {"same-document", "new-document"} :
    /\ Scenario # "manual-aba" \/ (dest = "same-origin" /\ change = "new-document")
    /\ dest = "same-origin" \/ change = "new-document"
    /\ r = [disturbance |-> d, destination |-> dest, changeKind |-> change,
             phase |-> "observed", epoch |-> 0,
             nativeEnded |-> FALSE, nodeEnded |-> FALSE,
             inputAck |-> FALSE, loadCount |-> 0,
             browserOutcome |-> "pending", actualDocId |-> 0,
             proofIssued |-> FALSE, proofDocId |-> 0, proofPermission |-> 0,
             browserSuccess |-> FALSE,
             catalogDocId |-> 0, catalogEpoch |-> 0,
             consumeCount |-> 0, acceptedInvalid |-> FALSE,
             readGrant |-> 0, observation |-> 0, observedDocId |-> 0,
             inputPerformed |-> FALSE, inputSafe |-> FALSE,
             replaySeen |-> FALSE, exactEventSeen |-> FALSE,
             requestId |-> "original-rid", actionGrantCalls |-> 0]

BeginNavigation ==
  /\ r.phase = "observed"
  /\ r' = [r EXCEPT !.phase = "wait-input-ack"]
InputAck ==
  /\ r.phase = "wait-input-ack" /\ ~r.inputAck
  /\ r' = [r EXCEPT !.inputAck = TRUE]
LoadURL ==
  /\ r.phase = "wait-input-ack" /\ NavigationOwnerLive
  /\ r.inputAck \/ Fault = "skip-input-ack"
  /\ r' = [r EXCEPT !.loadCount = 1, !.phase = "loading"]
CancelBeforeLoad ==
  /\ r.phase = "wait-input-ack" /\ ~NavigationOwnerLive
  /\ r' = [r EXCEPT !.phase = "done", !.nodeEnded = TRUE, !.nativeEnded = TRUE]

\* Browser commit is independent of the old CU grant. A dispatched operation
\* can really commit even after cancellation; the model never rolls it back.
NativeFinish ==
  /\ r.phase = "loading"
  /\ \E outcome \in (IF Scenario = "all" THEN {"committed", "unknown", "error"}
                     ELSE {"committed"}) :
       LET proof == outcome = "committed" /\ r.inputAck /\ OriginalAlive
                    /\ (r.destination = "same-origin" \/ Fault = "cross-proof")
       IN r' = [r EXCEPT !.browserOutcome = outcome,
                 !.actualDocId = IF outcome = "committed" THEN NewDocId ELSE @,
                 !.proofIssued = proof, !.proofDocId = NewDocId,
                 !.proofPermission = PermissionEpoch,
                 !.nativeEnded = @ \/ ~proof, !.phase = "reply"]
ReceiveReply ==
  /\ r.phase = "reply"
  /\ r' = [r EXCEPT !.browserSuccess = r.browserOutcome = "committed" /\ NavigationOwnerLive,
            !.phase = "catalog"]
FreshCatalog ==
  /\ r.phase = "catalog"
  /\ r' = [r EXCEPT !.catalogDocId = r.actualDocId,
            !.catalogEpoch = r.epoch, !.phase = "validate"]
CatalogFailure ==
  /\ Scenario = "all" /\ r.phase = "catalog"
  /\ r' = [r EXCEPT !.phase = "done", !.nodeEnded = TRUE, !.nativeEnded = TRUE]

\* Node checks its original binding/permission/manual-owner epochs, plus the
\* fresh exact catalog and proof identity. NativeEnded is deliberately not a
\* magical cross-process read: an ABA is caught by the captured epoch guards.
Acceptable ==
  /\ r.proofIssued /\ r.browserOutcome = "committed" /\ r.destination = "same-origin"
  /\ ~r.nodeEnded /\ ~CallerStopped /\ ~ParentClosed
  /\ OwnerPresent /\ Shared /\ PermissionAllowed
  /\ r.catalogDocId = r.proofDocId /\ r.actualDocId = r.proofDocId
  /\ r.catalogEpoch = r.epoch
  /\ r.proofPermission = PermissionEpoch
  /\ r.epoch = 0 \/ Fault = "ignore-aba"
  /\ Scenario # "manual-aba" \/ r.epoch = 2
AcceptProof ==
  /\ r.phase = "validate" /\ Acceptable /\ r.consumeCount = 0
  /\ r' = [r EXCEPT !.consumeCount = 1,
            !.acceptedInvalid = ~OriginalAlive, !.phase = "accepted"]
RejectProof ==
  /\ r.phase = "validate" /\ ~Acceptable
  /\ r' = [r EXCEPT !.phase = "done", !.nodeEnded = TRUE, !.nativeEnded = TRUE]
ConsumeFreshReadGrant ==
  /\ r.phase = "accepted" /\ OriginalAlive
  /\ r' = [r EXCEPT !.readGrant = 1, !.phase = "fresh-grant"]
ObserveFresh ==
  /\ r.phase = "fresh-grant" /\ OriginalAlive
  /\ r' = [r EXCEPT !.observation = 1, !.observedDocId = r.actualDocId,
            !.phase = "fresh-observation"]
PerformInput ==
  /\ r.phase = "fresh-observation"
       \/ (r.phase = "fresh-grant" /\ Fault = "stale-observation")
  /\ OriginalAlive /\ r.readGrant = 1
  /\ r' = [r EXCEPT !.inputPerformed = TRUE,
            !.inputSafe = OriginalAlive /\ r.observation = 1
                           /\ r.observedDocId = r.actualDocId,
            !.phase = "done"]
RetireStaleConsumer ==
  /\ r.phase \in {"accepted", "fresh-grant", "fresh-observation"}
  /\ ~OriginalAlive
  /\ r' = [r EXCEPT !.phase = "done", !.nodeEnded = TRUE, !.nativeEnded = TRUE]

\* A single kind of outside interference can occur at any live phase. Owner
\* and manual sharing may return to the same visible value, but epochs and
\* Native terminal state do not return. Stop is a true CU terminal here.
Disturb ==
  /\ Scenario # "stable" /\ r.phase # "done" /\ r.epoch = 0
  /\ r.disturbance # "none"
  /\ Scenario # "manual-aba"
       \/ (r.proofIssued /\ r.phase \in {"reply", "catalog", "validate"})
  /\ r' = [r EXCEPT !.epoch = 1, !.nativeEnded = TRUE,
            !.nodeEnded = @ \/ r.disturbance \in {"stop", "revoke", "parent"}]
RestoreVisibleState ==
  /\ r.epoch = 1 /\ r.phase # "done"
  /\ r.disturbance \in {"revoke", "owner", "manual"}
  /\ r' = [r EXCEPT !.epoch = 2]
ReplayProof ==
  /\ r.consumeCount = 1 /\ ~r.replaySeen
  /\ r' = [r EXCEPT !.replaySeen = TRUE]
\* An exact duplicate same-document event cannot rewind the RPC-confirmed
\* ready slot. Conflicting event handling is abstracted by Disturb, not a
\* claim to model the generic event reducer or event-before-RPC protocol.
ExactDuplicateEvent ==
  /\ r.proofIssued /\ r.changeKind = "same-document" /\ ~r.exactEventSeen
  /\ r' = [r EXCEPT !.exactEventSeen = TRUE]

Next == BeginNavigation \/ InputAck \/ LoadURL \/ CancelBeforeLoad
        \/ NativeFinish \/ ReceiveReply \/ FreshCatalog \/ CatalogFailure
        \/ AcceptProof \/ RejectProof \/ ConsumeFreshReadGrant \/ ObserveFresh
        \/ PerformInput \/ RetireStaleConsumer \/ Disturb \/ RestoreVisibleState
        \/ ReplayProof \/ ExactDuplicateEvent
Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ r.disturbance \in {"none", "stop", "revoke", "owner", "manual", "parent"}
  /\ r.destination \in {"same-origin", "cross-origin"}
  /\ r.changeKind \in {"same-document", "new-document"}
  /\ r.phase \in {"observed", "wait-input-ack", "loading", "reply", "catalog", "validate",
                   "accepted", "fresh-grant", "fresh-observation", "done"}
  /\ r.browserOutcome \in {"pending", "committed", "unknown", "error"}
  /\ r.epoch \in 0..2 /\ r.catalogEpoch \in 0..2
  /\ r.loadCount \in 0..1 /\ r.consumeCount \in 0..1
  /\ r.actualDocId \in 0..1 /\ r.proofDocId \in 0..1 /\ r.catalogDocId \in 0..1
  /\ r.observedDocId \in 0..1 /\ r.proofPermission \in 0..2
  /\ r.readGrant \in 0..1 /\ r.observation \in 0..1
  /\ r.requestId = "original-rid" /\ r.actionGrantCalls = 0
  /\ \A field \in {"nativeEnded", "nodeEnded", "inputAck", "proofIssued", "browserSuccess",
                    "acceptedInvalid", "inputPerformed", "inputSafe", "replaySeen", "exactEventSeen"} :
       r[field] \in BOOLEAN
InputAckBeforeLoad == r.loadCount = 1 => r.inputAck
NoCrossOriginProof == r.proofIssued => r.destination = "same-origin"
ContinuationNeedsCommit == r.consumeCount = 1 =>
  r.proofIssued /\ r.inputAck /\ r.loadCount = 1 /\ r.browserOutcome = "committed"
NoResurrectedContinuation == ~r.acceptedInvalid
FreshObservationRequired == r.inputPerformed =>
  r.readGrant = 1 /\ r.observation = 1 /\ r.observedDocId = r.actualDocId /\ r.inputSafe
NoCrossOriginInput == r.inputPerformed => r.destination = "same-origin"
UnknownNeverContinues == r.browserOutcome \in {"unknown", "error"} =>
  ~r.proofIssued /\ r.consumeCount = 0 /\ ~r.inputPerformed
ProofConsumedOnce == r.consumeCount <= 1
SameRequestNoActionRegrant == r.requestId = "original-rid" /\ r.actionGrantCalls = 0
=============================================================================
