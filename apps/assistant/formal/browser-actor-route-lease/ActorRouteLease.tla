------------------------- MODULE ActorRouteLease -------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>

\* Contract supplement to BrowserCuNavigationHandoff, not source equivalence.
\* One unused exact SID/RID lease, one physical document, one route and at
\* most one outside authority change. Actor states are existing task facts.
Timings == IF Scenario = "all" THEN {"sync", "delayed", "observe-only"}
           ELSE {Scenario}
Kinds == IF Scenario = "all" THEN {"same", "history", "new-document", "cross"}
         ELSE {"same"}
Disturbances == IF Scenario = "all"
  THEN {"none", "stop", "revoke", "owner", "user-takeover", "foreign-document"}
  ELSE {"none"}
Authority == r.ownerEpoch = 0 /\ r.permissionEpoch = 0 /\ r.permissionAllowed
             /\ ~r.stopped /\ ~r.userYield /\ r.physicalDoc = 0
ExecutionScope == r.actor \in {"Acting", "Reflecting"} /\ r.controlledTab
RouteTruth == r.routeKind = "same" /\ Authority /\ ExecutionScope

Init == \E timing \in Timings, kind \in Kinds, gesture \in BOOLEAN,
           disturbance \in Disturbances :
  r = [timing |-> timing, routeKind |-> kind, gesture |-> gesture,
       disturbance |-> disturbance, disturbed |-> FALSE, restored |-> FALSE,
       phase |-> IF timing = "observe-only" THEN "route-ready" ELSE "created",
       actor |-> "Created", controlledTab |-> FALSE,
       ownerEpoch |-> 0, permissionEpoch |-> 0, permissionAllowed |-> TRUE,
       stopped |-> FALSE, userYield |-> FALSE, physicalDoc |-> 0,
       slotLive |-> TRUE, everEnded |-> FALSE,
       routeStarted |-> FALSE, committed |-> FALSE,
       eligibleAtStart |-> FALSE, retained |-> FALSE,
       retentionActor |-> "Created", retentionControlled |-> FALSE,
       handoff |-> FALSE, inputAck |-> FALSE, pinIssued |-> FALSE,
       sourceVersion |-> 0, scopeSafe |-> TRUE, observed |-> FALSE,
       inputCount |-> 0, inputSafe |-> TRUE, last |-> "init"]

StartActor == /\ r.phase = "created" /\ Authority
  /\ r' = [r EXCEPT !.actor = "Acting", !.controlledTab = TRUE,
       !.phase = IF r.timing = "sync" THEN "action-live" ELSE "actor-finishing",
       !.last = "real-Actor-Act-entry"]
FinishBeforeRoute == /\ r.phase = "actor-finishing"
  /\ r' = [r EXCEPT !.actor = "Reflecting", !.phase = "old-observation",
                    !.last = "PerformActions-settled"]
ObserveOld == /\ r.phase = "old-observation"
  /\ r' = [r EXCEPT !.phase = "route-ready", !.last = "old-URL-observation-returned"]
StartRoute == /\ r.phase \in {"route-ready", "action-live"}
  /\ LET keep == (RouteTruth \/ (Fault = "created-is-execution" /\ Authority
                               /\ r.routeKind = "same"))
                 /\ ~(Fault = "old-unused-end" /\ r.timing = "delayed")
                 /\ ~(Fault = "gesture-means-user" /\ r.gesture)
     IN r' = [r EXCEPT !.routeStarted = TRUE, !.eligibleAtStart = RouteTruth,
          !.retained = keep, !.retentionActor = r.actor,
          !.retentionControlled = r.controlledTab,
          !.slotLive = @ /\ keep, !.everEnded = @ \/ ~keep,
          !.phase = "route-started", !.last = "same-document-DidStart"]
\* A physical commit may occur after End/Stop. It does not restore authority.
CommitRoute == /\ r.phase = "route-started"
  /\ r' = [r EXCEPT !.committed = TRUE,
       !.physicalDoc = IF r.routeKind \in {"new-document", "cross"} THEN 1 ELSE @,
       !.handoff = r.retained /\ RouteTruth /\ r.slotLive,
       !.slotLive = IF Fault = "revive-slot" /\ r.retained THEN TRUE ELSE @,
       !.phase = "committed", !.last = "trusted-physical-commit"]
FinishAfterRoute == /\ r.phase = "committed" /\ r.actor = "Acting"
  /\ r' = [r EXCEPT !.actor = "Reflecting", !.last = "PerformActions-after-commit"]
Ack == /\ r.phase = "committed" /\ r.actor # "Acting"
  /\ r' = [r EXCEPT !.inputAck = TRUE, !.phase = "acked",
                    !.last = "real-old-input-ACK"]
Pin == /\ r.phase = "acked"
           \/ (r.phase = "committed" /\ Fault = "skip-ack" /\ r.actor # "Acting")
  /\ ((Authority /\ r.slotLive /\ r.handoff)
       \/ (Fault = "ignore-late-owner" /\ r.eligibleAtStart /\ r.retained))
  /\ r' = [r EXCEPT !.pinIssued = TRUE, !.sourceVersion = 1,
       !.scopeSafe = Authority /\ r.slotLive /\ r.handoff /\ r.inputAck,
       !.phase = "pinned", !.last = "fresh-exact-pins"]
ObserveFresh == /\ r.phase = "pinned" /\ Authority /\ r.slotLive
  /\ r' = [r EXCEPT !.observed = TRUE, !.phase = "observed",
                    !.last = "fresh-new-ref"]
Input == /\ r.phase = "observed"
            \/ (r.phase = "pinned" /\ Fault = "old-ref")
  /\ Authority /\ r.slotLive /\ r.pinIssued /\ r.inputCount = 0
  /\ r' = [r EXCEPT !.inputCount = 1,
       !.inputSafe = r.inputAck /\ r.scopeSafe /\ r.observed,
       !.phase = "done", !.last = "explicit-next-action-on-new-scope"]

\* Stop/revoke/user takeover/foreign owner are explicit facts, never inferred
\* from gesture alone. Restoration changes visible values, not old epochs.
Disturb == /\ ~r.disturbed /\ r.disturbance # "none"
  /\ r' = [r EXCEPT !.disturbed = TRUE, !.slotLive = FALSE, !.everEnded = TRUE,
       !.ownerEpoch = 1,
       !.permissionEpoch = IF r.disturbance = "revoke" THEN 1 ELSE @,
       !.permissionAllowed = @ /\ r.disturbance # "revoke",
       !.stopped = @ \/ r.disturbance = "stop",
       !.userYield = @ \/ r.disturbance = "user-takeover",
       !.physicalDoc = IF r.disturbance = "foreign-document" THEN 1 ELSE @,
       !.last = "outside-authority-ended"]
RestoreVisible == /\ r.disturbed /\ ~r.restored
  /\ r' = [r EXCEPT !.restored = TRUE, !.permissionAllowed = TRUE,
                    !.last = "visible-restore-does-not-restore-epoch"]

Next == StartActor \/ FinishBeforeRoute \/ ObserveOld \/ StartRoute
        \/ CommitRoute \/ FinishAfterRoute \/ Ack \/ Pin \/ ObserveFresh
        \/ Input \/ Disturb \/ RestoreVisible
Spec == Init /\ [][Next]_vars

TypeOK == /\ r.actor \in {"Created", "Acting", "Reflecting"}
          /\ r.phase \in {"created", "action-live", "actor-finishing", "old-observation",
                           "route-ready", "route-started", "committed", "acked",
                           "pinned", "observed", "done"}
          /\ r.ownerEpoch \in 0..1 /\ r.permissionEpoch \in 0..1
          /\ r.physicalDoc \in 0..1 /\ r.sourceVersion \in 0..1 /\ r.inputCount \in 0..1
          /\ \A key \in {"gesture", "disturbed", "restored", "controlledTab", "permissionAllowed",
                          "stopped", "userYield", "slotLive", "everEnded", "routeStarted",
                          "committed", "eligibleAtStart", "retained", "retentionControlled",
                          "handoff", "inputAck", "pinIssued", "scopeSafe", "observed", "inputSafe"} :
                  r[key] \in BOOLEAN
TerminalSlotNeverRevives == r.everEnded => ~r.slotLive
NoPrematureLeaseEnd == r.eligibleAtStart /\ Authority => r.slotLive
CreatedIsNotExecution == r.retained =>
  r.retentionActor \in {"Acting", "Reflecting"} /\ r.retentionControlled
NoScopeWithoutAck == r.pinIssued => r.inputAck
InstalledScopeWasOwned == r.pinIssued => r.scopeSafe
FreshObservationBeforeInput == r.inputCount = 1 => r.inputSafe
NoForeignRouteHandoff == r.handoff => r.routeKind = "same"
NoDelayedSuccessWitness == ~(r.timing = "delayed" /\ r.gesture /\ r.inputCount = 1)
NoSyncSuccessWitness == ~(r.timing = "sync" /\ r.gesture /\ r.inputCount = 1)
=============================================================================
