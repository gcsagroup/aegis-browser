------------------------ MODULE BrowserNavigationLease ------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Scenario, Fault
VARIABLE s
vars == <<s>>

QueueCase == Scenario = "queue"
BindCase == Scenario = "admission"
ManualCase == Scenario \in {"manual", "manual-pre", "manual-post"}
HandoffCase == Scenario \in {"handoff", "handoff-stable"}
StableHandoff == Scenario = "handoff-stable"
BackgroundCase == Scenario = "background"
MainRID == IF QueueCase THEN "r2" ELSE "r1"
Phases == {"catalog", "binding", "reply", "admit", "finalize", "ready",
           "queue", "queue-gap", "queue-check", "outcome", "handoff-check",
           "offered", "activation-ready", "activation-pending", "activation-done", "cleanup", "done"}
Modes == IF BackgroundCase THEN {"background"} ELSE {"current", "new"}
Placements == IF Scenario = "manual-pre" THEN {"pre"}
              ELSE IF Scenario = "manual-post" THEN {"post"}
              ELSE IF ManualCase THEN {"pre", "post"} ELSE {"none"}
Events == IF Scenario = "lifecycle" THEN {"cu-end", "stop", "revoke", "claim", "owner"}
          ELSE IF Scenario \in {"handoff", "navigation"} THEN {"none", "stop", "revoke", "claim", "owner"}
          ELSE {"none"}
Acks == IF StableHandoff \/ BindCase \/ ManualCase THEN {"confirmed"}
        ELSE {"confirmed", "unknown"}

Init ==
  \E mode \in Modes, placement \in Placements,
      admission \in (IF BindCase THEN {"accepted", "rejected", "accepted-ack-lost"} ELSE {"accepted"}),
      cancel \in (IF BindCase THEN {"none", "before-native", "after-native"} ELSE {"none"}),
      event \in Events, queue \in (IF QueueCase THEN {"pending", "steer", "remove"} ELSE {"none"}),
      ack \in Acks, proof \in (IF Scenario = "handoff" THEN BOOLEAN ELSE {TRUE}),
      budget \in (IF Scenario = "handoff" THEN BOOLEAN ELSE {FALSE}),
      owner \in (IF BindCase THEN BOOLEAN ELSE {TRUE}) :
    s = [phase |-> "catalog", mode |-> mode, placement |-> placement,
         admission |-> admission, cancelAt |-> cancel, event |-> event,
         queueKind |-> queue, stopMode |-> ack,
         catalogEpoch |-> 0, epoch |-> 0, manualPhase |-> 0,
         active |-> "anchor", expectedActive |-> "anchor", sourceAnchor |-> "anchor",
         boundEpoch |-> 0, allocated |-> FALSE, bindSuccess |-> FALSE,
         installed |-> FALSE, bindFreshWitness |-> TRUE, replyFreshWitness |-> TRUE,
         cancelIssued |-> FALSE, cancelObserved |-> FALSE,
         admitted |-> FALSE, clientAck |-> FALSE, finalized |-> FALSE,
         ownerLive |-> owner, stopObserved |-> FALSE, revokeObserved |-> FALSE,
         claimedRID |-> "r1", oldLeaseLive |-> QueueCase,
         eventObserved |-> FALSE, cuStopped |-> FALSE, cuAck |-> "none",
         budgetClosed |-> budget, proofExact |-> proof,
         slotOffered |-> FALSE, slotConsumed |-> FALSE, picked |-> "none",
         created |-> 0, navCalls |-> 0, activateCalls |-> 0, dispatches |-> 0,
         dispatchFreshWitness |-> TRUE, exactHandoffWitness |-> TRUE,
         target |-> "none", finishKind |-> "none", commit |-> FALSE,
         commitWitness |-> TRUE, shown |-> FALSE, shownWitness |-> TRUE,
         readAuthority |-> FALSE, cuAuthority |-> FALSE,
         queuePresent |-> FALSE, reinserted |-> FALSE,
         ended |-> FALSE, repeatedEnd |-> FALSE, lastEvent |-> "init"]

OwnerFresh == s.ownerLive /\ ~s.stopObserved /\ ~s.revokeObserved
              /\ s.claimedRID = MainRID
EpochFresh == s.epoch = s.boundEpoch /\ s.active = s.expectedActive
ActualDispatchFresh == s.allocated /\ s.installed /\ s.admitted
                       /\ OwnerFresh /\ EpochFresh
DispatchAllowed == s.allocated /\ s.installed /\ s.admitted
                   /\ (OwnerFresh \/ Fault = "ignore-retirement")
                   /\ (EpochFresh \/ Fault = "ignore-bound-epoch")
PreBindFresh == s.ownerLive /\ s.active = "anchor" /\ s.epoch = s.catalogEpoch
               /\ ~s.cancelObserved
ReplyFresh == s.ownerLive /\ s.epoch = s.boundEpoch /\ s.active = s.expectedActive
              /\ ~s.cancelIssued /\ ~s.cancelObserved
NeedsManualCycle == ManualCase /\ s.placement = "post"
ReadyToAttempt == (~NeedsManualCycle \/ s.manualPhase = 2)
                  /\ (Scenario # "lifecycle" \/ s.eventObserved)

BeginBind ==
  /\ s.phase = "catalog"
  /\ (~(ManualCase /\ s.placement = "pre") \/ s.manualPhase = 2)
  /\ s' = [s EXCEPT !.phase = "binding", !.lastEvent = "bind-request"]

\* The RPC's cancellation request and Native observing it are independent.
IssueBindCancel ==
  /\ ~s.cancelIssued
  /\ ((s.cancelAt = "before-native" /\ s.phase = "binding")
      \/ (s.cancelAt = "after-native" /\ s.phase = "reply"))
  /\ s' = [s EXCEPT !.cancelIssued = TRUE, !.lastEvent = "bind-cancel-issued"]
ObserveBindCancel ==
  /\ s.cancelIssued /\ ~s.cancelObserved
  /\ s.phase \in {"binding", "reply", "cleanup"}
  /\ s' = [s EXCEPT !.cancelObserved = TRUE, !.allocated = FALSE,
                    !.lastEvent = "native-observed-bind-cancel"]
NativeBind ==
  /\ s.phase = "binding"
  /\ (s.cancelAt # "before-native" \/ s.cancelIssued)
  /\ LET allowed == PreBindFresh \/ (Fault = "ignore-catalog-epoch"
                                      /\ s.ownerLive /\ s.active = "anchor" /\ ~s.cancelObserved)
     IN s' = [s EXCEPT !.phase = "reply", !.allocated = allowed,
               !.bindSuccess = allowed, !.boundEpoch = s.epoch,
               !.bindFreshWitness = (~allowed \/ PreBindFresh), !.lastEvent = "native-bind"]
HostBindReply ==
  /\ s.phase = "reply"
  /\ (s.cancelAt # "after-native" \/ s.cancelIssued)
  /\ LET install == s.bindSuccess /\ (ReplyFresh \/ Fault = "install-late-bind")
     IN s' = [s EXCEPT !.installed = install,
               !.replyFreshWitness = (~install \/ ReplyFresh),
               !.phase = IF install THEN "admit" ELSE "cleanup", !.lastEvent = "host-bind-reply"]
AdmitPrompt ==
  /\ s.phase = "admit"
  /\ s' = [s EXCEPT !.admitted = s.admission # "rejected",
           !.clientAck = s.admission = "accepted", !.phase = "finalize",
           !.lastEvent = "official-admission-query"]
FinalizeAdmission ==
  /\ s.phase = "finalize"
  /\ s' = [s EXCEPT !.finalized = TRUE,
           !.allocated = IF Fault = "end-after-http-loss" /\ s.admitted /\ ~s.clientAck
                         THEN FALSE ELSE @,
           !.phase = IF s.admitted THEN (IF QueueCase THEN "queue" ELSE "ready")
                     ELSE IF Fault = "skip-admission-cleanup" THEN "done" ELSE "cleanup",
           !.queuePresent = QueueCase /\ s.admitted, !.lastEvent = "admission-finally"]

ManualAway ==
  /\ ManualCase /\ s.manualPhase = 0
  /\ ((s.placement = "pre" /\ s.phase = "catalog")
      \/ (s.placement = "post" /\ s.phase \in {"reply", "ready"}))
  /\ s' = [s EXCEPT !.epoch = 1, !.manualPhase = 1, !.active = "other", !.lastEvent = "manual-away"]
ManualBack ==
  /\ ManualCase /\ s.manualPhase = 1 /\ s.phase # "done"
  /\ s' = [s EXCEPT !.epoch = 2, !.manualPhase = 2, !.active = "anchor", !.lastEvent = "manual-back-same-sid"]

\* A normal CU end is not a navigation revocation. Other events denote an
\* actual observation of Stop/revoke/claim/owner loss, not merely a sent request.
ObserveLifecycle ==
  /\ ~s.eventObserved /\ s.event # "none"
  /\ s.phase \in {"ready", "outcome", "handoff-check", "offered", "activation-ready", "activation-pending"}
  /\ s' = [s EXCEPT !.eventObserved = TRUE,
       !.ownerLive = IF s.event = "owner" THEN FALSE ELSE @,
       !.stopObserved = IF s.event = "stop" THEN TRUE ELSE @,
       !.revokeObserved = IF s.event = "revoke" THEN TRUE ELSE @,
       !.claimedRID = IF s.event = "claim" THEN "r2" ELSE @,
       !.cuStopped = IF s.event = "cu-end" THEN TRUE ELSE @,
       !.cuAck = IF s.event = "cu-end" THEN "confirmed" ELSE @,
       !.allocated = IF s.event = "cu-end" /\ Fault = "cu-end-retires-nav" THEN FALSE ELSE @,
       !.lastEvent = IF s.event = "cu-end" THEN "normal-cu-end" ELSE "observed-retirement"]
StopCU ==
  /\ s.phase \in {"ready", "handoff-check"} /\ ~s.cuStopped
  /\ (Scenario # "lifecycle" \/ s.eventObserved)
  /\ s' = [s EXCEPT !.cuStopped = TRUE, !.cuAck = s.stopMode, !.lastEvent = "exact-cu-stop-result"]

\* Sync remove/reinsert executes before the command-stack microtask check.
QueueDiscard ==
  /\ QueueCase /\ s.phase = "queue" /\ s.queueKind # "pending" /\ ~s.reinserted
  /\ s' = [s EXCEPT !.queuePresent = FALSE,
        !.allocated = IF s.queueKind = "steer" /\ Fault = "eager-discard-end" THEN FALSE ELSE @,
        !.phase = IF s.queueKind = "steer" THEN "queue-gap" ELSE "queue-check",
        !.lastEvent = "synchronous-discard"]
QueueReinsert ==
  /\ s.phase = "queue-gap"
  /\ s' = [s EXCEPT !.queuePresent = TRUE, !.reinserted = TRUE,
                    !.phase = "queue-check", !.lastEvent = "same-rid-reinsert"]
QueueMicrotask ==
  /\ s.phase = "queue-check"
  /\ s' = [s EXCEPT !.phase = IF s.queuePresent \/ s.claimedRID = MainRID THEN "queue" ELSE "cleanup",
                    !.lastEvent = "post-command-queue-check"]
ClaimQueued ==
  /\ QueueCase /\ s.phase = "queue" /\ s.queuePresent
  /\ (s.queueKind = "pending" \/ s.reinserted)
  /\ s' = [s EXCEPT !.claimedRID = MainRID, !.oldLeaseLive = FALSE,
                    !.queuePresent = FALSE, !.phase = "ready", !.lastEvent = "official-claim"]

PrimaryNavigate ==
  /\ s.phase = "ready" /\ ~HandoffCase /\ ~BackgroundCase /\ ReadyToAttempt
  /\ s.cuStopped /\ s.cuAck = "confirmed" /\ DispatchAllowed
  /\ LET new == s.mode = "new" \/ Fault = "default-opens-new"
         target == IF new THEN "child" ELSE "anchor"
     IN \E select \in BOOLEAN :
       s' = [s EXCEPT !.target = target, !.created = IF new THEN 1 ELSE 0,
          !.navCalls = 1, !.dispatches = @ + 1,
          !.dispatchFreshWitness = ActualDispatchFresh,
          !.active = IF new /\ select THEN "child" ELSE "anchor",
          !.expectedActive = IF new /\ select THEN "child" ELSE "anchor",
          !.phase = "outcome", !.lastEvent = "primary-navigation"]
NavigationOutcome ==
  /\ s.phase = "outcome"
  /\ \E finish \in {"owned-commit", "foreign-id", "error-page", "not-committed"} :
      LET current == ActualDispatchFresh
          committed == (finish = "owned-commit" /\ current) \/ Fault = "commit-from-url"
          shown == (s.active = s.target /\ current)
                   \/ (Fault = "commit-implies-shown" /\ committed)
      IN s' = [s EXCEPT !.finishKind = finish, !.commit = committed,
            !.commitWitness = (~committed \/ (finish = "owned-commit" /\ current)),
            !.shown = shown, !.shownWitness = (~shown \/ (s.active = s.target /\ current)),
            !.phase = "cleanup", !.lastEvent = "independent-native-outcome"]
CreateBackground ==
  /\ BackgroundCase /\ s.phase = "ready" /\ s.cuStopped
  /\ s' = [s EXCEPT !.created = 1,
       !.active = IF Fault = "background-auto-select" THEN "child" ELSE @,
       !.phase = "cleanup", !.lastEvent = "external-background-created"]
RejectPrimary ==
  /\ s.phase = "ready" /\ ~HandoffCase /\ ~BackgroundCase /\ ReadyToAttempt
  /\ s.cuStopped /\ (~DispatchAllowed \/ s.cuAck # "confirmed")
  /\ s' = [s EXCEPT !.phase = "cleanup", !.lastEvent = "rejected-before-dispatch"]

CreateUnknownSlot ==
  /\ HandoffCase /\ s.phase = "ready"
  /\ s' = [s EXCEPT !.created = 1, !.phase = "handoff-check",
                    !.cuStopped = FALSE, !.cuAck = "none", !.lastEvent = "old-cu-unknown-created"]
CloseBudget ==
  /\ HandoffCase /\ ~StableHandoff /\ ~s.budgetClosed
  /\ s.phase \in {"handoff-check", "offered", "activation-ready"}
  /\ s' = [s EXCEPT !.budgetClosed = TRUE, !.lastEvent = "budget-closing"]
HandoffEligible == ActualDispatchFresh /\ s.cuAck = "confirmed"
                   /\ s.proofExact /\ ~s.budgetClosed
OfferHandoff ==
  /\ s.phase = "handoff-check" /\ s.cuStopped /\ HandoffEligible
  /\ s' = [s EXCEPT !.slotOffered = TRUE, !.phase = "offered", !.lastEvent = "offer-only-activate"]
RejectHandoff ==
  /\ s.phase = "handoff-check" /\ s.cuStopped /\ ~HandoffEligible
  /\ s' = [s EXCEPT !.phase = "cleanup", !.lastEvent = "creation-facts-only"]
PickHandoff ==
  /\ s.phase = "offered"
  /\ \E pick \in (IF StableHandoff THEN {"child"} ELSE {"none", "child", "foreign"}) :
       s' = [s EXCEPT !.picked = pick, !.slotConsumed = TRUE,
           !.phase = IF pick = "none" THEN "cleanup" ELSE "activation-ready",
           !.lastEvent = "one-model-opportunity-consumed"]
ActivateHandoff ==
  /\ s.phase = "activation-ready" /\ s.slotConsumed /\ HandoffEligible
  /\ (s.activateCalls = 0 \/ Fault = "repeat-handoff")
  /\ (s.picked = "child" \/ Fault = "foreign-handoff")
  /\ \E select \in (IF StableHandoff THEN {TRUE} ELSE BOOLEAN) :
       s' = [s EXCEPT !.activateCalls = @ + 1, !.dispatches = @ + 1,
          !.dispatchFreshWitness = ActualDispatchFresh,
          !.exactHandoffWitness = s.proofExact /\ s.picked = "child",
          !.target = s.picked,
          !.active = IF select THEN s.picked ELSE @,
          !.expectedActive = IF select THEN s.picked ELSE @,
          !.shown = FALSE, !.shownWitness = TRUE,
          !.navCalls = IF Fault = "new-during-handoff" THEN @ + 1 ELSE @,
          !.created = IF Fault = "new-during-handoff" THEN @ + 1 ELSE @,
          !.phase = "activation-pending", !.lastEvent = "activate-existing-only"]
RejectActivation ==
  /\ s.phase = "activation-ready"
  /\ (~HandoffEligible \/ (s.picked # "child" /\ Fault # "foreign-handoff"))
  /\ s' = [s EXCEPT !.phase = "cleanup", !.lastEvent = "activation-rejected"]
ActivationOutcome ==
  /\ s.phase = "activation-pending"
  /\ LET shown == s.active = s.target /\ ActualDispatchFresh
     IN s' = [s EXCEPT !.shown = shown, !.shownWitness = TRUE,
                        !.phase = "activation-done", !.lastEvent = "activation-callback-rechecked"]
FinishActivation ==
  /\ s.phase = "activation-done"
  /\ s' = [s EXCEPT !.phase = "cleanup", !.lastEvent = "handoff-opportunity-ended"]
RepeatActivation ==
  /\ Fault = "repeat-handoff" /\ s.phase = "activation-done" /\ s.activateCalls < 2
  /\ s' = [s EXCEPT !.phase = "activation-ready", !.lastEvent = "fault-reoffer"]

\* Done denotes observed Native release, not arbitrary crash/HTTP atomicity.
NativeEnd ==
  /\ s.phase = "cleanup"
  /\ s' = [s EXCEPT !.allocated = FALSE, !.installed = FALSE,
                    !.ended = TRUE, !.phase = "done", !.lastEvent = "native-end"]
RepeatEnd ==
  /\ s.phase = "done" /\ ~s.repeatedEnd
  /\ s' = [s EXCEPT !.repeatedEnd = TRUE, !.lastEvent = "idempotent-end"]

Next == BeginBind \/ IssueBindCancel \/ ObserveBindCancel \/ NativeBind \/ HostBindReply
        \/ AdmitPrompt \/ FinalizeAdmission \/ ManualAway \/ ManualBack \/ ObserveLifecycle
        \/ StopCU \/ QueueDiscard \/ QueueReinsert \/ QueueMicrotask \/ ClaimQueued
        \/ PrimaryNavigate \/ NavigationOutcome \/ CreateBackground \/ RejectPrimary
        \/ CreateUnknownSlot \/ CloseBudget \/ OfferHandoff \/ RejectHandoff \/ PickHandoff
        \/ ActivateHandoff \/ RejectActivation \/ ActivationOutcome \/ FinishActivation \/ RepeatActivation
        \/ NativeEnd \/ RepeatEnd
Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Next)

TypeOK == /\ s.phase \in Phases /\ s.epoch \in 0..2 /\ s.boundEpoch \in 0..2
          /\ s.created \in 0..2 /\ s.navCalls \in 0..2 /\ s.activateCalls \in 0..2
          /\ s.dispatches \in 0..3 /\ s.claimedRID \in {"r1", "r2"}
          /\ s.active \in {"anchor", "child", "foreign", "other"}
          /\ s.allocated \in BOOLEAN /\ s.installed \in BOOLEAN /\ s.admitted \in BOOLEAN
BindUsesCatalogEpoch == s.bindFreshWitness
LateBindReplyFenced == s.replyFreshWitness
UnacceptedLeaseReleased == s.phase = "done" /\ ~s.admitted => ~s.allocated
AcceptedLeaseSurvivesLostReply ==
  s.phase = "ready" /\ s.admitted /\ ~s.clientAck /\ OwnerFresh /\ EpochFresh => s.allocated
DispatchOwnedAndCurrent == s.dispatchFreshWitness
NormalCUStopPreservesNavigation == s.lastEvent = "normal-cu-end" => s.allocated
PendingDoesNotEndRunningRID == QueueCase /\ s.claimedRID # MainRID => s.oldLeaseLive
SteerDoesNotLoseLease == QueueCase /\ s.queueKind = "steer"
                        /\ s.phase \in {"queue-gap", "queue-check", "queue"} => s.allocated
DefaultCurrentKeepsAnchor == s.mode = "current" /\ s.navCalls > 0 /\ ~HandoffCase
                            => s.target = "anchor" /\ s.created = 0
BackgroundDoesNotSelect == BackgroundCase => s.active = "anchor"
CommitRequiresOwnedNavigation == s.commitWitness
ShownRequiresActualForeground == s.shownWitness
NavigationGrantsNoReadOrCU == ~s.readAuthority /\ ~s.cuAuthority
HandoffOnlyExactCreated == s.exactHandoffWitness
HandoffAtMostOnce == HandoffCase => s.activateCalls <= 1
NoHandoffNavigateOrNew == HandoffCase => s.navCalls = 0 /\ s.created <= 1
AnchorIsNotRebased == s.sourceAnchor = "anchor"
AllEventuallyReleased == <>(s.phase = "done")
StablePrimaryDispatches == s.event = "none" /\ s.stopMode = "confirmed" => <>(s.navCalls = 1)
StableHandoffDisplays == <>(s.activateCalls = 1 /\ s.shown)
QueueCanContinue == s.queueKind \in {"pending", "steer"} /\ s.stopMode = "confirmed"
                    => <>(s.navCalls = 1)
=============================================================================
