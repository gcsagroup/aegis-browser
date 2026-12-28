---------------------------- MODULE GuidePreemption ----------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>
Tools == {"A", "B"}
Stages == IF Scenario = "all" THEN {"sampling", "approval", "dispatched", "mixed"}
          ELSE IF Scenario = "sampling" THEN {"sampling"} ELSE {"mixed"}
HasProposal(stage) == stage \in {"approval", "mixed"}
HasOwnedRequest(stage) == stage \in {"dispatched", "mixed"}
GuideAdmitted == r.guide # "absent"
Drained == \A t \in Tools : r.tools[t] # "owned"
OldReady == r.oldSampleSettled /\ Drained
            /\ r.preparation \in {"none", "cancelled", "dispatched"}
VisiblePrefix == <<"seen-text", "seen-reasoning">>

\* One already running SID/turn, one guide, two old calls. A is already owned
\* by the real channel/body; B can still be awaiting policy/approval.
Init == \E stage \in Stages : r = [
  initialStage |-> stage, turn |-> 1, epoch |-> 0,
  ended |-> FALSE, endKind |-> "none", turnAbort |-> FALSE,
  stopped |-> FALSE, stopReceipt |-> FALSE,
  guide |-> "absent", claimCount |-> 0, appendCount |-> 0, guideTurn |-> 0,
  prepCancelled |-> FALSE, newPrepCancelled |-> FALSE,
  preparation |-> IF HasProposal(stage) THEN "waiting" ELSE "none",
  approvalReplied |-> FALSE, staleDispatch |-> FALSE,
  oldSampleSettled |-> stage # "sampling", oldSampleAbort |-> FALSE,
  newSample |-> "idle", modelCalls |-> 1, lateSeen |-> FALSE,
  oldVisible |-> VisiblePrefix, frozenPrefix |-> <<>>,
  oldCanonical |-> IF stage = "sampling" THEN <<>> ELSE VisiblePrefix,
  openToolAccepted |-> FALSE, postStopStart |-> FALSE,
  tools |-> [t \in Tools |-> IF t = "A" /\ HasOwnedRequest(stage) THEN "owned"
                             ELSE IF t = "B" /\ HasProposal(stage) THEN "idle" ELSE "absent"],
  dispatched |-> [t \in Tools |-> IF t = "A" /\ HasOwnedRequest(stage) THEN 1 ELSE 0],
  settled |-> [t \in Tools |-> 0], effects |-> [t \in Tools |-> 0],
  toolAbort |-> [t \in Tools |-> FALSE], guideCancelledOwned |-> FALSE,
  result |-> [t \in Tools |-> "none"]]

AdmitGuide ==
  /\ ~r.ended /\ ~r.stopped /\ ~GuideAdmitted
  /\ r' = [r EXCEPT !.guide = "pending", !.prepCancelled = TRUE,
       !.oldSampleAbort = ~r.oldSampleSettled, !.frozenPrefix = r.oldVisible,
       !.turnAbort = Fault = "wholeturn-abort-on-guide",
       !.guideCancelledOwned = Fault = "cancel-dispatched-on-guide" /\ ~Drained,
       !.toolAbort = [t \in Tools |-> r.toolAbort[t]
           \/ (Fault = "cancel-dispatched-on-guide" /\ r.tools[t] = "owned")]]

\* A cooperative adapter settles the actual interrupted attempt. It retains
\* exactly the pre-abort visible text/reasoning, not an unfinished tool call.
OldSampleAck ==
  /\ ~r.oldSampleSettled /\ r.oldSampleAbort
  /\ r' = [r EXCEPT !.oldSampleSettled = TRUE,
       !.oldCanonical = IF GuideAdmitted THEN r.frozenPrefix ELSE r.oldVisible]
OldSampleCompletes ==
  /\ ~r.oldSampleSettled /\ ~r.oldSampleAbort /\ ~r.turnAbort
  /\ r' = [r EXCEPT !.oldSampleSettled = TRUE, !.oldCanonical = r.oldVisible]
LateOldChunk ==
  /\ GuideAdmitted /\ ~r.lateSeen
  /\ r' = [r EXCEPT !.lateSeen = TRUE,
       !.oldVisible = IF Fault = "late-bytes" THEN Append(@, "late-old-text") ELSE @,
       !.oldCanonical = IF Fault = "late-bytes" THEN Append(@, "late-old-text") ELSE @,
       !.openToolAccepted = Fault = "late-bytes"]

\* These are distinct: a late human/answerer reply can arrive, while the
\* cancelled preparation has already settled. A late reply grants nothing.
ApprovalArrives ==
  /\ HasProposal(r.initialStage) /\ ~r.approvalReplied
  /\ r' = [r EXCEPT !.approvalReplied = TRUE]
PreparationReady ==
  /\ r.preparation = "waiting" /\ r.approvalReplied /\ ~r.prepCancelled
  /\ r' = [r EXCEPT !.preparation = "ready"]
PreparationWithdraws ==
  /\ r.prepCancelled /\ r.preparation \in {"waiting", "ready"}
  /\ r' = [r EXCEPT !.preparation = "cancelled"]
DispatchProposal ==
  /\ ~r.ended /\ ~r.stopped /\ r.tools["B"] = "idle"
  /\ r.approvalReplied
  /\ IF Fault = "ignore-prep-epoch"
        THEN r.preparation \in {"ready", "cancelled"}
        ELSE r.preparation = "ready" /\ ~r.prepCancelled /\ r.epoch = 0
  /\ r' = [r EXCEPT !.tools["B"] = "owned", !.dispatched["B"] = @ + 1,
       !.preparation = "dispatched",
       !.staleDispatch = GuideAdmitted \/ r.prepCancelled \/ r.epoch # 0,
       !.postStopStart = @ \/ r.stopped]

\* Owned means Node body/channel queue responsibility, NOT proof that a
\* physical input happened. The old owner must still collect the real ACK.
ToolEffect(t) ==
  /\ r.tools[t] = "owned" /\ r.effects[t] = 0
  /\ r' = [r EXCEPT !.effects[t] = 1]
ToolSettles(t) ==
  /\ r.tools[t] = "owned"
  /\ \E outcome \in (IF r.turnAbort THEN {"unknown"} ELSE {"ok", "unknown"}) :
       r' = [r EXCEPT !.tools[t] = "settled", !.settled[t] = @ + 1,
                       !.result[t] = outcome]

ClaimGuide ==
  /\ ~r.ended /\ ~r.stopped /\ ~r.turnAbort /\ r.guide = "pending" /\ OldReady
  /\ r' = [r EXCEPT !.guide = "claimed", !.claimCount = @ + 1,
       !.guideTurn = r.turn, !.epoch = 1, !.postStopStart = @ \/ r.stopped]
AppendGuide ==
  /\ ~r.ended /\ ~r.stopped /\ r.guide = "claimed"
  /\ r' = [r EXCEPT !.guide = "committed", !.appendCount = @ + 1, !.postStopStart = @ \/ r.stopped]
StartNewSample ==
  /\ ~r.ended /\ ~r.stopped /\ ~r.turnAbort /\ ~r.newPrepCancelled
  /\ r.guide = "committed" /\ r.newSample = "idle" /\ r.oldSampleSettled
  /\ r' = [r EXCEPT !.newSample = "running", !.modelCalls = @ + 1, !.postStopStart = @ \/ r.stopped]
NewSampleCompletes ==
  /\ r.newSample = "running" /\ ~r.turnAbort
  /\ r' = [r EXCEPT !.newSample = "settled"]
FinishGuide ==
  /\ ~r.ended /\ ~r.stopped /\ r.guide = "committed"
  /\ r.newSample = "settled" /\ Drained
  /\ r' = [r EXCEPT !.ended = TRUE, !.endKind = "completed"]

\* Real Stop aborts the original whole turn. Its receipt is not an end.
\* Pending guide is retained as official Inbox data but never auto-wakes here.
Stop ==
  /\ Scenario = "all" /\ ~r.ended /\ ~r.stopped
  /\ r' = [r EXCEPT !.stopped = TRUE, !.turnAbort = TRUE,
       !.prepCancelled = TRUE, !.newPrepCancelled = TRUE,
       !.oldSampleAbort = ~r.oldSampleSettled,
       !.toolAbort = [t \in Tools |-> r.toolAbort[t] \/ r.tools[t] = "owned"]]
StopReceipt ==
  /\ r.stopped /\ ~r.stopReceipt
  /\ r' = [r EXCEPT !.stopReceipt = TRUE]
NewSampleStopAck ==
  /\ r.stopped /\ r.newSample = "running"
  /\ r' = [r EXCEPT !.newSample = "settled"]
FinishStopped ==
  /\ r.stopped /\ ~r.ended /\ OldReady /\ r.newSample # "running"
  /\ r' = [r EXCEPT !.ended = TRUE, !.endKind = "aborted"]

Next == AdmitGuide \/ OldSampleAck \/ OldSampleCompletes \/ LateOldChunk
        \/ ApprovalArrives \/ PreparationReady \/ PreparationWithdraws \/ DispatchProposal
        \/ (\E t \in Tools : ToolEffect(t) \/ ToolSettles(t))
        \/ ClaimGuide \/ AppendGuide \/ StartNewSample \/ NewSampleCompletes \/ FinishGuide
        \/ Stop \/ StopReceipt \/ NewSampleStopAck \/ FinishStopped
Spec == Init /\ [][Next]_vars

\* Progress requires cooperative sampling/preparation and a real old-tool ACK.
\* Safety Spec above assumes neither network fairness nor physical completion.
StableSpec == Spec /\ WF_vars(AdmitGuide) /\ WF_vars(OldSampleAck)
              /\ WF_vars(PreparationWithdraws)
              /\ WF_vars(ToolSettles("A")) /\ WF_vars(ToolSettles("B"))
              /\ WF_vars(ClaimGuide) /\ WF_vars(AppendGuide) /\ WF_vars(StartNewSample)
              /\ WF_vars(NewSampleCompletes) /\ WF_vars(FinishGuide)

TypeOK ==
  /\ r.initialStage \in {"sampling", "approval", "dispatched", "mixed"}
  /\ r.turn = 1 /\ r.epoch \in 0..1 /\ r.guideTurn \in 0..1
  /\ r.guide \in {"absent", "pending", "claimed", "committed"}
  /\ r.claimCount \in 0..1 /\ r.appendCount \in 0..1 /\ r.modelCalls \in 1..2
  /\ r.preparation \in {"none", "waiting", "ready", "cancelled", "dispatched"}
  /\ r.newSample \in {"idle", "running", "settled"}
  /\ r.endKind \in {"none", "completed", "aborted"}
  /\ r.tools \in [Tools -> {"absent", "idle", "owned", "settled"}]
  /\ r.result \in [Tools -> {"none", "ok", "unknown"}]
  /\ r.dispatched \in [Tools -> 0..1] /\ r.settled \in [Tools -> 0..1]
  /\ r.effects \in [Tools -> 0..1] /\ r.toolAbort \in [Tools -> BOOLEAN]
  /\ r.oldVisible \in Seq({"seen-text", "seen-reasoning", "late-old-text"})
  /\ r.frozenPrefix \in Seq({"seen-text", "seen-reasoning", "late-old-text"})
  /\ r.oldCanonical \in Seq({"seen-text", "seen-reasoning", "late-old-text"})
  /\ \A field \in {"ended", "turnAbort", "stopped", "stopReceipt", "prepCancelled",
       "newPrepCancelled", "approvalReplied", "staleDispatch", "oldSampleSettled",
       "oldSampleAbort", "lateSeen", "openToolAccepted", "postStopStart", "guideCancelledOwned"} :
       r[field] \in BOOLEAN
GuideDoesNotAbortTurn == GuideAdmitted /\ ~r.stopped => ~r.turnAbort
AdmissionBeforePreempt == (r.prepCancelled \/ r.oldSampleAbort) /\ ~r.stopped => GuideAdmitted
NoStaleProposalDispatch == ~r.staleDispatch
GuideKeepsDispatchedTool == ~r.guideCancelledOwned /\
  (\A t \in Tools : r.tools[t] = "owned" /\ ~r.stopped => ~r.toolAbort[t])
FrozenOldPrefix == GuideAdmitted => r.oldVisible = r.frozenPrefix
InterruptedPrefixExact == GuideAdmitted /\ r.oldSampleSettled => r.oldCanonical = r.frozenPrefix
NoUnfinishedToolProposal == ~r.openToolAccepted
SingleSampler == (IF r.oldSampleSettled THEN 0 ELSE 1)
                 + (IF r.newSample = "running" THEN 1 ELSE 0) <= 1
GuideClaimOnceSameTurn == r.claimCount <= 1 /\ r.appendCount <= r.claimCount
                         /\ (r.claimCount = 1 => r.guideTurn = 1)
NoInputBeforeClaim == r.newSample # "idle" => r.claimCount = 1 /\ r.appendCount = 1
ToolsSettleOnce == \A t \in Tools : r.settled[t] <= r.dispatched[t]
StoppedEndNeedsDrain == r.endKind = "aborted" => r.stopped /\ OldReady /\ r.newSample # "running"
StopNeverAutoStarts == ~r.postStopStart /\ (r.endKind = "completed" => ~r.stopped)
GuideEventuallyCompletes == <> (r.ended /\ r.endKind = "completed" /\ r.guide = "committed")
=============================================================================
