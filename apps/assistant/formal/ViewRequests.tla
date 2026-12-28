--------------------------- MODULE ViewRequests ---------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Views, Jobs, MaxEpoch, IgnoreScope, ReleaseForeign
VARIABLES epoch, context, open, disposed, requests, published, occupied
vars == <<epoch, context, open, disposed, requests, published, occupied>>
None == <<>>
Blank == [phase |-> "unused", view |-> CHOOSE v \in Views: TRUE,
          epoch |-> 0, context |-> 0, kind |-> "read"]
Init == /\ epoch = [v \in Views |-> 0] /\ context = epoch
        /\ open = [v \in Views |-> TRUE] /\ disposed = [v \in Views |-> FALSE]
        /\ requests = [j \in Jobs |-> Blank]
        /\ published = [v \in Views |-> None] /\ occupied = published
Fresh(j) == LET r == requests[j] IN
    ~disposed[r.view] /\ open[r.view] /\ r.epoch = epoch[r.view] /\ r.context = context[r.view]
\* Open/close, bind A/B/A, editor replacement and document changes invalidate
\* a generation. Old network work remains deliverable and is NOT rolled back.
Invalidate(v, isOpen, ctx) ==
    /\ ~disposed[v] /\ epoch[v] < MaxEpoch
    /\ epoch' = [epoch EXCEPT ![v] = @ + 1]
    /\ context' = [context EXCEPT ![v] = ctx]
    /\ open' = [open EXCEPT ![v] = isOpen]
    /\ published' = [published EXCEPT ![v] = None]
    /\ occupied' = [occupied EXCEPT ![v] = None]
    /\ UNCHANGED <<disposed, requests>>
Issue(j,v,k) ==
    /\ requests[j].phase = "unused" /\ open[v] /\ ~disposed[v]
    /\ occupied[v] = None /\ epoch[v] < MaxEpoch
    /\ epoch' = [epoch EXCEPT ![v] = @ + 1]
    /\ requests' = [requests EXCEPT ![j] = [phase |-> "waiting", view |-> v,
                        epoch |-> epoch[v]+1, context |-> context[v], kind |-> k]]
    /\ occupied' = [occupied EXCEPT ![v] = j]
    /\ published' = [published EXCEPT ![v] = None]
    /\ UNCHANGED <<context, open, disposed>>
\* A timeout wins the consumer race. Its original server operation can still
\* have committed: server transaction safety is checked by ModelSettings.
Timeout(j) ==
    /\ requests[j].phase = "waiting"
    /\ requests' = [requests EXCEPT ![j].phase = "timed-out"]
    /\ occupied' = IF occupied[requests[j].view] = j
                   THEN [occupied EXCEPT ![requests[j].view] = None] ELSE occupied
    /\ UNCHANGED <<epoch,context,open,disposed,published>>
Reply(j) ==
    /\ requests[j].phase \in {"waiting","timed-out"}
    /\ LET v == requests[j].view
           accept == IgnoreScope \/ (requests[j].phase = "waiting" /\ Fresh(j))
       IN /\ published' = IF accept THEN [published EXCEPT ![v] = <<requests[j].epoch,requests[j].context>>] ELSE published
          /\ occupied' = IF ReleaseForeign \/ occupied[v] = j THEN [occupied EXCEPT ![v] = None] ELSE occupied
    /\ requests' = [requests EXCEPT ![j].phase = "done"]
    /\ UNCHANGED <<epoch,context,open,disposed>>
Dispose(v) ==
    /\ ~disposed[v] /\ disposed' = [disposed EXCEPT ![v] = TRUE]
    /\ open' = [open EXCEPT ![v] = FALSE]
    /\ published' = [published EXCEPT ![v] = None]
    /\ occupied' = [occupied EXCEPT ![v] = None]
    /\ UNCHANGED <<epoch,context,requests>>
Next == (\E v \in Views, b \in BOOLEAN, c \in {0,1}: Invalidate(v,b,c))
     \/ (\E j \in Jobs,v \in Views,k \in {"state","discover","test","save","navigate","revoke"}: Issue(j,v,k))
     \/ (\E j \in Jobs: Timeout(j) \/ Reply(j)) \/ (\E v \in Views: Dispose(v))
NoStalePublication == \A v \in Views: published[v] # None =>
    (~disposed[v] /\ open[v] /\ published[v] = <<epoch[v],context[v]>>)
NoForeignBusyRelease == \A v \in Views: occupied[v] # None =>
    (requests[occupied[v]].view=v /\ requests[occupied[v]].epoch=epoch[v])
CurrentRequestKeepsBusy == \A j \in Jobs: (requests[j].phase="waiting" /\ Fresh(j)) => occupied[requests[j].view]=j
TypeOK == /\ epoch \in [Views -> 0..MaxEpoch] /\ context \in [Views -> {0,1}]
          /\ open \in [Views -> BOOLEAN] /\ disposed \in [Views -> BOOLEAN]
Spec == Init /\ [][Next]_vars
=============================================================================
