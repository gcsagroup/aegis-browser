----------------------- MODULE BrowserFirstCuNavigation -----------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>

\* A finite extension of BrowserNavigationLease / BrowserReadScopeHandoff.
\* One original SID/RID, one owned tab, one navigation, one outside disturbance.
CaseNames == {"new-doc", "same-doc", "cross", "new-tab", "activate", "unknown", "wrong-proof"}
Cases == IF Scenario = "all" THEN CaseNames
         ELSE IF Scenario = "same" THEN {"same-doc"} ELSE {"new-doc"}
InitialStates == IF Scenario = "all" THEN {"unopened", "retired", "workspace"} ELSE {"unopened"}
Disturbances == IF Scenario = "all" THEN {"none", "stop", "revoke", "owner", "selection", "sharing", "foreign", "sibling"}
               ELSE IF Scenario = "late-stop" THEN {"stop"} ELSE {"none"}
Phases == {"bound", "preflight", "dispatch-ready", "sent", "reply", "catalog", "pins", "ready", "approval", "opened", "observed", "done"}
Current == r.case \notin {"new-tab", "activate"}
FinalDoc == IF r.case = "same-doc" THEN 0 ELSE 1
BeforeOwner == r.ownerLive /\ r.selectionEpoch = 0 /\ r.sharingEpoch = 0 /\ r.sibling = 0
NeverEntered == r.initial = "unopened" /\ ~r.cuEnded
LifecycleTruth == ~r.stopped /\ ~r.revoked /\ ~r.cuEnded
\* Composite caller/ended Stop fence, not a literal one-line source mutation.
LifecycleGate == LifecycleTruth \/ (Fault = "skip-stop" /\ r.stopped /\ ~r.revoked /\ r.initial = "unopened")
ScopeTruth == BeforeOwner /\ r.actualDoc = r.boundDoc /\ r.actualStamp = r.boundStamp
ProofTruth == r.firstPath /\ Current /\ r.proof /\ r.case # "cross"
              /\ r.catalogDoc = r.proofDoc /\ r.catalogStamp = r.proofStamp
              /\ r.actualDoc = r.catalogDoc /\ r.actualStamp = r.catalogStamp
              /\ BeforeOwner /\ r.catalogSibling = 0 /\ r.sibling = 0
EntryTruth == LifecycleTruth /\ ScopeTruth /\ r.initial = "unopened"
              /\ ((r.pinsAck /\ r.proof /\ r.readRevision = 1)
                  \/ (r.prepCancelled /\ r.nativeCalls = 0 /\ r.boundDoc = 0 /\ r.readRevision = 0))
EntryGate == LifecycleGate /\ ScopeTruth /\ r.initial = "unopened" /\ r.eligible /\ ~r.token

Init == \E c \in Cases, old \in InitialStates, d \in Disturbances :
  r = [case |-> c, initial |-> old, disturbance |-> d, phase |-> "bound", last |-> "init",
       ownerLive |-> TRUE, stopped |-> FALSE, revoked |-> FALSE, disturbed |-> FALSE,
       selectionEpoch |-> 0, sharingEpoch |-> 0, sibling |-> 0,
       cuEnded |-> old = "retired", everEnded |-> old = "retired",
       token |-> FALSE, firstPath |-> FALSE, preflightEntered |-> FALSE,
       blockedCU |-> FALSE, blockedSecondNav |-> FALSE, eligible |-> FALSE,
       prepCancelled |-> FALSE, nativeCalls |-> 0, committed |-> FALSE,
       actualDoc |-> 0, actualStamp |-> "old", proof |-> FALSE,
       proofDoc |-> 0, proofStamp |-> "none", catalogDoc |-> 0,
       catalogStamp |-> "none", catalogSibling |-> 0,
       pinIssued |-> FALSE, pinsAck |-> FALSE, readRevision |-> 0,
       boundDoc |-> 0, boundStamp |-> "old", installSafe |-> TRUE,
       approvals |-> 0, approved |-> FALSE, approvedDoc |-> 0, approvedRevision |-> 0,
       grantSafe |-> TRUE, begins |-> 0, beginSafe |-> TRUE, observedDoc |-> 3,
       actions |-> 0, actionSafe |-> TRUE]

Acquire == /\ r.phase = "bound"
  /\ LET first == NeverEntered /\ Current /\ BeforeOwner
     IN r' = [r EXCEPT !.token = first, !.firstPath = first,
                        !.phase = "preflight", !.last = "claim-exact-token-before-await"]
Preflight == /\ r.phase = "preflight"
  /\ r' = [r EXCEPT !.preflightEntered = TRUE,
    !.cuEnded = @ \/ ~r.firstPath \/ Fault = "old-retire-unopened",
    !.everEnded = @ \/ ~r.firstPath \/ Fault = "old-retire-unopened",
    !.phase = "dispatch-ready", !.last = "stop-input-callback"]
ExactPreparationCancel == /\ r.phase \in {"preflight", "dispatch-ready"}
  /\ r.firstPath /\ ~r.stopped /\ ~r.revoked /\ BeforeOwner
  /\ Scenario \in {"all", "prep"}
  /\ r' = [r EXCEPT !.prepCancelled = TRUE, !.token = FALSE,
    !.eligible = ~r.cuEnded, !.phase = "ready", !.last = "exact-preparation-reason-no-dispatch"]
Dispatch == /\ r.phase = "dispatch-ready" /\ ~r.stopped /\ ~r.revoked /\ r.ownerLive
  /\ r' = [r EXCEPT !.nativeCalls = 1, !.phase = "sent", !.last = "one-native-navigation"]
RejectPreDispatch == /\ r.phase = "dispatch-ready" /\ (r.stopped \/ r.revoked \/ ~r.ownerLive)
  /\ r' = [r EXCEPT !.cuEnded = TRUE, !.everEnded = TRUE, !.token = FALSE,
                       !.phase = "done", !.last = "reject-before-native"]
NativeFinish == /\ r.phase = "sent"
  /\ LET commit == r.case # "unknown"
         good == Current /\ commit /\ r.ownerLive /\ ~r.stopped /\ ~r.revoked /\ r.actualStamp # "foreign"
                 /\ r.selectionEpoch = 0 /\ r.sharingEpoch = 0
     IN r' = [r EXCEPT !.committed = commit,
       !.actualDoc = IF Current /\ commit THEN FinalDoc ELSE @,
       !.actualStamp = IF Current /\ commit THEN "owned" ELSE @,
       !.proof = good, !.proofDoc = FinalDoc,
       !.proofStamp = IF r.case = "wrong-proof" THEN "foreign" ELSE "owned",
       !.phase = "reply", !.last = "native-owned-commit-proof"]
Receive == /\ r.phase = "reply"
  /\ r' = [r EXCEPT !.phase = "catalog", !.last = "receive-actual-receipt"]
Catalog == /\ r.phase = "catalog"
  /\ r' = [r EXCEPT !.catalogDoc = r.actualDoc, !.catalogStamp = r.actualStamp,
    !.catalogSibling = r.sibling, !.phase = "pins", !.last = "fresh-catalog"]
PinRequest == /\ r.phase = "pins" /\ ~r.pinIssued /\ ProofTruth /\ LifecycleGate
  /\ r' = [r EXCEPT !.pinIssued = TRUE, !.last = "request-fresh-pins"]
InstallPins == /\ r.phase = "pins" /\ r.pinIssued /\ ProofTruth /\ LifecycleGate
  /\ r' = [r EXCEPT !.pinsAck = TRUE, !.readRevision = 1,
    !.boundDoc = r.catalogDoc, !.boundStamp = r.catalogStamp,
    !.eligible = TRUE, !.token = FALSE, !.installSafe = LifecycleTruth /\ ProofTruth,
    !.phase = "ready", !.last = "install-never-started-fresh-scope"]
RejectProof == /\ r.phase = "pins" /\ (~ProofTruth \/ ~LifecycleGate)
  /\ r' = [r EXCEPT !.cuEnded = TRUE, !.everEnded = TRUE, !.token = FALSE,
    !.eligible = FALSE, !.phase = "done", !.last = "keep-nav-fact-retire-CU"]

\* Public CU and second-navigation attempts cannot consume the token window.
BlockedCU == /\ r.token /\ ~r.blockedCU
  /\ r' = [r EXCEPT !.blockedCU = TRUE, !.last = "CU-entry-rejected-during-token"]
BlockedSecondNav == /\ r.token /\ ~r.blockedSecondNav
  /\ r' = [r EXCEPT !.blockedSecondNav = TRUE, !.last = "second-navigation-rejected"]
AskApproval == /\ r.phase = "ready" /\ EntryGate
  /\ (Scenario # "late-stop" \/ r.disturbed)
  /\ r' = [r EXCEPT !.approvals = 1, !.phase = "approval", !.last = "first-real-approval"]
Allow == /\ r.phase = "approval" /\ EntryGate
  /\ r' = [r EXCEPT !.approved = TRUE, !.approvedDoc = r.boundDoc,
    !.approvedRevision = r.readRevision, !.grantSafe = EntryTruth,
    !.last = "grant-current-document-current-read-version"]
Decline == /\ r.phase = "approval" /\ ~r.approved
  /\ r' = [r EXCEPT !.cuEnded = TRUE, !.everEnded = TRUE,
                       !.phase = "done", !.last = "approval-declined-terminal"]
Begin == /\ r.phase = "approval" /\ r.approved /\ EntryGate
  /\ r.approvedDoc = r.boundDoc /\ r.approvedRevision = r.readRevision
  /\ r' = [r EXCEPT !.begins = 1, !.beginSafe = EntryTruth /\ r.approved,
                       !.phase = "opened", !.last = "first-native-Begin"]
Observe == /\ r.phase = "opened" /\ EntryGate
  /\ r' = [r EXCEPT !.observedDoc = r.boundDoc, !.phase = "observed", !.last = "observe-fresh-document"]
Act == /\ r.phase = "observed" /\ EntryGate /\ r.approved
  /\ r.observedDoc = r.boundDoc /\ r.approvedDoc = r.boundDoc /\ r.approvedRevision = r.readRevision
  /\ r' = [r EXCEPT !.actions = 1,
    !.actionSafe = EntryTruth /\ r.approved /\ r.begins = 1 /\ r.observedDoc = r.actualDoc,
    !.phase = "done", !.last = "one-fresh-ref-action"]
RejectEntry == /\ r.phase \in {"ready", "approval", "opened", "observed"} /\ ~EntryGate
  /\ r' = [r EXCEPT !.cuEnded = TRUE, !.everEnded = TRUE, !.phase = "done", !.last = "retired-entry-no-action"]

\* Late Stop occurs AFTER valid Native proof and pins, not a weak producer.
Disturb == /\ ~r.disturbed /\ r.disturbance # "none"
  /\ r.phase \in {"preflight", "dispatch-ready", "sent", "reply", "catalog", "pins", "ready", "approval", "opened", "observed"}
  /\ (Scenario # "late-stop" \/ r.phase = "ready")
  /\ r' = [r EXCEPT !.disturbed = TRUE,
    !.stopped = @ \/ r.disturbance = "stop", !.revoked = @ \/ r.disturbance = "revoke",
    !.cuEnded = @ \/ r.disturbance \in {"stop", "revoke"},
    !.everEnded = @ \/ r.disturbance \in {"stop", "revoke"},
    !.ownerLive = @ /\ r.disturbance # "owner",
    !.selectionEpoch = IF r.disturbance = "selection" THEN 1 ELSE @,
    !.sharingEpoch = IF r.disturbance = "sharing" THEN 1 ELSE @,
    !.actualDoc = IF r.disturbance = "foreign" THEN 2 ELSE @,
    !.actualStamp = IF r.disturbance = "foreign" THEN "foreign" ELSE @,
    !.sibling = IF r.disturbance = "sibling" THEN 1 ELSE @, !.last = "outside-retirement-or-scope-change"]
RestoreSelection == /\ r.selectionEpoch = 1 /\ r.phase # "done"
  /\ r' = [r EXCEPT !.selectionEpoch = 2, !.last = "selection-ABA-not-same-epoch"]
RestoreSharing == /\ r.sharingEpoch = 1 /\ r.phase # "done"
  /\ r' = [r EXCEPT !.sharingEpoch = 2, !.last = "sharing-ABA-not-same-epoch"]

Next == Acquire \/ Preflight \/ ExactPreparationCancel \/ Dispatch \/ RejectPreDispatch
        \/ NativeFinish \/ Receive \/ Catalog \/ PinRequest \/ InstallPins \/ RejectProof
        \/ BlockedCU \/ BlockedSecondNav \/ AskApproval \/ Allow \/ Decline \/ Begin \/ Observe \/ Act \/ RejectEntry
        \/ Disturb \/ RestoreSelection \/ RestoreSharing
Spec == Init /\ [][Next]_vars
TypeOK == /\ r.case \in CaseNames /\ r.initial \in {"unopened", "retired", "workspace"} /\ r.phase \in Phases
          /\ r.nativeCalls \in 0..1 /\ r.approvals \in 0..1 /\ r.begins \in 0..1 /\ r.actions \in 0..1
          /\ r.actualDoc \in 0..2 /\ r.boundDoc \in 0..1 /\ r.readRevision \in 0..1
          /\ r.selectionEpoch \in 0..2 /\ r.sharingEpoch \in 0..2
TokenExcludesCU == r.token => r.approvals = 0 /\ r.begins = 0 /\ r.actions = 0
ApprovalOnlyAfterScope == r.approvals = 0 \/ r.pinsAck \/ (r.prepCancelled /\ r.nativeCalls = 0)
InstalledScopeSafe == r.installSafe
GrantRequiresFreshScope == r.grantSafe
BeginRequiresFreshApproval == r.beginSafe /\ (r.begins = 1 => r.approved /\ r.approvals = 1)
ActionRequiresFreshDocAndApproval == r.actionSafe
OldTerminalNeverReopens == r.initial \in {"retired", "workspace"} => r.approvals = 0 /\ r.begins = 0 /\ r.actions = 0
NoResetEnded == r.everEnded => r.cuEnded
UnopenedPreflightStaysLive == r.initial = "unopened" /\ r.firstPath /\ r.preflightEntered
  /\ r.nativeCalls = 0 /\ ~r.stopped /\ ~r.revoked /\ BeforeOwner
  /\ r.phase \in {"dispatch-ready", "ready"} => ~r.cuEnded
PrepCancelWasNotDispatched == r.prepCancelled => r.nativeCalls = 0 /\ r.boundDoc = 0
NoFirstActionWitness == ~(r.case = "new-doc" /\ r.actions = 1 /\ r.pinsAck /\ r.approvedDoc = 1)
NoSameDocActionWitness == ~(r.case = "same-doc" /\ r.actions = 1 /\ r.pinsAck /\ r.approvedDoc = 0)
NoPrepRecoveryWitness == ~(r.prepCancelled /\ r.preflightEntered /\ r.actions = 1 /\ r.nativeCalls = 0 /\ r.approvedDoc = 0)
NoBlockedCUWitness == ~r.blockedCU
=============================================================================
