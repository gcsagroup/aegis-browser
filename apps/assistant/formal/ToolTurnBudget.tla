--------------------------- MODULE ToolTurnBudget ---------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Limit, MaxTurns, Scenario, Fault
VARIABLE s
vars == <<s>>

Turns == 1..MaxTurns
MaxStep == 2 * Limit + 1
Phases == {"ready", "batch", "closing-ready", "closing", "stopping", "end-actions", "ended", "cold"}
Active == s.phase \in {"ready", "batch", "closing-ready", "closing", "stopping", "end-actions"}
Closing == s.phase \in {"closing-ready", "closing"}
Init ==
  /\ s = [turn |-> 1, step |-> 1, rid |-> 1, steered |-> FALSE,
           backend |-> "plain", phase |-> "ready", seen |-> {}, used |-> 0,
           spent |-> [t \in Turns |-> {}], facts |-> {}, durableFacts |-> {}, exhausted |-> {},
           closingStep |-> 0, closingReason |-> "none", closingCause |-> "none", closingRuns |-> [t \in Turns |-> 0],
           listener |-> FALSE, live |-> TRUE, cancelled |-> FALSE,
           retired |-> FALSE, readbackReady |-> FALSE, readbacks |-> [t \in Turns |-> 0],
           width |-> 0, forcedCalls |-> 0, forcedResults |-> 0, closingEffect |-> FALSE,
           normalAnswer |-> FALSE, normalEndRevoked |-> FALSE, externalRevoked |-> FALSE,
           coldResumed |-> FALSE, crashed |-> FALSE]
  /\ TRUE

\* Backend is selected before the first local model action. No authority is
\* created by this selection: plain covers no-browser search/toy tool loops.
SelectBackend ==
  /\ s.phase = "ready" /\ s.step = 1 /\ s.used = 0 /\ s.backend = "plain"
  /\ Scenario = "all" \/ Scenario = "native-collision"
  /\ \E backend \in (IF Scenario = "native-collision" THEN {"native"} ELSE {"native", "workspace"}) :
       s' = [s EXCEPT !.backend = backend]

BeginBatch ==
  /\ s.phase = "ready" /\ ~s.cancelled /\ s.used < Limit /\ s.step < MaxStep
  /\ (Scenario # "native-collision" \/ s.backend = "native")
  /\ \E width \in {1, 2} :
       s' = [s EXCEPT !.phase = "batch", !.width = width,
             !.seen = @ \cup {s.step},
             !.used = @ + (IF s.step \in s.seen THEN 0 ELSE IF Fault = "per-call" THEN width ELSE 1),
             !.spent[s.turn] = @ \cup {s.step}]

\* A settled batch may be successful, denied, UNKNOWN_TOOL, or mixed. These
\* outcomes all consume the same one batch; "stopped" is the backend's fact.
\* Only non-concluding tool batches are in this model (current product tools).
SettleBatch ==
  /\ s.phase = "batch" /\ ~s.cancelled
  /\ \E outcome \in (IF Scenario = "native-collision"
                       THEN IF s.used = Limit THEN {"retired"} ELSE {"normal"}
                       ELSE IF Scenario = "progress" THEN {"normal"}
                       ELSE IF s.backend = "native" THEN {"normal", "retired"}
                       ELSE IF s.backend = "workspace" THEN {"normal", "stopped", "context"}
                       ELSE {"normal"}) :
       LET exhausted == s.used >= Limit \/ outcome = "context"
           closes == exhausted \/ outcome # "normal"
           reason == IF outcome = "stopped" THEN "stopped"
                     ELSE IF exhausted THEN "budget" ELSE IF outcome = "retired" THEN "retired" ELSE "none"
           listens == closes /\ s.backend = "workspace"
                      /\ ~(Fault = "miss-lifetime" /\ reason = "budget" /\ outcome # "context")
       IN s' = [s EXCEPT
           !.phase = IF closes THEN "closing-ready" ELSE "ready", !.step = @ + 1,
           !.facts = IF exhausted /\ Fault # "late-fact" THEN @ \cup {s.turn} ELSE @,
           !.exhausted = IF exhausted THEN @ \cup {s.turn} ELSE @,
           !.closingStep = IF closes THEN s.step + 1 ELSE 0,
           !.closingReason = reason,
           !.closingCause = IF outcome = "context" THEN "context" ELSE IF exhausted THEN "steps" ELSE "none",
           !.listener = listens,
           !.retired = outcome = "retired", !.live = IF outcome = "retired" THEN FALSE ELSE @]

\* Non-browser ordinary steering can be claimed at a later step of the SAME
\* official turn. The new RID has no ownership of the turn's counter.
OrdinarySteer ==
  /\ Scenario = "all" /\ s.phase \in {"ready", "batch"} /\ ~s.steered
  /\ s' = [s EXCEPT !.rid = 3 - @, !.steered = TRUE,
             !.seen = IF Fault = "rid-reset" THEN {} ELSE @,
             !.used = IF Fault = "rid-reset" THEN 0 ELSE @]

NativePrepareReadback ==
  /\ s.phase = "closing-ready" /\ s.retired /\ ~s.readbackReady /\ ~s.cancelled
  /\ s' = [s EXCEPT !.readbackReady = TRUE, !.readbacks[s.turn] = @ + 1,
             !.facts = IF Fault = "retired-erases-fact" THEN @ \ {s.turn} ELSE @]

BeginClosing ==
  /\ s.phase = "closing-ready" /\ ~s.cancelled
  /\ (~s.retired \/ s.readbackReady) /\ s.step = s.closingStep
  /\ s' = [s EXCEPT !.phase = "closing", !.closingRuns[s.turn] = @ + 1]

ClosingAnswer ==
  /\ s.phase = "closing" /\ ~s.cancelled
  /\ s' = [s EXCEPT !.phase = "stopping", !.normalAnswer = TRUE]

\* Even a known registered tool proposed in closing is formally settled by
\* the raw official executor against an empty toolSet, then the turn errors.
ForcedFinalTool ==
  /\ Scenario = "all" /\ s.phase = "closing" /\ ~s.cancelled
  /\ \E width \in {1, 2} :
       s' = [s EXCEPT !.phase = "stopping", !.forcedCalls = @ + width,
             !.forcedResults = @ + width, !.closingEffect = Fault = "closing-dispatch"]

\* External workspace abort invokes the attached listener synchronously.
\* Native retirement is internal (SettleBatch), not this event.
RevokeClosing ==
  /\ Scenario = "all" /\ Closing /\ s.backend = "workspace" /\ s.live
  /\ s' = [s EXCEPT !.live = FALSE, !.externalRevoked = TRUE,
             !.cancelled = IF s.listener THEN TRUE ELSE @,
             !.phase = IF s.listener THEN "stopping" ELSE @]

StopOrSteerClosing ==
  /\ Scenario = "all" /\ Active /\ s.phase # "end-actions"
  /\ s' = [s EXCEPT !.cancelled = TRUE, !.phase = "stopping"]

\* A normal no-tool answer does not consume the tool allowance. Scenario
\* progress requires the specified tool-bearing task until it reaches Limit.
OrdinaryAnswer ==
  /\ Scenario = "all" /\ s.phase = "ready" /\ ~s.cancelled
  /\ s' = [s EXCEPT !.phase = "stopping", !.normalAnswer = TRUE]

TurnStopping ==
  /\ s.phase = "stopping"
  /\ s' = [s EXCEPT !.phase = "end-actions", !.listener = IF Fault = "late-release" THEN @ ELSE FALSE]

EndActions ==
  /\ s.phase = "end-actions"
  /\ s' = [s EXCEPT !.phase = "ended", !.live = FALSE, !.listener = FALSE,
             !.normalEndRevoked = @ \/ (s.normalAnswer /\ s.listener),
             !.cancelled = @ \/ s.listener,
             !.seen = {}, !.used = 0, !.closingStep = 0, !.closingReason = "none", !.closingCause = "none"]

\* This transition explicitly receives NEW user input. There is no automatic
\* continuation transition from ended or a recovered old turn.
FreshInputNextTurn ==
  /\ Scenario = "all" /\ s.phase = "ended" /\ s.turn < MaxTurns
  /\ s' = [s EXCEPT !.turn = @ + 1, !.step = 1, !.rid = 1, !.steered = FALSE,
             !.phase = "ready", !.seen = {}, !.used = 0, !.closingStep = 0,
             !.closingReason = "none", !.closingCause = "none", !.listener = FALSE, !.live = TRUE, !.cancelled = FALSE,
             !.retired = FALSE, !.readbackReady = FALSE, !.width = 0,
             !.normalAnswer = FALSE, !.externalRevoked = FALSE]

\* session.append immediately owns a formal event. Physical storage remains
\* the official persistence service; Crash here requires its successful flush.
FlushFacts ==
  /\ Scenario = "all" /\ Active /\ s.facts # s.durableFacts
  /\ s' = [s EXCEPT !.durableFacts = s.facts]

\* Successfully flushed facts survive process death; volatile state does not.
Crash ==
  /\ Scenario = "all" /\ Active /\ s.turn \in s.durableFacts /\ ~s.crashed
  /\ s' = [s EXCEPT !.phase = "cold", !.seen = {}, !.used = 0,
             !.closingStep = 0, !.closingReason = "none", !.closingCause = "none", !.listener = FALSE,
             !.facts = s.durableFacts, !.retired = FALSE, !.readbackReady = FALSE, !.crashed = TRUE]

Recover ==
  /\ s.phase = "cold"
  /\ s' = [s EXCEPT !.phase = IF Fault = "cold-resume" THEN "closing-ready" ELSE "ended",
             !.closingStep = IF Fault = "cold-resume" THEN s.step ELSE 0,
             !.closingReason = IF Fault = "cold-resume" THEN "budget" ELSE "none",
             !.closingCause = IF Fault = "cold-resume" THEN "steps" ELSE "none",
             !.coldResumed = Fault = "cold-resume"]

Next == SelectBackend \/ BeginBatch \/ SettleBatch \/ OrdinarySteer \/ NativePrepareReadback
        \/ BeginClosing \/ ClosingAnswer \/ ForcedFinalTool \/ RevokeClosing
        \/ StopOrSteerClosing \/ OrdinaryAnswer \/ TurnStopping \/ EndActions
        \/ FreshInputNextTurn \/ FlushFacts \/ Crash \/ Recover
Spec == Init /\ [][Next]_vars
ProgressSpec == Init /\ [][Next]_vars /\ WF_vars(Next)

TypeOK ==
  /\ s.turn \in Turns /\ s.step \in 1..MaxStep /\ s.rid \in {1,2}
  /\ s.backend \in {"plain", "native", "workspace"} /\ s.phase \in Phases
  /\ s.seen \subseteq 1..MaxStep /\ s.used \in 0..(2 * Limit)
  /\ s.spent \in [Turns -> SUBSET (1..MaxStep)]
  /\ s.facts \subseteq Turns /\ s.durableFacts \subseteq Turns /\ s.exhausted \subseteq Turns
  /\ s.closingStep \in 0..MaxStep
  /\ s.closingReason \in {"none", "budget", "stopped", "retired"}
  /\ s.closingCause \in {"none", "steps", "context"}
  /\ s.closingRuns \in [Turns -> 0..2] /\ s.readbacks \in [Turns -> 0..2]
  /\ s.width \in {0,1,2} /\ s.forcedCalls \in 0..(2 * MaxTurns)
  /\ s.forcedResults \in 0..(2 * MaxTurns)
  /\ \A name \in {"steered", "listener", "live", "cancelled", "retired", "readbackReady",
                   "closingEffect", "normalAnswer", "normalEndRevoked", "externalRevoked", "coldResumed", "crashed"} :
        s[name] \in BOOLEAN

BatchCounting == Active => s.used = Cardinality(s.spent[s.turn])
BudgetFactImmediate == s.exhausted \subseteq s.facts
FactNotLost == s.durableFacts \subseteq s.facts
OneClosingStep == \A turn \in Turns : s.closingRuns[turn] <= 1
ClosingNoSideEffects == ~s.closingEffect /\ s.forcedCalls = s.forcedResults
RevokeStopsClosing == ~(s.externalRevoked /\ Closing)
NormalEndDoesNotRevoke == ~s.normalEndRevoked
ReadbackOnce == \A turn \in Turns : s.readbacks[turn] <= 1
ColdNoAutoResume == ~s.coldResumed
NoFurtherToolsAfterExhaustion == Active => Cardinality(s.spent[s.turn]) <= Limit
EventuallyClosed == <>(s.phase = "ended" /\ s.turn \in s.facts /\ s.closingRuns[s.turn] = 1)
NativeCollisionClosed == <>(s.phase = "ended" /\ s.retired /\ s.readbacks[s.turn] = 1
                            /\ s.turn \in s.facts /\ s.closingRuns[s.turn] = 1)
=============================================================================
