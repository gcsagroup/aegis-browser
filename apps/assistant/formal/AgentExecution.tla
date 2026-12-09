--------------------------- MODULE AgentExecution ---------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE s
vars == <<s>>
Phases == {"claimed", "preparing", "admission", "model-ready", "model", "backoff",
           "call", "approval", "dispatch", "closing-call",
           "tool", "post-tool", "result", "ending", "ended"}
Stable == Scenario # "all"
Init ==
    s = [phase |-> IF Scenario = "stop" THEN "tool" ELSE "claimed",
         inputLogged |-> Scenario = "stop", inputLogs |-> IF Scenario = "stop" THEN 1 ELSE 0,
         selected |-> "provider/model-a",
         config |-> 0, configChanged |-> FALSE,
         prepared |-> FALSE, preparedRoute |-> 0, streamRoute |-> 0,
         round |-> 0, attempt |-> 0, requestCount |-> 0,
         transientSeen |-> FALSE, cancel |-> Scenario = "stop",
         cancelReceipt |-> FALSE, authority |-> TRUE,
         callLogged |-> Scenario = "stop", dispatched |-> Scenario = "stop",
         bodyDone |-> FALSE, postDone |-> FALSE,
         effect |-> 0, receipt |-> "none", storedReceipt |-> "none",
         formalEnd |-> FALSE, endReason |-> "none", endPacket |-> FALSE,
         viewSid |-> 1, viewEpoch |-> 0, switches |-> 0,
         packetDelivered |-> FALSE, publications |-> <<>>,
         dispatchWitness |-> <<>>, attemptWitness |-> <<>>,
         endWitness |-> <<>>, receiptWitness |-> <<>>]

BeginPreparation ==
    /\ s.phase = "claimed" /\ ~s.cancel
    /\ s' = [s EXCEPT !.phase = "preparing"]
PrepareAttempt ==
    /\ s.phase = "preparing" /\ ~s.cancel
    /\ s' = [s EXCEPT !.prepared = TRUE, !.preparedRoute = s.config,
             !.streamRoute = s.config, !.phase = "admission"]
AppendInput ==
    /\ s.phase = "admission" /\ ~s.cancel
    /\ s' = [s EXCEPT !.inputLogged = TRUE,
        !.inputLogs = IF s.inputLogged THEN @ ELSE @ + 1, !.phase = "model-ready"]
DispatchModel ==
    /\ s.phase = "model-ready" /\ s.prepared /\ ~s.cancel
    /\ s' = [s EXCEPT !.phase = "model", !.requestCount = @ + 1,
             !.attemptWitness = Append(@, [selection |-> s.selected,
                 route |-> s.preparedRoute, inputLogged |-> s.inputLogged,
                 oldReceipt |-> s.storedReceipt])]
ChangeConfig ==
    /\ ~s.configChanged /\ Scenario \in {"all", "retry"}
    /\ s' = [s EXCEPT !.config = 1, !.configChanged = TRUE,
        !.streamRoute = IF Fault = "RouteChangesMidstream" /\ s.phase = "model"
                        THEN 1 ELSE @]
ModelRetryableError ==
    /\ s.phase = "model" /\ ~s.cancel /\ s.attempt = 0
    /\ Scenario \in {"all", "retry"}
    /\ s' = [s EXCEPT !.phase = "backoff", !.transientSeen = TRUE]
RetryAttempt ==
    /\ s.phase = "backoff" /\ ~s.cancel
    /\ s' = [s EXCEPT !.attempt = 1, !.phase = "preparing", !.prepared = FALSE,
        !.effect = IF Fault = "ReplayToolOnRetry" /\ s.receipt # "none" THEN @ + 1 ELSE @,
        !.storedReceipt = IF Fault = "DropReceiptOnRetry" THEN "none" ELSE @]
ModelFatalError ==
    /\ s.phase = "model" /\ ~s.cancel /\ Scenario = "all"
    /\ s' = [s EXCEPT !.phase = "ending", !.endReason = "error"]
ModelToolCall ==
    /\ s.phase = "model" /\ ~s.cancel /\ s.round = 0 /\ Scenario # "chat"
    /\ ~(Scenario = "retry" /\ s.attempt = 0 /\ ~s.transientSeen)
    /\ s' = [s EXCEPT !.phase = "call"]
CommitToolCall ==
    /\ s.phase = "call" /\ ~s.cancel
    /\ s' = [s EXCEPT !.callLogged = TRUE, !.phase = "approval"]
AllowTool ==
    /\ s.phase = "approval" /\ ~s.cancel
    /\ s' = [s EXCEPT !.phase = "dispatch"]
DispatchTool ==
    /\ s.phase = "dispatch" /\ (~s.cancel \/ Fault = "DispatchAfterCancel")
    /\ s' = [s EXCEPT !.phase = "tool",
        !.dispatched = IF s.authority \/ Fault = "SkipAuthority" THEN TRUE ELSE FALSE,
        !.dispatchWitness = IF s.authority \/ Fault = "SkipAuthority"
            THEN Append(@, [callLogged |-> s.callLogged, cancelled |-> s.cancel,
                            authority |-> s.authority])
            ELSE @,
        !.bodyDone = IF s.authority \/ Fault = "SkipAuthority" THEN FALSE ELSE TRUE]
RejectTool ==
    /\ s.phase = "approval" /\ ~s.cancel /\ Scenario = "all"
    /\ s' = [s EXCEPT !.bodyDone = TRUE, !.phase = "post-tool"]
RevokeOrNavigate ==
    /\ Scenario = "all" /\ s.authority
    /\ s' = [s EXCEPT !.authority = FALSE]

\* Body effects and the domain receipt are deliberately separate.
ApplyEffect ==
    /\ s.phase = "tool" /\ s.dispatched /\ ~s.bodyDone /\ s.effect = 0
    /\ s' = [s EXCEPT !.effect = 1]
BodyQuiesces ==
    /\ s.phase = "tool" /\ ~s.bodyDone
    /\ s' = [s EXCEPT !.bodyDone = TRUE, !.phase = "post-tool"]
RefusedBody ==
    /\ s.phase = "tool" /\ s.bodyDone /\ ~s.dispatched
    /\ s' = [s EXCEPT !.phase = "post-tool"]
PostProcess ==
    /\ s.phase = "post-tool"
    /\ s' = [s EXCEPT !.postDone = TRUE, !.phase = "result"]
CommitToolResult ==
    /\ s.phase = "result"
    /\ LET r == IF s.cancel \/ ~s.dispatched THEN "unknown" ELSE "domain-returned"
       IN s' = [s EXCEPT !.receipt = r, !.storedReceipt = r,
           !.receiptWitness = Append(@, r),
           !.phase = IF s.cancel THEN "ending" ELSE "preparing",
           !.endReason = IF s.cancel THEN "user-aborted" ELSE @,
           !.round = 1, !.attempt = 0, !.prepared = FALSE]
ModelAnswer ==
    /\ s.phase = "model" /\ ~s.cancel
    /\ (s.round = 1 \/ Scenario \in {"all", "chat"})
    /\ ~(Scenario = "retry" /\ s.round = 1 /\ s.attempt = 0)
    /\ s' = [s EXCEPT !.phase = "ending", !.endReason = "completed"]

RequestStop ==
    /\ Scenario = "all" /\ ~s.cancel /\ ~s.formalEnd
    /\ s' = [s EXCEPT !.cancel = TRUE]
StopReceipt ==
    /\ s.cancel /\ ~s.cancelReceipt
    /\ s' = [s EXCEPT !.cancelReceipt = TRUE,
        !.formalEnd = IF Fault = "ReceiptIsEnd" THEN TRUE ELSE @]
ObserveStop ==
    /\ s.cancel /\ s.phase \notin {"tool", "post-tool", "result", "closing-call", "ending", "ended"}
    /\ s' = [s EXCEPT
        !.phase = IF s.callLogged /\ s.receipt = "none" THEN "closing-call" ELSE "ending",
        !.endReason = "user-aborted"]
RecoverUnstartedCall ==
    /\ s.phase = "closing-call" /\ ~s.dispatched
    /\ s' = [s EXCEPT !.receipt = "unknown", !.storedReceipt = "unknown",
        !.receiptWitness = Append(@, "unknown"), !.phase = "ending"]
StopDoesNotRollback ==
    /\ Fault = "RollbackEffect" /\ s.cancel /\ s.effect = 1
    /\ s' = [s EXCEPT !.effect = 0]
EarlyEnd ==
    /\ Fault = "EndBeforeQuiescence" /\ s.cancel /\ s.dispatched /\ ~s.bodyDone
    /\ s' = [s EXCEPT !.formalEnd = TRUE, !.phase = "ended",
        !.endWitness = Append(@, [bodyDone |-> s.bodyDone, postDone |-> s.postDone])]
FormalEnd ==
    /\ s.phase = "ending"
    /\ s' = [s EXCEPT !.formalEnd = TRUE, !.endPacket = TRUE, !.phase = "ended",
        !.endWitness = Append(@, [bodyDone |-> ~s.dispatched \/ s.bodyDone,
                                  postDone |-> ~s.dispatched \/ s.postDone])]

\* This carrier packet belongs to the original view epoch. Formal history
\* still exists when the old view no longer owns the live display.
SwitchView ==
    /\ Scenario = "all" /\ s.switches < 2
    /\ s' = [s EXCEPT !.switches = @ + 1, !.viewEpoch = @ + 1,
        !.viewSid = IF s.viewSid = 1 THEN 2 ELSE 1]
DeliverEndPacket ==
    /\ s.endPacket /\ ~s.packetDelivered
    /\ s' = [s EXCEPT !.packetDelivered = TRUE,
        !.publications = IF (s.viewSid = 1 /\ s.viewEpoch = 0) \/ Fault = "ForeignPacket"
            THEN Append(@, [sid |-> s.viewSid, epoch |-> s.viewEpoch]) ELSE @]

Next == BeginPreparation \/ PrepareAttempt \/ AppendInput \/ DispatchModel
        \/ ChangeConfig \/ ModelRetryableError
        \/ RetryAttempt \/ ModelFatalError \/ ModelToolCall \/ CommitToolCall
        \/ AllowTool \/ DispatchTool \/ RejectTool \/ RevokeOrNavigate \/ ApplyEffect
        \/ BodyQuiesces \/ RefusedBody \/ PostProcess \/ CommitToolResult
        \/ ModelAnswer \/ RequestStop \/ StopReceipt \/ ObserveStop \/ RecoverUnstartedCall
        \/ StopDoesNotRollback \/ EarlyEnd \/ FormalEnd \/ SwitchView \/ DeliverEndPacket
Spec == Init /\ [][Next]_vars
StableSpec == Spec /\ WF_vars(Next)

TypeOK ==
    /\ s.phase \in Phases /\ s.round \in 0..1 /\ s.attempt \in 0..1
    /\ s.config \in 0..1 /\ s.preparedRoute \in 0..1 /\ s.streamRoute \in 0..1
    /\ s.effect \in 0..2 /\ s.requestCount \in 0..4
    /\ s.inputLogs \in 0..1
    /\ s.switches \in 0..2 /\ s.viewEpoch \in 0..2 /\ s.viewSid \in {1, 2}
    /\ s.receipt \in {"none", "unknown", "domain-returned"}
PreparedAttemptPinned == s.phase = "model" => s.streamRoute = s.preparedRoute
InputBeforeModel == \A i \in 1..Len(s.attemptWitness) : s.attemptWitness[i].inputLogged
SelectionFixed == \A i \in 1..Len(s.attemptWitness) : s.attemptWitness[i].selection = "provider/model-a"
DurableCallBeforeBody ==
    \A i \in 1..Len(s.dispatchWitness) : s.dispatchWitness[i].callLogged
DispatchAuthority ==
    \A i \in 1..Len(s.dispatchWitness) :
        ~s.dispatchWitness[i].cancelled /\ s.dispatchWitness[i].authority
NoToolReplay == s.effect <= 1
ReceiptPreserved == Len(s.receiptWitness) > 0 => s.storedReceipt = s.receiptWitness[1]
ReceiptNotEnd == s.formalEnd => s.phase = "ended"
FormalCallClosed == s.formalEnd => (~s.callLogged \/ s.receipt # "none")
QuiescenceBeforeEnd ==
    \A i \in 1..Len(s.endWitness) : s.endWitness[i].bodyDone /\ s.endWitness[i].postDone
ViewOwned == \A i \in 1..Len(s.publications) :
    s.publications[i].sid = 1 /\ s.publications[i].epoch = 0
EffectMonotone == [][s.effect' >= s.effect]_vars
EventuallyEnds == <>s.formalEnd
=============================================================================
