------------------------- MODULE EvidenceProjection -------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Scenario, Fault
VARIABLE s
vars == <<s>>
Call(t, step) == [turn |-> t, step |-> step, id |-> "reused-id"]
First == Call(1, 1)
Targets == CASE Scenario = "identity" -> {First, Call(1, 2)}
             [] Scenario = "versions" -> {First, Call(2, 1)}
             [] OTHER -> {First}
Turns == {c.turn : c \in Targets}
Kinds == {"search", "read", "write", "file", "navigate"}
States == {"absent", "running", "succeeded", "failed", "unknown", "stopped", "empty"}
Receipt(kind) == [kind |-> kind, owner |-> "own"]
Receipts == {Receipt(k) : k \in {"returned", "empty", "failed", "incomplete", "rpc",
                                "attachment", "dispatched", "error", "canceled"}}
            \cup {[kind |-> "dispatched", owner |-> "foreign"]}
NoReceipt == Receipt("absent")
EmptyRecord == [created |-> FALSE, state |-> "absent", fact |-> "none",
                hasResult |-> FALSE, receipt |-> NoReceipt]
Key(c) == IF Fault = "CallIdOnly" THEN First ELSE c

Init ==
    s \in {[kind |-> kind, called |-> {}, consumed |-> {}, ended |-> {},
            activeTurn |-> 1, boundTurn |-> 1, historyUsed |-> FALSE,
            selected |-> 1, selectedOnce |-> FALSE,
            records |-> [c \in Targets |-> EmptyRecord],
            lateChanges |-> <<>>]
           : kind \in Kinds}

DomainState(kind, r) ==
    IF r.kind \in {"error", "canceled"} THEN
        IF kind \in {"search", "read"} THEN
            IF r.kind = "canceled" THEN "stopped" ELSE "failed"
        ELSE "unknown"
    ELSE IF kind = "search" THEN
        CASE r.kind = "returned" -> "succeeded"
          [] r.kind = "empty" -> "empty"
          [] OTHER -> "unknown"
    ELSE IF kind = "read" THEN
        CASE r.kind = "returned" -> "succeeded"
          [] r.kind = "empty" -> "empty"
          [] r.kind = "failed" -> "failed"
          [] OTHER -> "unknown"
    ELSE IF kind = "file" THEN
        IF r.kind = "attachment" THEN "succeeded" ELSE "unknown"
    ELSE IF kind = "navigate" THEN "unknown"
    \* "dispatched/own" abstracts a validated Native applied receipt: source
    \* matches, inputStopped=true, not unknown, not submission-attempted.
    \* It does NOT mean a bare RPC/dispatch acknowledgement.
    ELSE IF r.kind = "dispatched" /\ r.owner = "own" THEN "succeeded"
    ELSE "unknown"

DisplayedState(kind, r) ==
    IF Fault = "RpcSuccess" /\ r.kind = "rpc" THEN "succeeded"
    ELSE IF Fault = "FakeFile" /\ kind = "file" /\ r.kind = "returned" THEN "succeeded"
    ELSE IF Fault = "ForeignReceipt" /\ r.owner = "foreign" THEN "succeeded"
    ELSE DomainState(kind, r)
Fact(kind, r) ==
    IF Fault = "SearchIsFullText" /\ kind = "search" /\ r.kind = "returned" THEN "full-text"
    ELSE IF kind = "search" /\ r.kind = "returned" THEN "snippet"
    ELSE IF kind = "read" /\ r.kind = "returned" THEN "returned-material"
    ELSE IF kind = "file" /\ r.kind = "attachment" THEN "attachment"
    ELSE IF kind = "write" /\ r.kind = "dispatched" /\ r.owner = "own" THEN "input-dispatched"
    ELSE "none"

FormalCall(c) ==
    /\ c \in Targets \ s.called
    /\ c.turn = s.activeTurn /\ c.turn \notin s.ended
    /\ s' = [s EXCEPT !.called = @ \cup {c},
        !.records[Key(c)] =
            IF @.created THEN @ ELSE [EmptyRecord EXCEPT !.created = TRUE, !.state = "running"]]

\* A result is an official event, not provider prose or a transport 200.
\* The original event may exist after end; only the execution-record projection
\* is suppressed. Host read receipts and exported file rows have other rules.
FormalResult(c, r) ==
    /\ c \in s.called \ s.consumed
    /\ r \in Receipts
    /\ LET key == Key(c)
           before == s.records[key]
           eligible == c.turn \notin s.ended \/ Fault = "LateAfterEnd"
           after == IF ~eligible \/ before.hasResult THEN before
                    ELSE [before EXCEPT !.state = DisplayedState(s.kind, r),
                          !.fact = Fact(s.kind, r), !.hasResult = TRUE, !.receipt = r]
       IN s' = [s EXCEPT !.consumed = @ \cup {c}, !.records[key] = after,
           !.lateChanges = IF c.turn \in s.ended THEN Append(@, [before |-> before, after |-> after]) ELSE @]

EndTurn(t, nonCompleted) ==
    /\ t = s.activeTurn /\ t \notin s.ended
    /\ s' = [s EXCEPT !.ended = @ \cup {t}, !.activeTurn = 0,
        !.records = [c \in Targets |->
            IF c.turn = t /\ s.records[c].created /\ ~s.records[c].hasResult
            THEN [s.records[c] EXCEPT !.state =
                IF s.kind \in {"read", "search"} /\ nonCompleted THEN "stopped" ELSE "unknown"]
            ELSE s.records[c]]]
StartSecond ==
    /\ Scenario = "versions" /\ s.activeTurn = 0 /\ 1 \in s.ended /\ 2 \notin s.ended
    /\ s' = [s EXCEPT !.activeTurn = 2, !.boundTurn = 2]
RestoreHistory ==
    /\ ~s.historyUsed
    /\ s' = [s EXCEPT !.boundTurn = 0, !.historyUsed = TRUE]
ChooseVersion ==
    /\ Scenario = "versions" /\ ~s.selectedOnce
    /\ s' = [s EXCEPT !.selected = 2, !.selectedOnce = TRUE]

Visible ==
    {c \in Targets : s.records[c].created /\ (c.turn = s.selected \/ Fault = "WrongVersion")}
VisibleState(c) ==
    IF s.records[c].state = "running"
       /\ ~(c.turn = s.boundTurn /\ c.turn = s.activeTurn)
       /\ Fault # "HistoryIsLive" THEN "unknown"
    ELSE s.records[c].state

Next == (\E c \in Targets : FormalCall(c))
        \/ (\E c \in Targets, r \in Receipts : FormalResult(c, r))
        \/ (\E t \in Turns, nonCompleted \in BOOLEAN : EndTurn(t, nonCompleted))
        \/ StartSecond \/ RestoreHistory \/ ChooseVersion
Spec == Init /\ [][Next]_vars
TypeOK ==
    /\ s.kind \in Kinds /\ s.called \subseteq Targets /\ s.consumed \subseteq s.called
    /\ s.ended \subseteq Turns /\ s.activeTurn \in Turns \cup {0}
    /\ s.boundTurn \in Turns \cup {0} /\ s.selected \in Turns
    /\ \A c \in Targets : s.records[c].state \in States
NoIdentityCollision == \A a, b \in s.called : Key(a) = Key(b) => a = b
DomainReceiptRequired ==
    \A c \in Targets : s.records[c].state = "succeeded" =>
        DomainState(s.kind, s.records[c].receipt) = "succeeded"
NoFullTextClaim == \A c \in Targets : s.records[c].fact # "full-text"
RealFileReceipt ==
    s.kind = "file" => \A c \in Targets :
        s.records[c].state = "succeeded" => s.records[c].receipt.kind = "attachment"
NoForeignSuccess ==
    \A c \in Targets : s.records[c].receipt.owner = "foreign" => s.records[c].state # "succeeded"
EndedProjectionStable ==
    \A i \in 1..Len(s.lateChanges) : s.lateChanges[i].before = s.lateChanges[i].after
NoHistoricalLiveness ==
    \A c \in Visible : VisibleState(c) = "running" =>
        c.turn = s.boundTurn /\ c.turn = s.activeTurn
SelectedVersionOnly == \A c \in Visible : c.turn = s.selected
=============================================================================
