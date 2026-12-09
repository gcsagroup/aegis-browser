------------------------ MODULE TaskTabAutoShareHandoff ------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Pages, Scenario, Fault
VARIABLE s
vars == <<s>>

\* Two request identities: finishing old RID and one queued next RID. Page
\* bodies, model meaning, Native physical input and disk crash atomicity are
\* outside this finite interface model. "origin" is the next input's original
\* tab identity; the browser's later active tab may be a created page instead.
AllPages == Pages \cup {"origin"}
FirstPage == CHOOSE p \in Pages : TRUE
FactCases == {"valid", "foreign-owner", "foreign-scope", "no-proof", "partial", "full"}
FactsForScenario ==
  IF Scenario = "owner" THEN {"foreign-owner"}
  ELSE IF Scenario = "scope" THEN {"foreign-scope"}
  ELSE IF Scenario = "proof" THEN {"no-proof"}
  ELSE IF Scenario = "all" THEN FactCases ELSE {"valid"}
NextKinds == IF Scenario = "prepared" THEN {"prepared"}
             ELSE IF Scenario = "all" THEN
               {"ordinary", "prepared", "other", "foreign-cid", "foreign-scope"}
             ELSE {"ordinary"}
OwnerPages == IF s.facts = "foreign-owner" THEN {} ELSE Pages
ScopePages == IF s.facts = "foreign-scope" THEN {} ELSE Pages
ProvenPages == IF s.facts = "no-proof" THEN {} ELSE Pages
Capacity == IF s.facts = "full" THEN 1
            ELSE IF s.facts = "partial" THEN 2 ELSE 1 + Cardinality(Pages)
QueueBusy == s.phase \in {"pins", "commit"}
EligiblePages == ((IF Fault = "skip-owner" THEN Pages ELSE OwnerPages)
                 \cap (IF Fault = "skip-scope" THEN Pages ELSE ScopePages)
                 \cap (IF Fault = "skip-proof" THEN Pages ELSE ProvenPages))
                \ s.shares
FreeSlots == Capacity - Cardinality(s.shares)
SelectedSize == IF Cardinality(EligiblePages) < FreeSlots
                THEN Cardinality(EligiblePages) ELSE FreeSlots
NextCanRefreeze == s.nextKind = "ordinary" /\ s.nextPhase = "queued"
                  /\ s.nextRevision = s.autoPreRevision
                  /\ s.manualEpoch = s.capturedManualEpoch
                  /\ s.sourceRevision = s.autoPostRevision

Init ==
  \E facts \in FactsForScenario, kind \in NextKinds :
    s = [facts |-> facts, phase |-> "running", calls |-> 0,
         stopAck |-> "none", consumed |-> 0, batch |-> {},
         manualIssued |-> FALSE, manualApplied |-> FALSE,
         manualEpoch |-> 0, capturedManualEpoch |-> 0, manualChoice |-> {"origin"},
         externalChanged |-> FALSE, sourceRevision |-> 0,
         shares |-> {"origin"}, nativePins |-> {"origin"},
         selected |-> {}, pinCalls |-> 0, outcome |-> "pending",
         autoPreRevision |-> 0, autoPostRevision |-> 0,
         lastAdded |-> {}, stopAtCommit |-> "none", manualAtCommit |-> 0,
         nextKind |-> kind,
         nextPhase |-> IF kind = "prepared" THEN "prepared" ELSE "queued",
         nextRevision |-> 0, nextMessagePage |-> "origin",
         nextReadSet |-> IF kind = "prepared" THEN {"origin"} ELSE {},
         sealed |-> kind = "prepared", sealedRevision |-> 0,
         sealedMessagePage |-> "origin", sealedReadSet |-> {"origin"},
         refreshed |-> FALSE, refreshWasEligible |-> TRUE,
         nextActionAuthorized |-> FALSE]

\* A caller can ask to finish twice. Safe repeat calls reuse completion; they
\* do not reconsume the old RID's captured created-tab batch or retry pins.
BeginFinish ==
  /\ s.phase = "running" /\ s.calls = 0
  /\ Scenario # "manual" \/ s.manualApplied
  /\ s' = [s EXCEPT !.phase = "stop", !.calls = 1]

StopReply ==
  /\ s.phase = "stop"
  /\ \E ack \in (IF Scenario = "unknown-stop" THEN {"unknown"}
                  ELSE IF Scenario = "all" THEN {"confirmed", "unknown"}
                  ELSE {"confirmed"}) :
       s' = [s EXCEPT !.stopAck = ack,
             !.phase = IF ack = "confirmed" \/ Fault = "skip-stop-ack"
                       THEN "consume" ELSE "done",
             !.outcome = IF ack = "confirmed" \/ Fault = "skip-stop-ack"
                         THEN "pending" ELSE "failed"]

ConsumeCreated ==
  /\ s.phase = "consume"
  /\ s' = [s EXCEPT !.phase = "validate", !.batch = Pages,
            !.consumed = @ + 1]

\* Issuing manual UI intent is not the same as its serialized service turn
\* applying. While this transaction owns the queue, manual application waits.
IssueManual ==
  /\ Scenario \in {"all", "manual", "retired"} /\ ~s.manualIssued
  /\ Scenario # "retired" \/ s.phase = "refreeze"
  /\ s' = [s EXCEPT !.manualIssued = TRUE]
ApplyManual ==
  /\ s.manualIssued /\ ~s.manualApplied /\ ~QueueBusy
  /\ \E choice \in (IF Scenario \in {"manual", "retired"} THEN {{"origin"}}
                      ELSE {x \in SUBSET AllPages : Cardinality(x) <= Capacity}) :
       s' = [s EXCEPT !.manualApplied = TRUE, !.manualEpoch = 1,
             !.manualChoice = choice, !.shares = choice,
             !.sourceRevision = @ + (IF choice = s.shares THEN 0 ELSE 1)]

\* A non-manual source revision may change before or after the service queue.
\* It does not authorize silently refreshing another pending input snapshot.
ExternalSourceChange ==
  /\ Scenario = "all" /\ ~s.externalChanged /\ ~QueueBusy
  /\ s' = [s EXCEPT !.externalChanged = TRUE, !.sourceRevision = @ + 1]

ValidateAndPin ==
  /\ s.phase = "validate"
  /\ IF s.manualEpoch # s.capturedManualEpoch /\ Fault # "ignore-manual"
       THEN s' = [s EXCEPT !.phase = "done", !.outcome = "skipped"]
       ELSE IF SelectedSize = 0
         THEN s' = [s EXCEPT !.phase = "done", !.outcome = "skipped"]
         ELSE \E picked \in {x \in SUBSET EligiblePages : Cardinality(x) = SelectedSize} :
           s' = [s EXCEPT !.phase = "pins", !.selected = picked,
                 !.pinCalls = @ + 1, !.autoPreRevision = s.sourceRevision]

\* A failed/lost pins receipt may already have changed Native state. Host
\* registry does not claim that success and there is no fictional rollback.
PinsReply ==
  /\ s.phase = "pins"
  /\ \E ok \in (IF Scenario = "all" THEN BOOLEAN ELSE {TRUE}),
        nativeCommitted \in BOOLEAN :
       /\ ok => nativeCommitted
       /\ s' = [s EXCEPT !.phase = IF ok THEN "commit" ELSE "done",
                 !.nativePins = IF nativeCommitted THEN s.shares \cup s.selected ELSE @,
                 !.outcome = IF ok THEN "pending" ELSE "failed"]

RegistryCommit ==
  /\ s.phase = "commit"
  /\ s' = [s EXCEPT !.shares = @ \cup s.selected,
            !.sourceRevision = @ + 1, !.autoPostRevision = s.sourceRevision + 1,
            !.lastAdded = s.selected, !.stopAtCommit = s.stopAck,
            !.manualAtCommit = s.manualEpoch, !.phase = "refreeze",
            !.outcome = IF s.selected = Pages THEN "shared" ELSE "partial"]
RegistryFailure ==
  /\ Scenario = "all" /\ s.phase = "commit"
  /\ s' = [s EXCEPT !.phase = "done", !.outcome = "failed"]

\* This is after the queue's commit, not one atomic pins+registry+new-request
\* operation. Manual/source changes and next-prepare may interleave here.
RefreezeQueued ==
  /\ s.phase = "refreeze"
  /\ Scenario # "retired" \/ s.manualApplied
  /\ IF Fault = "skip-refreeze"
       THEN s' = [s EXCEPT !.phase = "done"]
       ELSE IF NextCanRefreeze \/ Fault \in {"rewrite-prepared", "refresh-retired"}
         THEN s' = [s EXCEPT !.phase = "done", !.refreshed = TRUE,
                   !.refreshWasEligible = NextCanRefreeze,
                   !.nextRevision = s.autoPostRevision,
                   !.nextMessagePage = IF Fault = "retarget-origin" THEN FirstPage ELSE @]
         ELSE s' = [s EXCEPT !.phase = "done"]

BeginNextPrepare ==
  /\ s.nextPhase = "queued"
  /\ Scenario \notin {"queued-success", "retired"} \/ s.phase = "done"
  /\ s' = [s EXCEPT !.nextPhase = "preparing", !.sealed = TRUE,
            !.sealedRevision = s.nextRevision,
            !.sealedMessagePage = s.nextMessagePage,
            !.nextReadSet = s.shares, !.sealedReadSet = s.shares]
FinishNextPrepare ==
  /\ s.nextPhase = "preparing"
  /\ s' = [s EXCEPT !.nextPhase = IF s.nextRevision = s.sourceRevision
                                  THEN "prepared" ELSE "scope-changed"]

RepeatFinish ==
  /\ s.phase = "done" /\ s.calls = 1
  /\ IF Fault = "replay-batch" /\ s.consumed > 0
       THEN s' = [s EXCEPT !.calls = 2, !.consumed = @ + 1,
                 !.batch = Pages, !.phase = "validate"]
       ELSE s' = [s EXCEPT !.calls = 2]

Advance == BeginFinish \/ StopReply \/ ConsumeCreated \/ ValidateAndPin \/
           PinsReply \/ RegistryCommit \/ RefreezeQueued \/
           BeginNextPrepare \/ FinishNextPrepare
Next == Advance \/ RegistryFailure \/ IssueManual \/ ApplyManual \/
        ExternalSourceChange \/ RepeatFinish
Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Advance)

TypeOK ==
  /\ s.facts \in FactCases
  /\ s.phase \in {"running", "stop", "consume", "validate", "pins", "commit", "refreeze", "done"}
  /\ s.stopAck \in {"none", "confirmed", "unknown"}
  /\ s.calls \in 0..2 /\ s.consumed \in 0..2 /\ s.pinCalls \in 0..2
  /\ s.sourceRevision \in 0..4 /\ s.nextRevision \in 0..4
  /\ s.autoPreRevision \in 0..4 /\ s.autoPostRevision \in 0..4
  /\ s.manualEpoch \in 0..1 /\ s.capturedManualEpoch = 0
  /\ s.shares \subseteq AllPages /\ s.nativePins \subseteq AllPages
  /\ s.batch \subseteq Pages /\ s.selected \subseteq Pages /\ s.lastAdded \subseteq Pages
  /\ s.manualChoice \subseteq AllPages /\ s.nextReadSet \subseteq AllPages
  /\ s.sealedReadSet \subseteq AllPages
  /\ s.nextKind \in {"ordinary", "prepared", "other", "foreign-cid", "foreign-scope"}
  /\ s.nextPhase \in {"queued", "preparing", "prepared", "scope-changed"}
  /\ s.nextMessagePage \in AllPages /\ s.sealedMessagePage \in AllPages
  /\ s.outcome \in {"pending", "shared", "partial", "skipped", "failed"}

InputStoppedBeforeAutoShare == s.lastAdded = {} \/ s.stopAtCommit = "confirmed"
ManualChoiceWins == s.manualApplied => s.shares = s.manualChoice
NoForeignCIDShare == s.lastAdded \subseteq OwnerPages
NoCrossScopeShare == s.lastAdded \subseteq ScopePages
CreatedTaskProofRequired == s.lastAdded \subseteq ProvenPages
SharedTabLimit == Cardinality(s.shares) <= Capacity
CreatedBatchConsumedOnce == s.consumed <= 1
NoRepeatedPinDispatch == s.pinCalls <= 1
PreparedInputNotRewritten == s.sealed =>
  /\ s.nextRevision = s.sealedRevision
  /\ s.nextMessagePage = s.sealedMessagePage
  /\ s.nextReadSet = s.sealedReadSet
RefreezeOnlyEligible == ~s.refreshed \/ s.refreshWasEligible
QueuedOriginalTabIdentity == s.nextMessagePage = "origin"
SharingDoesNotAuthorizeCU == ~s.nextActionAuthorized
QueuedOrdinaryContinues == <>(s.nextPhase = "prepared" /\ Pages \subseteq s.nextReadSet
                             /\ s.nextMessagePage = "origin")
=============================================================================
