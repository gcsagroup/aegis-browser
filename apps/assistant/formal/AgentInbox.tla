----------------------------- MODULE AgentInbox -----------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Sids, Messages, MaxTurns, Scenario, Fault
VARIABLE s
vars == <<s>>
First(S) == CHOOSE x \in S : TRUE
Other(x, S) == CHOOSE y \in S : y # x
Original == First(Messages)
Second == Other(Original, Messages)
Owner(m) == IF Scenario = "owner" /\ m = Second
           THEN Other(First(Sids), Sids) ELSE First(Sids)
Rpc(m) == IF Scenario \in {"dedup", "claim-gap"} THEN "same-request" ELSE m
MaxSteps == 2
SeqSet(q) == {q[i] : i \in 1..Len(q)}
Count(q, m) == Cardinality({i \in 1..Len(q) : q[i] = m})
HeadOrEmpty(q) == IF Len(q) = 0 THEN <<>> ELSE <<Head(q)>>
DropHead(q) == IF Len(q) = 0 THEN <<>> ELSE Tail(q)
Pending(sid) == SeqSet(s.stepQ[sid]) \cup SeqSet(s.turnQ[sid])
Observed(sid) == Pending(sid) \cup {m \in Messages : Owner(m) = sid /\ s.commits[m] > 0}
Known(sid, m) == \E other \in Observed(sid) : Rpc(other) = Rpc(m)
\* Client readiness uses CURRENT complete Inbox rows, never historical commits.
PendingRpcKnown(sid, m) == \E other \in Pending(sid) : Rpc(other) = Rpc(m)
AcceptedEcho(sid) == {m \in s.echo \cap s.acceptedEcho : Owner(m) = sid}
AllEchoAccepted(sid) == {m \in s.echo : Owner(m) = sid} \subseteq s.acceptedEcho
AcceptedEchoMatchesInbox(sid) == \A m \in AcceptedEcho(sid) : PendingRpcKnown(sid, m)
\* Only Host admission adds own durable insertion facts; Client Known is unchanged.
HostAdmissionKnown(sid, m) == Known(sid, m) \/
  (\E other \in s.admitted : Owner(other) = sid /\ Rpc(other) = Rpc(m))
HasPending(sid) == Pending(sid) # {} \/ s.cue[sid]
Live(sid) == s.phase[sid] \in {"boundary", "preparing", "working"}
MayStop == Scenario \in {"delivery", "claim-gap", "cold", "resume-echo"}
BlankClaim == [valid |-> FALSE, first |-> TRUE, fromStep |-> <<>>,
               fromTurn |-> <<>>, actual |-> <<>>]

Init == s = [
  stepQ |-> [sid \in Sids |-> <<>>], turnQ |-> [sid \in Sids |-> <<>>],
  claimed |-> [sid \in Sids |-> <<>>], admission |-> [sid \in Sids |-> 0],
  checked |-> [sid \in Sids |-> FALSE], target |-> [m \in Messages |-> "queue"],
  attempted |-> {}, admitted |-> {}, echo |-> {}, acceptedEcho |-> {},
  placement |-> [m \in Messages |-> "transcript"],
  receipt |-> [m \in Messages |-> "none"],
  phase |-> [sid \in Sids |-> "idle"], turn |-> [sid \in Sids |-> 0],
  step |-> [sid \in Sids |-> 0], aborted |-> [sid \in Sids |-> FALSE],
  wake |-> [sid \in Sids |-> FALSE], cue |-> [sid \in Sids |-> FALSE],
  commits |-> [m \in Messages |-> 0], commitTurn |-> [m \in Messages |-> 0],
  lastEnd |-> [sid \in Sids |-> 0], userEnd |-> [sid \in Sids |-> FALSE],
  stopped |-> {}, markedHistory |-> {},
  stopIssued |-> [sid \in Sids |-> FALSE], stopReceipt |-> [sid \in Sids |-> FALSE],
  stopPending |-> [sid \in Sids |-> {}], uiEnd |-> [sid \in Sids |-> 0],
  knownInbox |-> [sid \in Sids |-> FALSE], resumed |-> [sid \in Sids |-> FALSE],
  effects |-> [sid \in Sids |-> 0], effectFloor |-> [sid \in Sids |-> 0],
  effectThisTurn |-> [sid \in Sids |-> FALSE],
  coldUsed |-> FALSE, recovered |-> FALSE,
  lastClaim |-> [sid \in Sids |-> BlankClaim],
  binding |-> First(Sids), bindEpoch |-> 0, readPending |-> FALSE,
  readOwner |-> First(Sids), readEpoch |-> 0, readIssued |-> {}, readRows |-> {},
  visibleOwner |-> First(Sids), visibleRows |-> {}]

\* Product HTTP gate is held from dispatch admission through its finally.
\* This is NOT an SDK transaction: the product pure query covers its claim gap.
BeginAdmission(m) ==
  LET sid == Owner(m) IN
    /\ m \notin s.attempted /\ s.admission[sid] = 0 /\ s.phase[sid] # "cold"
    /\ (m = Original \/ Original \in s.attempted \/ Scenario = "owner")
    /\ (Scenario # "dedup" \/ m = Original \/ Known(sid, m))
    /\ (Scenario # "claim-gap" \/ m = Original \/
        (s.phase[sid] = "preparing" /\ s.commits[Original] = 0))
    /\ (Scenario # "cold" \/ m = Original \/ s.phase[sid] = "working")
    /\ (Scenario # "resume-echo" \/ m = Original \/ (s.phase[sid] = "working" /\ s.turn[sid] = 1))
    /\ \E mode \in (IF Scenario = "resume-echo" /\ m = Second THEN {"steer"}
                    ELSE IF Scenario = "delivery" /\ m = Second THEN {"queue", "steer"} ELSE {"queue"}) :
       s' = [s EXCEPT !.admission[sid] = m,
             !.checked[sid] = IF Fault = "forget-inbox-admission" THEN Known(sid, m)
                             ELSE HostAdmissionKnown(sid, m),
             !.attempted = @ \cup {m}, !.echo = @ \cup {m}, !.target[m] = mode,
             !.placement[m] = IF Live(sid) THEN IF mode = "steer" THEN "steering" ELSE "queued"
                             ELSE "transcript"]

CommitAdmission(sid) ==
  /\ s.admission[sid] # 0
  /\ LET m == s.admission[sid]
         insert == ~s.checked[sid] \/ Fault = "duplicate-admit"
         toStep == s.target[m] = "steer" /\ ~(Live(sid) /\ s.aborted[sid])
     IN s' = [s EXCEPT !.admission[sid] = 0, !.receipt[m] = "waiting",
       !.admitted = IF insert THEN @ \cup {m} ELSE @,
       !.knownInbox[sid] = IF insert THEN FALSE ELSE @,
       !.stepQ[sid] = IF insert /\ toStep THEN Append(@, m) ELSE @,
       !.turnQ[sid] = IF insert /\ ~toStep THEN Append(@, m) ELSE @,
       !.wake[sid] = @ \/ (insert /\ (s.phase[sid] = "idle" \/ s.aborted[sid]))]

\* A missing/lost receipt may remain waiting forever in safety specs.
\* A SUCCESS arrival accepts the local echo but does not retire it.
\* Business rejection is not modeled: CommitAdmission above always accepts.
DeliverReceipt(m) ==
  /\ s.receipt[m] = "waiting"
  /\ s' = [s EXCEPT !.receipt[m] = "settled",
             !.acceptedEcho = IF m \in s.echo THEN @ \cup {m} ELSE @]

ObserveAdmission(m) ==
  /\ m \in s.echo /\ Known(Owner(m), m)
  /\ LET ordinary == \E other \in Messages : Owner(other) = Owner(m) /\ Rpc(other) = Rpc(m) /\ s.commits[other] > 0
         retired == {other \in s.echo : Owner(other) = Owner(m) /\ Rpc(other) = Rpc(m)}
     IN /\ m \notin s.acceptedEcho \/ ordinary
        /\ s' = [s EXCEPT !.echo = IF ordinary THEN @ \ retired ELSE @,
              !.acceptedEcho = IF ordinary THEN @ \ retired ELSE @ \cup {m}]
ReadInbox(sid) ==
  /\ Scenario # "owner" /\ s.phase[sid] # "cold"
  /\ LET accepted == {m \in s.echo : Owner(m) = sid /\ PendingRpcKnown(sid, m)}
         queued == {m \in accepted : s.placement[m] = "queued"}
     IN /\ ~s.knownInbox[sid] \/ queued # {} \/ ~(accepted \subseteq s.acceptedEcho)
        /\ s' = [s EXCEPT !.knownInbox[sid] = TRUE, !.echo = @ \ queued,
                    !.acceptedEcho = (@ \cup accepted) \ queued]
\* ReadInbox abstracts complete projection delivery plus the queued echo's RAF
\* retirement. Steering/transcript require ordinary user/message observation;
\* Claim alone never retires a successful steering echo in this graph.

StartTurn(sid) ==
  /\ Scenario # "owner" /\ s.phase[sid] = "idle" /\ s.wake[sid] /\ HasPending(sid)
  /\ s.turn[sid] < MaxTurns
  /\ s' = [s EXCEPT !.phase[sid] = "boundary", !.turn[sid] = @ + 1,
        !.step[sid] = 0, !.wake[sid] = FALSE, !.aborted[sid] = FALSE,
        !.stopPending[sid] = {}, !.effectThisTurn[sid] = FALSE]

\* Exact rc.1 order: all next-step, then at most one next-turn on first step.
\* claim is durable BEFORE tools.resolve / assemble / pre-step awaits.
Claim(sid) ==
  /\ s.phase[sid] = "boundary" /\ ~s.aborted[sid] /\ s.step[sid] < MaxSteps
  /\ LET first == s.step[sid] = 0
         takeTurn == first \/ Fault = "step-takes-turn"
         batch == s.stepQ[sid] \o (IF takeTurn THEN HeadOrEmpty(s.turnQ[sid]) ELSE <<>>)
     IN s' = [s EXCEPT !.phase[sid] = "preparing", !.step[sid] = @ + 1,
       !.claimed[sid] = batch, !.cue[sid] = FALSE,
       !.knownInbox[sid] = IF batch # <<>> THEN FALSE ELSE @,
       !.lastClaim[sid] = [valid |-> TRUE, first |-> first, fromStep |-> s.stepQ[sid],
                           fromTurn |-> s.turnQ[sid], actual |-> batch],
       !.stepQ[sid] = IF Fault = "double-claim" THEN @ ELSE <<>>,
       !.turnQ[sid] = IF Fault = "double-claim" \/ ~takeTurn THEN @ ELSE DropHead(@)]

\* A current, non-aborted step may introduce stopped history as history only.
\* This abstracts the accepted surface replacement, not LLM obedience to prose.
MarkStoppedHistory(sid) ==
  /\ s.phase[sid] = "preparing" /\ ~s.aborted[sid] /\ s.step[sid] = 1
  /\ ~(s.stopped \subseteq s.markedHistory)
  /\ s' = [s EXCEPT !.markedHistory = @ \cup s.stopped]
AppendPrepared(sid) ==
  /\ s.phase[sid] = "preparing" /\ ~s.aborted[sid]
  /\ (s.step[sid] # 1 \/ s.stopped \subseteq s.markedHistory)
  /\ s' = [s EXCEPT !.phase[sid] = "working",
       !.commits = [m \in Messages |-> s.commits[m] + IF m \in SeqSet(s.claimed[sid]) THEN 1 ELSE 0],
       !.commitTurn = [m \in Messages |-> IF m \in SeqSet(s.claimed[sid]) THEN s.turn[sid] ELSE s.commitTurn[m]]]

\* An already dispatched effect is monotonic, including after Stop.
DispatchEffect(sid) ==
  /\ Scenario = "delivery" /\ s.phase[sid] = "working" /\ ~s.aborted[sid]
  /\ ~s.effectThisTurn[sid]
  /\ s' = [s EXCEPT !.effects[sid] = @ + 1, !.effectThisTurn[sid] = TRUE]
ContinueStep(sid) ==
  /\ Scenario \in {"delivery", "claim-gap"} /\ s.phase[sid] = "working"
  /\ ~s.aborted[sid] /\ s.step[sid] < MaxSteps
  /\ s' = [s EXCEPT !.phase[sid] = "boundary", !.claimed[sid] = <<>>]
FinishNormally(sid) ==
  /\ s.phase[sid] = "working" /\ ~s.aborted[sid] /\ Len(s.stepQ[sid]) = 0
  /\ s' = [s EXCEPT !.phase[sid] = "idle", !.claimed[sid] = <<>>,
        !.lastEnd[sid] = s.turn[sid], !.userEnd[sid] = FALSE,
        !.wake[sid] = HasPending(sid)]
Stop(sid) ==
  /\ MayStop /\ Live(sid) /\ ~s.aborted[sid] /\ ~s.stopIssued[sid]
  /\ (Scenario # "resume-echo" \/ (s.phase[sid] = "working" /\ s.commits[Original] = 1
       /\ Second \in Pending(sid) /\ s.placement[Second] = "steering"))
  /\ s' = [s EXCEPT !.aborted[sid] = TRUE, !.stopIssued[sid] = TRUE,
        !.stopPending[sid] = Pending(sid), !.effectFloor[sid] = s.effects[sid],
        !.stepQ[sid] = IF Fault = "stop-clears-pending" THEN <<>> ELSE @,
        !.turnQ[sid] = IF Fault = "stop-clears-pending" THEN <<>> ELSE @]
StopReceipt(sid) ==
  /\ s.stopIssued[sid] /\ ~s.stopReceipt[sid]
  /\ s' = [s EXCEPT !.stopReceipt[sid] = TRUE,
        !.uiEnd[sid] = IF Fault = "receipt-is-end" THEN s.turn[sid] ELSE @]
FormalStoppedEnd(sid) ==
  /\ Live(sid) /\ s.aborted[sid]
  /\ s' = [s EXCEPT !.phase[sid] = "idle", !.claimed[sid] = <<>>,
       !.lastEnd[sid] = s.turn[sid], !.userEnd[sid] = TRUE,
       !.stopped = @ \cup {m \in Messages : Owner(m) = sid /\ s.commits[m] > 0 /\ s.commitTurn[m] = s.turn[sid]}]
ProjectEnd(sid) ==
  /\ s.uiEnd[sid] # s.lastEnd[sid]
  /\ LET failed == {m \in s.echo : Owner(m) = sid /\ ~PendingRpcKnown(sid, m)
          /\ (\E other \in SeqSet(s.lastClaim[sid].actual) : Rpc(other) = Rpc(m))
          /\ ~(\E other \in Messages : Owner(other) = sid /\ Rpc(other) = Rpc(m) /\ s.commits[other] > 0)}
     IN s' = [s EXCEPT !.uiEnd[sid] = s.lastEnd[sid],
                      !.echo = @ \ failed, !.acceptedEcho = @ \ failed]
\* Ordered claim removal followed by observed terminal end can retire a failed,
\* unappended echo (SDK receipt.index=null). Explicit queue deletion is outside
\* the normal action set; no cancellation/transport rejection protocol is added.

\* Explicit UI command only. cue abstracts its NEW durable command identity;
\* it never restores old tools/permissions and never re-enqueues history.
ContinuePending(sid) ==
  /\ MayStop /\ s.phase[sid] = "idle" /\ s.userEnd[sid] /\ Pending(sid) # {}
  /\ s.uiEnd[sid] = s.lastEnd[sid] /\ s.turn[sid] < MaxTurns /\ s.admission[sid] = 0
  /\ s.knownInbox[sid] /\ AllEchoAccepted(sid) /\ ~s.resumed[sid]
  /\ (IF Fault = "require-empty-accepted-echo" THEN AcceptedEcho(sid) = {}
      ELSE AcceptedEchoMatchesInbox(sid))
  /\ s' = [s EXCEPT !.resumed[sid] = TRUE, !.wake[sid] = TRUE, !.cue[sid] = TRUE,
      !.stepQ[sid] = IF Fault = "auto-resume-old"
        THEN @ \o IF Original \in s.stopped THEN <<Original>> ELSE <<>> ELSE @]

\* Only a successfully flushed Inbox/turn prefix is considered here.
\* Claimed/uncommitted input is NOT fabricated back into pending on recovery.
FlushAndCrash(sid) ==
  /\ Scenario = "cold" /\ ~s.coldUsed /\ s.phase[sid] = "idle"
  /\ s.userEnd[sid] /\ Pending(sid) # {} /\ s.admission[sid] = 0
  /\ s' = [s EXCEPT !.phase[sid] = "cold", !.wake[sid] = FALSE,
        !.knownInbox[sid] = FALSE, !.echo = {}, !.acceptedEcho = {}, !.coldUsed = TRUE]
RecoverByRead(sid) ==
  /\ s.phase[sid] = "cold"
  /\ s' = [s EXCEPT !.phase[sid] = "idle", !.recovered = TRUE,
        !.wake[sid] = Fault = "cold-wake"]

\* Two-SID scenario isolates callback ownership; no whole-product GUI assumed.
BeginUiRead ==
  /\ Scenario = "owner" /\ ~s.readPending /\ s.binding \notin s.readIssued
  /\ s' = [s EXCEPT !.readPending = TRUE, !.readOwner = s.binding,
       !.readEpoch = s.bindEpoch, !.readIssued = @ \cup {s.binding},
       !.readRows = Pending(s.binding)]
SwitchBinding ==
  /\ Scenario = "owner" /\ s.bindEpoch = 0
  /\ s' = [s EXCEPT !.binding = Other(@, Sids), !.bindEpoch = 1,
       !.visibleOwner = Other(s.binding, Sids), !.visibleRows = {}]
ReplyUiRead ==
  /\ s.readPending
  /\ LET accept == Fault = "foreign-ui" \/ (s.readOwner = s.binding /\ s.readEpoch = s.bindEpoch)
     IN s' = [s EXCEPT !.readPending = FALSE,
         !.visibleOwner = IF accept THEN s.readOwner ELSE @,
         !.visibleRows = IF accept THEN s.readRows ELSE @]

Next == (\E m \in Messages : BeginAdmission(m) \/ DeliverReceipt(m) \/ ObserveAdmission(m))
     \/ (\E sid \in Sids : CommitAdmission(sid) \/ ReadInbox(sid) \/ StartTurn(sid)
          \/ Claim(sid) \/ MarkStoppedHistory(sid) \/ AppendPrepared(sid)
          \/ DispatchEffect(sid) \/ ContinueStep(sid) \/ FinishNormally(sid)
          \/ Stop(sid) \/ StopReceipt(sid) \/ FormalStoppedEnd(sid) \/ ProjectEnd(sid)
          \/ ContinuePending(sid) \/ FlushAndCrash(sid) \/ RecoverByRead(sid))
     \/ BeginUiRead \/ SwitchBinding \/ ReplyUiRead

TypeOK ==
  /\ s.stepQ \in [Sids -> Seq(Messages)] /\ s.turnQ \in [Sids -> Seq(Messages)]
  /\ s.claimed \in [Sids -> Seq(Messages)] /\ s.admission \in [Sids -> Messages \cup {0}]
  /\ s.attempted \subseteq Messages /\ s.admitted \subseteq Messages /\ s.echo \subseteq Messages
  /\ s.acceptedEcho \subseteq s.echo
  /\ s.placement \in [Messages -> {"transcript", "queued", "steering"}]
  /\ s.phase \in [Sids -> {"idle", "boundary", "preparing", "working", "cold"}]
  /\ s.turn \in [Sids -> 0..MaxTurns] /\ s.step \in [Sids -> 0..MaxSteps]
  /\ s.commits \in [Messages -> 0..2] /\ s.commitTurn \in [Messages -> 0..MaxTurns]
  /\ s.lastEnd \in [Sids -> 0..MaxTurns] /\ s.uiEnd \in [Sids -> 0..MaxTurns]
  /\ s.receipt \in [Messages -> {"none", "waiting", "settled"}]
  /\ s.stopped \subseteq Messages /\ s.markedHistory \subseteq Messages
  /\ s.binding \in Sids /\ s.visibleOwner \in Sids /\ s.visibleRows \subseteq Messages
NoDuplicateOwnership == \A m \in Messages :
  Count(s.stepQ[Owner(m)], m) + Count(s.turnQ[Owner(m)], m) + Count(s.claimed[Owner(m)], m) <= 1
NoObservableDuplicate == \A sid \in Sids : \A a,b \in Observed(sid) : Rpc(a) = Rpc(b) => a = b
CommittedAtMostOnce == \A m \in Messages : s.commits[m] <= 1
ClaimFromRightQueue == \A sid \in Sids : LET c == s.lastClaim[sid] IN
  c.valid => c.actual = c.fromStep \o (IF c.first THEN HeadOrEmpty(c.fromTurn) ELSE <<>>)
StopKeepsPending == \A sid \in Sids :
  s.aborted[sid] /\ s.phase[sid] # "cold" => s.stopPending[sid] \subseteq Pending(sid)
NoHistoricalRequeue == \A sid \in Sids :
  (Pending(sid) \cup SeqSet(s.claimed[sid])) \cap s.stopped = {}
EffectsNotRolledBack == \A sid \in Sids : s.effects[sid] >= s.effectFloor[sid]
ReceiptIsNotEnd == \A sid \in Sids : s.uiEnd[sid] <= s.lastEnd[sid]
UiOwnerMatchesBinding == s.visibleOwner = s.binding /\ (\A m \in s.visibleRows : Owner(m) = s.binding)
ColdReadDoesNotWake == Scenario # "cold" \/ ~s.recovered \/ s.resumed[First(Sids)] \/
  (~s.wake[First(Sids)] /\ s.phase[First(Sids)] = "idle")
\* Host admission retains the first accepted RID across claim -> user/message.
\* forget-inbox-admission restores the prior implementation gap as a mutation.
NoRequestReadmission == \A sid \in Sids : \A m \in Messages :
  Cardinality({a \in s.admitted : Owner(a) = sid /\ Rpc(a) = Rpc(m)}) <= 1
\* User-ready facts are independent of Fault and of the ContinuePending guard.
\* Known complete Inbox means a synchronized seed in this finite abstraction;
\* Host queue mutations above invalidate it until ReadInbox observes again.
ResumeReady(sid) ==
  /\ MayStop /\ s.phase[sid] = "idle" /\ s.userEnd[sid] /\ Pending(sid) # {}
  /\ s.lastEnd[sid] > 0 /\ s.uiEnd[sid] = s.lastEnd[sid]
  /\ s.knownInbox[sid] /\ s.admission[sid] = 0 /\ ~s.resumed[sid] /\ s.turn[sid] < MaxTurns
  /\ AllEchoAccepted(sid) /\ AcceptedEchoMatchesInbox(sid)
ResumeReadyEnabled == \A sid \in Sids : ResumeReady(sid) => ENABLED ContinuePending(sid)
ResumeEchoWitness(sid) == ResumeReady(sid) /\
  (\E m \in AcceptedEcho(sid) : s.placement[m] = "steering" /\ PendingRpcKnown(sid, m))
BothMessagesCompleted == <>((\A m \in Messages : s.commits[m] = 1)
                           /\ (\A sid \in Sids : s.phase[sid] = "idle" /\ s.lastEnd[sid] = MaxTurns))
Spec == Init /\ [][Next]_vars /\ (IF Scenario = "progress" THEN WF_vars(Next) ELSE TRUE)
=============================================================================
