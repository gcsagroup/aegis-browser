---------------------- MODULE NavigationCreationHandoff ----------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>

\* One exact task and one child. Native creates/publishes; the caller receives
\* or loses a tool reply independently. Stop does not close its owning view.
FactCases == IF Scenario = "lost-stop" THEN {"marked"}
             ELSE {"marked", "unmarked", "foreign-rid", "foreign-parent"}
ExactFact == r.fact \in {"marked", "unmarked"}
Published == r.native \in {"published", "no-child"}
Live == r.owner /\ r.recovery /\ r.manual
CreationEvidence == r.native = "published" /\ ExactFact
                    /\ (r.fact = "marked" \/ r.reply = "known")
Eligible == Live /\ CreationEvidence

Init ==
  \E fact \in FactCases :
    r = [fact |-> fact, phase |-> "running", native |-> "starting",
         callerStopped |-> FALSE, owner |-> TRUE, recovery |-> TRUE,
         manual |-> TRUE, reply |-> "pending", lostEver |-> FALSE,
         toolOutcome |-> "pending", lateReplySeen |-> FALSE,
         sealed |-> FALSE, endAck |-> FALSE, ackStable |-> FALSE,
         finishCalls |-> 0, catalogOK |-> FALSE, truthAtDecision |-> FALSE,
         candidate |-> FALSE, pinCalls |-> 0, pinAuthorized |-> FALSE,
         nativeShared |-> FALSE, registryShared |-> FALSE,
         commitAuthorized |-> FALSE, outcome |-> "pending"]

\* A dispatched browser call can be canceled after actual insertion but
\* before immutable attribution is attached. Publication is a distinct step.
Create ==
  /\ r.native = "starting"
  /\ r' = [r EXCEPT !.native = "created"]
Publish ==
  /\ r.native = "created"
  /\ r' = [r EXCEPT !.native = "published"]
NoChild ==
  /\ Scenario = "all" /\ r.native = "starting"
  /\ r' = [r EXCEPT !.native = "no-child"]

ReceiveReply ==
  /\ Scenario = "all" /\ r.phase = "running"
  /\ r.native = "published" /\ r.reply = "pending"
  /\ \E outcome \in {"committed", "unknown"} :
       r' = [r EXCEPT !.reply = "known", !.toolOutcome = outcome]
CallerStop ==
  /\ r.phase # "done" /\ ~r.callerStopped /\ r.reply # "known"
  /\ r' = [r EXCEPT !.callerStopped = TRUE, !.reply = "lost",
            !.lostEver = TRUE, !.toolOutcome = "unknown"]
LateReply ==
  /\ r.reply = "lost" /\ r.native = "published" /\ ~r.lateReplySeen
  /\ r' = [r EXCEPT !.lateReplySeen = TRUE]

\* These are withdrawal/owner facts, unlike CallerStop. They are monotone in
\* this single handoff; post-finish manual sharing is outside this module.
OwnerLost ==
  /\ Scenario = "all" /\ r.phase # "done" /\ r.owner
  /\ r' = [r EXCEPT !.owner = FALSE]
Revoke ==
  /\ Scenario = "all" /\ r.phase # "done" /\ r.recovery
  /\ r' = [r EXCEPT !.recovery = FALSE]
ManualWithdraw ==
  /\ Scenario = "all" /\ r.phase # "done" /\ r.manual
  /\ r' = [r EXCEPT !.manual = FALSE]

BeginFinish ==
  /\ r.phase = "running"
  /\ Scenario # "lost-stop" \/ r.callerStopped
  /\ r' = [r EXCEPT !.phase = "wait-ack", !.sealed = TRUE,
            !.finishCalls = 1,
            !.reply = IF @ = "pending" THEN "lost" ELSE @,
            !.lostEver = @ \/ r.reply = "pending",
            !.toolOutcome = IF r.reply = "pending" THEN "unknown" ELSE @]
EndAck ==
  /\ r.phase = "wait-ack"
  /\ Published \/ Fault = "early-ack"
  /\ r' = [r EXCEPT !.endAck = TRUE, !.ackStable = Published,
            !.phase = "catalog"]
RepeatFinish ==
  /\ r.finishCalls = 1 /\ r.phase # "running"
  /\ r' = [r EXCEPT !.finishCalls = 2]

\* Successful catalog observation, not a fairness assumption that the network
\* must eventually respond. Fault forget-recovery uses only timely RPC IDs.
CatalogSuccess ==
  /\ r.phase = "catalog"
  /\ LET found == IF Fault = "forget-recovery"
                  THEN Live /\ r.native = "published" /\ ExactFact /\ r.reply = "known"
                  ELSE Eligible
     IN r' = [r EXCEPT !.catalogOK = TRUE, !.truthAtDecision = Eligible,
              !.candidate = found,
              !.phase = IF found THEN "pins-ready" ELSE "done",
              !.outcome = IF found THEN "pending" ELSE "skipped"]
CatalogFailure ==
  /\ Scenario = "all" /\ r.phase = "catalog"
  /\ r' = [r EXCEPT !.phase = "done",
            !.outcome = IF r.reply = "known" THEN "unconfirmed" ELSE "skipped"]
SkipWithdrawn ==
  /\ r.phase = "pins-ready" /\ ~Live
  /\ r' = [r EXCEPT !.phase = "done", !.outcome = "skipped"]
DispatchPins ==
  /\ r.phase = "pins-ready" /\ Live
  /\ r' = [r EXCEPT !.phase = "pins", !.pinCalls = 1,
            !.pinAuthorized = Live /\ CreationEvidence /\ r.endAck /\ r.ackStable]

\* Dispatch is not rollback: Native may commit even after the caller retires
\* its pins reply. A late commit cannot create local success or another pins.
NativePinsCommit ==
  /\ r.pinCalls = 1 /\ ~r.nativeShared
  /\ r.phase = "pins" \/ (r.phase = "done" /\ r.outcome = "unconfirmed")
  /\ r' = [r EXCEPT !.nativeShared = TRUE]
PinsAck ==
  /\ r.phase = "pins" /\ r.nativeShared
  /\ r' = [r EXCEPT !.phase = "done", !.registryShared = Live,
            !.commitAuthorized = Live,
            !.outcome = IF Live THEN "shared" ELSE "unconfirmed"]
PinsFailure ==
  /\ Scenario = "all" /\ r.phase = "pins"
  /\ r' = [r EXCEPT !.phase = "done", !.outcome = "unconfirmed"]

Next == Create \/ Publish \/ NoChild \/ ReceiveReply \/ CallerStop \/ LateReply
        \/ OwnerLost \/ Revoke \/ ManualWithdraw \/ BeginFinish \/ EndAck
        \/ RepeatFinish \/ CatalogSuccess \/ CatalogFailure \/ SkipWithdrawn
        \/ DispatchPins \/ NativePinsCommit \/ PinsAck \/ PinsFailure
Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ r.fact \in {"marked", "unmarked", "foreign-rid", "foreign-parent"}
  /\ r.phase \in {"running", "wait-ack", "catalog", "pins-ready", "pins", "done"}
  /\ r.native \in {"starting", "created", "published", "no-child"}
  /\ r.reply \in {"pending", "known", "lost"}
  /\ r.toolOutcome \in {"pending", "committed", "unknown"}
  /\ r.outcome \in {"pending", "skipped", "shared", "unconfirmed"}
  /\ r.finishCalls \in 0..2 /\ r.pinCalls \in 0..1
  /\ \A field \in {"callerStopped", "owner", "recovery", "manual", "lostEver",
                    "lateReplySeen", "sealed", "endAck", "ackStable", "catalogOK",
                    "truthAtDecision", "candidate", "pinAuthorized", "nativeShared",
                    "registryShared", "commitAuthorized"} : r[field] \in BOOLEAN
AckAfterPublication == r.endAck => r.ackStable
PinsRequireStableAck == r.pinCalls = 1 => r.sealed /\ r.endAck /\ r.ackStable /\ r.pinAuthorized
NoEligibleCreationSkipped ==
  (r.phase = "done" /\ r.outcome = "skipped" /\ r.catalogOK /\ Live)
    => ~r.truthAtDecision
NoFalseSuccess ==
  r.registryShared => r.nativeShared /\ r.pinCalls = 1 /\ r.commitAuthorized
                       /\ r.ackStable /\ r.truthAtDecision /\ ExactFact
UnknownNotUpgraded == r.lostEver => r.toolOutcome = "unknown"
OneAutomaticPins == r.pinCalls <= 1
=============================================================================
