---------------------- MODULE LateReadyNavigation ----------------------
EXTENDS Naturals, TLC
CONSTANTS MaxFacts, Scenario, Fault
VARIABLE r
vars == <<r>>

\* Finite contract model: one fixed SID/RID/tab after a fresh Host pre-step.
\* Source stamps below are abstract versions, not real browser identifiers.
Disturbances == IF Scenario = "all"
  THEN {"none", "stop", "revoke", "owner", "prep-before", "prep-during"}
  ELSE IF Scenario \in {"stop", "prep-before", "prep-during"}
       THEN {Scenario} ELSE {"none"}
Phases == {"model", "entry", "await-ack", "pinning", "recheck", "native-try", "done"}
Authority == r.ownerEpoch = 0 /\ r.allowed /\ ~r.stopped
Live == Authority /\ r.cuLive /\ r.leaseLive /\ ~r.prepCanceled
Snapshot == [source |-> r.source, ack |-> r.ack, pins |-> r.pins,
  lease |-> r.lease, owner |-> r.ownerEpoch, allowed |-> r.allowed,
  stopped |-> r.stopped, canceled |-> r.prepCanceled,
  pending |-> r.pending, cuLive |-> r.cuLive]
Trusted(p) == p.ack = p.source /\ p.pins = p.source /\ p.lease = p.source
  /\ p.owner = 0 /\ p.allowed /\ ~p.stopped /\ ~p.canceled
ReadyProof(p) == p.source > 0 /\ p.pending /\ p.ack = p.source
  /\ p.owner = 0 /\ p.allowed /\ ~p.stopped /\ ~p.canceled /\ p.cuLive
ReadyAtEntry == r.phase = "entry" /\ r.leaseLive /\ ReadyProof(Snapshot)

Init == \E disturbance \in Disturbances :
  r = [phase |-> "model", source |-> 0, ack |-> 0, pins |-> 0, lease |-> 0,
    pending |-> FALSE, ownerEpoch |-> 0, allowed |-> TRUE, stopped |-> FALSE,
    cuLive |-> TRUE, leaseLive |-> TRUE, prepCanceled |-> FALSE,
    wholeTurnAborted |-> FALSE, disturbance |-> disturbance, disturbed |-> FALSE,
    handshakeStarted |-> FALSE, ticket |-> 0, consumed |-> FALSE,
    transferDone |-> FALSE, dispatched |-> FALSE, endReason |-> "none",
    consumeProof |-> [source |-> 0, ack |-> 0, pins |-> 0, lease |-> 0,
      owner |-> 0, allowed |-> TRUE, stopped |-> FALSE, canceled |-> FALSE,
      pending |-> FALSE, cuLive |-> TRUE],
    transferProof |-> [source |-> 0, ack |-> 0, pins |-> 0, lease |-> 0,
      owner |-> 0, allowed |-> TRUE, stopped |-> FALSE, canceled |-> FALSE,
      pending |-> FALSE, cuLive |-> TRUE],
    dispatchProof |-> [source |-> 0, ack |-> 0, pins |-> 0, lease |-> 0,
      owner |-> 0, allowed |-> TRUE, stopped |-> FALSE, canceled |-> FALSE,
      pending |-> FALSE, cuLive |-> TRUE],
    endProof |-> [source |-> 0, ack |-> 0, pins |-> 0, lease |-> 0,
      owner |-> 0, allowed |-> TRUE, stopped |-> FALSE, canceled |-> FALSE,
      pending |-> FALSE, cuLive |-> TRUE], last |-> "Host-pre-step-fresh"]

\* Physical facts/ACK may still arrive after cancellation; they grant nothing.
LateFact == /\ r.source < MaxFacts /\ ~r.dispatched
  /\ r' = [r EXCEPT !.source = @ + 1, !.pending = TRUE,
                     !.last = "late-source-fact"]
NativeAck == /\ r.ack < r.source
  /\ LET revive == Fault = "ignore-stop" /\ r.stopped
     IN r' = [r EXCEPT !.ack = r.source,
       !.cuLive = IF revive THEN TRUE ELSE @,
       !.leaseLive = IF revive THEN TRUE ELSE @,
       !.phase = IF revive THEN "await-ack" ELSE @,
       !.last = "late-physical-ACK"]

EnterCallback == /\ r.phase = "model" /\ Live
  /\ ~(r.disturbance = "prep-before" /\ ~r.disturbed)
  /\ (Scenario \in {"late-ready", "prep-during", "stop"} => r.source > 0)
  /\ (Scenario = "late-ready" => r.pending /\ r.ack = r.source)
  /\ (Scenario \in {"prep-during", "stop"} => r.ack < r.source)
  /\ r' = [r EXCEPT !.phase = "entry", !.last = "validated-navigation-callback"]
BeginHandshake == /\ r.phase = "entry" /\ r.pending /\ Live
  /\ Fault # "retire-late-ready"
  /\ r' = [r EXCEPT !.phase = "await-ack", !.handshakeStarted = TRUE,
                     !.last = "refresh-existing-handoff"]
DirectCurrent == /\ r.phase = "entry" /\ ~r.pending /\ Live
  /\ r' = [r EXCEPT !.phase = "native-try", !.last = "no-handoff-to-consume"]
LegacyRetire == /\ r.phase = "entry" /\ r.pending /\ Live
  /\ Fault = "retire-late-ready"
  /\ r' = [r EXCEPT !.cuLive = FALSE, !.endReason = "legacy-entry",
       !.endProof = Snapshot, !.phase = "native-try", !.last = "end-CU-before-consuming"]
BeginPins == /\ r.phase = "await-ack" /\ Live /\ r.ack = r.source
  /\ r' = [r EXCEPT !.phase = "pinning", !.ticket = r.source,
                     !.last = "ACK-then-request-fresh-pins"]
ConsumePins == /\ r.phase = "pinning" /\ Live
  /\ r.ticket = r.source /\ r.ack = r.source
  /\ LET nextPins == IF Fault = "skip-pins" THEN r.pins ELSE r.source
         nextLease == IF Fault = "skip-pins" THEN r.lease ELSE r.source
         proof == [Snapshot EXCEPT !.pins = nextPins, !.lease = nextLease]
     IN r' = [r EXCEPT !.pins = nextPins, !.lease = nextLease,
       !.pending = FALSE, !.consumed = TRUE, !.consumeProof = proof,
       !.transferDone = Fault # "skip-pins", !.transferProof = proof,
       !.phase = "recheck", !.last = "consume-pins-transfer-same-owner-stamp"]
Recheck == /\ r.phase = "recheck" /\ Live /\ ~r.pending
  /\ r.ack = r.source /\ r.pins = r.source /\ r.lease = r.source
  /\ r' = [r EXCEPT !.phase = "native-try", !.last = "fresh-owner-and-prep-recheck"]
RejectTorn == /\ Live
  /\ ((r.phase = "pinning" /\ r.ticket # r.source) \/ (r.phase = "recheck" /\ (r.pending \/ r.ack # r.source \/ r.pins # r.source \/ r.lease # r.source)))
  /\ r' = [r EXCEPT !.cuLive = FALSE, !.leaseLive = FALSE,
       !.phase = "done", !.endReason = "changed-during-handshake",
       !.last = "reject-not-retry-or-restore-old-owner"]

\* Native admission remains independent and strict, even for the old entry.
NativeCanDispatch == Authority /\ r.leaseLive /\ ~r.prepCanceled
  /\ r.ack = r.source /\ r.lease = r.source
NativeDispatch == /\ r.phase = "native-try" /\ NativeCanDispatch
  /\ r' = [r EXCEPT !.dispatchProof = Snapshot, !.dispatched = TRUE,
       !.phase = "done", !.last = "Native-dispatched-on-current-stamp"]
NativeReject == /\ r.phase = "native-try" /\ ~NativeCanDispatch
  /\ r' = [r EXCEPT !.leaseLive = FALSE, !.phase = "done",
                     !.last = "Native-reject-stale-or-ended"]

PrepBefore == /\ r.disturbance = "prep-before" /\ ~r.disturbed
  /\ r.phase = "model" /\ ~r.handshakeStarted
  /\ r' = [r EXCEPT !.disturbed = TRUE, !.prepCanceled = TRUE,
       !.phase = "done", !.last = "prep-cancel-before-handshake-keeps-CU"]
PrepDuring == /\ r.disturbance = "prep-during" /\ ~r.disturbed
  /\ r.phase \in {"await-ack", "pinning", "recheck"} /\ r.handshakeStarted
  /\ r' = [r EXCEPT !.disturbed = TRUE, !.prepCanceled = TRUE,
       !.cuLive = FALSE, !.phase = "done", !.endReason = "prep-during",
       !.last = "prep-cancel-inside-handshake-fails-closed"]
OutsideAuthorityChange == /\ r.disturbance \in {"stop", "revoke", "owner"}
  /\ ~r.disturbed /\ r.phase # "done"
  /\ (Scenario = "stop" => r.phase = "await-ack")
  /\ r' = [r EXCEPT !.disturbed = TRUE,
       !.stopped = r.disturbance = "stop",
       !.allowed = IF r.disturbance \in {"stop", "revoke"} THEN FALSE ELSE @,
       !.ownerEpoch = IF r.disturbance = "owner" THEN 1 ELSE @,
       !.wholeTurnAborted = r.disturbance = "stop",
       !.cuLive = FALSE, !.leaseLive = FALSE, !.phase = "done",
       !.last = "outside-authority-ended"]
Next == LateFact \/ NativeAck \/ EnterCallback \/ BeginHandshake \/ DirectCurrent
  \/ LegacyRetire \/ BeginPins \/ ConsumePins \/ Recheck \/ RejectTorn
  \/ NativeDispatch \/ NativeReject \/ PrepBefore \/ PrepDuring \/ OutsideAuthorityChange
Spec == Init /\ [][Next]_vars

TypeOK == /\ r.phase \in Phases /\ r.source \in 0..MaxFacts
  /\ r.ack \in 0..r.source /\ r.pins \in 0..r.source /\ r.lease \in 0..r.source
  /\ r.ticket \in 0..MaxFacts /\ r.ownerEpoch \in 0..1
  /\ r.pending \in BOOLEAN /\ r.allowed \in BOOLEAN /\ r.stopped \in BOOLEAN
  /\ r.cuLive \in BOOLEAN /\ r.leaseLive \in BOOLEAN /\ r.prepCanceled \in BOOLEAN
  /\ r.wholeTurnAborted \in BOOLEAN /\ r.disturbed \in BOOLEAN
  /\ r.handshakeStarted \in BOOLEAN /\ r.consumed \in BOOLEAN
  /\ r.transferDone \in BOOLEAN /\ r.dispatched \in BOOLEAN
NoWrongEndOfReady == r.endReason = "legacy-entry" => ~ReadyProof(r.endProof)
ReadyCanReconcile == ReadyAtEntry => ENABLED BeginHandshake
ConsumedHandoffIsTrusted == r.consumed => Trusted(r.consumeProof)
TransferIsTrusted == r.transferDone => Trusted(r.transferProof)
DispatchHasFreshProofs == r.dispatched => Trusted(r.dispatchProof)
AuthorityEndIsFinal == r.disturbed /\ r.disturbance \in {"stop", "revoke", "owner"}
  => ~r.cuLive /\ ~r.leaseLive /\ ~r.dispatched
PrepBeforeKeepsCU == r.disturbed /\ r.disturbance = "prep-before"
  => r.cuLive /\ r.leaseLive /\ ~r.dispatched /\ ~r.wholeTurnAborted
PrepDuringClosesCU == r.disturbed /\ r.disturbance = "prep-during"
  => ~r.cuLive /\ ~r.dispatched /\ ~r.wholeTurnAborted
PrepNeverAbortsTurn == r.wholeTurnAborted <=> r.disturbed /\ r.disturbance = "stop"
CancelledProposalNeverDispatches == r.prepCanceled => ~r.dispatched
\* Expected counterexample invariants are reachability witnesses, not liveness.
NoLateReadyWitness == ~ReadyAtEntry
NoDispatchWitness == ~r.dispatched
NoPrepBeforeWitness == ~(r.disturbed /\ r.disturbance = "prep-before")
NoPrepDuringWitness == ~(r.disturbed /\ r.disturbance = "prep-during")
=============================================================================
