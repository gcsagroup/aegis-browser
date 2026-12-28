---------------------- MODULE ReadSuccessorRecovery ----------------------
EXTENDS Integers, FiniteSets, Sequences

CONSTANTS MaxUpdates, OldDoc, TargetDoc, OtherDoc, Fault
\* Doc constants are full-scope keys, including full URL, not bare physical IDs.
VARIABLE r
vars == <<r>>
Versions == 0..MaxUpdates
Phases == {"reading", "facts-sync", "awaiting", "renewing", "retry", "captured", "done", "closed"}
OutsideKinds == {"stop", "revoke", "cancel", "owner", "other-document", "foreign-target", "wrong-fact", "barrier-failure"}
FrameKinds == {"read-error", "pending", "ready", "barrier"}
Frame(kind, version) == [kind |-> kind, version |-> version]

Eligible == r.live /\ ~r.closed /\ r.ownerCurrent /\ r.scopeCurrent
            /\ r.permissionEpoch = r.proofEpoch /\ r.physicalDoc = r.provedDoc
Output(body) == [bodyVersion |-> body, sourceVersion |-> r.source,
                 pinsVersion |-> r.pins, ackVersion |-> r.ack,
                 readyVersion |-> r.readySeen, authorized |-> Eligible,
                 physicalDoc |-> r.physicalDoc]

\* Start after one owned browser navigation's proof and initial ACK/pins.
\* The Client still caches the pre-navigation document until refresh commits.
Init == r = [phase |-> "reading", live |-> TRUE, closed |-> FALSE,
             ownerCurrent |-> TRUE, scopeCurrent |-> TRUE,
             permissionEpoch |-> 0, proofEpoch |-> 0,
             cachedDoc |-> OldDoc, provedDoc |-> TargetDoc, physicalDoc |-> TargetDoc,
             source |-> 0, ack |-> 0, pins |-> 0, pendingSeen |-> 0, readySeen |-> 0,
             factPhase |-> "browser-ready", readAt |-> 0, issued |-> {0},
             cancelled |-> {}, errorsSeen |-> {}, reported |-> {}, drained |-> {}, retry |-> 0,
             wire |-> <<>>, pendingSent |-> {}, readySent |-> {},
             successorKnown |-> FALSE, barriers |-> 0, barrierQueued |-> FALSE,
             caughtBeforeFact |-> FALSE, firstCatchHadSuccessor |-> FALSE,
             body |-> -1, hasOutput |-> FALSE,
             output |-> [bodyVersion |-> 0, sourceVersion |-> 0, pinsVersion |-> 0,
                         ackVersion |-> 0, readyVersion |-> 0,
                         authorized |-> FALSE, physicalDoc |-> TargetDoc],
             firstQualified |-> FALSE,
             latched |-> 0, retiredFrom |-> "none",
             intervention |-> "none"]

\* A real same-document update can change body version without changing its
\* physical document key or full URL. Cancellation and typed facts are separate.
SourceUpdate ==
  /\ Eligible /\ r.phase \notin {"done", "closed"} /\ r.source < MaxUpdates
  /\ LET capturing == r.phase = "reading" /\ r.readAt >= 0
         coalescing == capturing \/ r.phase \in {"facts-sync", "awaiting"}
     IN r' = [r EXCEPT !.source = @ + 1,
               !.wire = IF capturing /\ r.readAt \notin r.cancelled
                         THEN Append(@, Frame("read-error", r.readAt)) ELSE @,
               !.cancelled = IF capturing THEN @ \cup {r.readAt} ELSE @,
               !.retiredFrom = IF coalescing THEN @ ELSE r.phase,
               !.phase = IF coalescing THEN @ ELSE "closed",
               !.live = IF coalescing THEN @ ELSE FALSE,
               !.closed = @ \/ ~coalescing]

InputAck ==
  /\ r.ack < r.source
  /\ r' = [r EXCEPT !.ack = r.source,
             !.live = IF Fault = "revive-after-stop" /\ r.intervention = "stop"
                       THEN TRUE ELSE @]

\* Native writes and Client receives are distinct. FIFO preserves only frames
\* already written before a later catalog reply, never a future unproduced Ready.
SendPending ==
  /\ r.source > 0 /\ r.source \notin r.pendingSent /\ r.source \notin r.readySent
  /\ r' = [r EXCEPT !.pendingSent = @ \cup {r.source},
             !.wire = Append(@, Frame("pending", r.source)),
             !.firstQualified = @ \/ (Eligible /\ r.retry = 0
               /\ 0 \in r.cancelled /\ ~r.barrierQueued)]

SendReady ==
  /\ r.source > 0 /\ r.ack = r.source /\ r.source \notin r.readySent
  /\ r' = [r EXCEPT !.readySent = @ \cup {r.source},
             !.wire = Append(@, Frame("ready", r.source)),
             !.firstQualified = @ \/ (Eligible /\ r.retry = 0
               /\ 0 \in r.cancelled /\ ~r.barrierQueued)]

ReceiveReadError ==
  /\ Len(r.wire) > 0 /\ Head(r.wire).kind = "read-error"
  /\ r' = [r EXCEPT !.errorsSeen = @ \cup {Head(r.wire).version}, !.wire = Tail(@)]

ReceivePending ==
  /\ Len(r.wire) > 0 /\ Head(r.wire).kind = "pending"
  /\ LET version == Head(r.wire).version
         currentFact == Eligible /\ version >= r.pendingSeen /\ version >= r.readySeen
     IN r' = [r EXCEPT !.wire = Tail(@),
               !.pendingSeen = IF currentFact THEN version ELSE @,
               !.factPhase = IF currentFact THEN "pending" ELSE @,
               !.successorKnown = @ \/ currentFact]

\* A direct Ready and Pending -> Ready are both legal; oldDoc is provedDoc,
\* not cachedDoc. Equal/stale duplicates are abstracted, not new read attempts.
ReceiveReady ==
  /\ Len(r.wire) > 0 /\ Head(r.wire).kind = "ready"
  /\ LET version == Head(r.wire).version
         currentFact == Eligible /\ version >= r.pendingSeen /\ version >= r.readySeen
         selectedBaseline == IF Fault = "cached-old-baseline" THEN r.cachedDoc ELSE r.provedDoc
         wronglyReject == currentFact /\ selectedBaseline # TargetDoc
     IN r' = [r EXCEPT !.wire = Tail(@),
               !.readySeen = IF currentFact THEN version ELSE @,
               !.factPhase = IF currentFact THEN "ready" ELSE @,
               !.successorKnown = @ \/ (currentFact /\ ~wronglyReject),
               !.retiredFrom = IF wronglyReject THEN r.phase ELSE @,
               !.phase = IF wronglyReject THEN "closed" ELSE @,
               !.closed = @ \/ wronglyReject,
               !.live = IF wronglyReject THEN FALSE ELSE @]

ReportReadCancellation ==
  /\ r.phase = "reading" /\ r.readAt \in r.errorsSeen \ r.reported
  /\ Eligible
  /\ LET endNow == r.retry = 1 \/ (Fault = "skip-facts-sync" /\ ~r.successorKnown)
         sync == ~endNow /\ ~r.successorKnown
     IN r' = [r EXCEPT !.reported = @ \cup {r.readAt}, !.readAt = -1,
               !.retiredFrom = IF endNow THEN r.phase ELSE @,
               !.firstCatchHadSuccessor = IF r.retry = 0 THEN r.successorKnown ELSE @,
               !.caughtBeforeFact = @ \/ sync,
               !.barriers = IF sync THEN @ + 1 ELSE @,
               !.retry = IF ~endNow /\ ~sync THEN 1 ELSE @,
               !.latched = IF ~endNow THEN -1 ELSE @,
               !.phase = IF endNow THEN "closed" ELSE IF sync THEN "facts-sync" ELSE "awaiting",
               !.live = IF endNow THEN FALSE ELSE @,
               !.closed = @ \/ endNow]

QueueCatalogReply ==
  /\ r.phase = "facts-sync" /\ r.barriers = 1 /\ ~r.barrierQueued
  /\ r' = [r EXCEPT !.wire = Append(@, Frame("barrier", r.source)), !.barrierQueued = TRUE]

ReceiveCatalogReply ==
  /\ Len(r.wire) > 0 /\ Head(r.wire).kind = "barrier"
  /\ LET waiting == r.phase = "facts-sync"
         proceed == waiting /\ Eligible /\ r.successorKnown
         endNow == waiting /\ ~proceed
     IN r' = [r EXCEPT !.wire = Tail(@),
               !.phase = IF proceed THEN "awaiting" ELSE IF endNow THEN "closed" ELSE @,
               !.retry = IF proceed THEN 1 ELSE @,
               !.retiredFrom = IF endNow THEN r.phase ELSE @,
               !.live = IF endNow THEN FALSE ELSE @,
               !.closed = @ \/ endNow]

FactsSyncFails ==
  /\ Eligible /\ r.phase = "facts-sync"
  /\ r' = [r EXCEPT !.retiredFrom = r.phase, !.phase = "closed", !.closed = TRUE,
             !.live = FALSE, !.intervention = "barrier-failure"]

LatchReadyRevision ==
  /\ Eligible /\ r.phase = "awaiting"
  /\ r.successorKnown /\ r.ack = r.source /\ r.readySeen = r.source /\ r.factPhase = "ready"
  /\ r' = [r EXCEPT !.latched = r.source, !.phase = "renewing"]

\* A previous Ready may wake a waiter after a newer Pending has arrived.
\* Keeping that pending phase is safe; an already-resuming phase check may close.
RejectSupersededAckWait ==
  /\ Eligible /\ r.phase = "awaiting" /\ r.readySeen > 0
  /\ r.factPhase = "pending"
  /\ r' = [r EXCEPT !.retiredFrom = r.phase, !.closed = TRUE,
             !.live = FALSE, !.phase = "closed"]

RenewReadGrant ==
  /\ Eligible /\ r.phase = "renewing"
  /\ r.latched = r.source
  /\ r.ack = r.source /\ r.readySeen = r.source
  /\ r' = [r EXCEPT !.pins = IF Fault = "skip-fresh-pins" THEN @ ELSE r.source,
             !.phase = "retry"]

StartFreshRead ==
  /\ Eligible /\ r.phase = "retry" /\ r.pins = r.source
  /\ r.latched = r.source
  /\ r.ack = r.source /\ r.readySeen = r.source
  /\ r' = [r EXCEPT !.readAt = r.source, !.issued = @ \cup {r.source},
             !.phase = "reading"]

CurrentReadReturns ==
  /\ Eligible /\ r.phase = "reading" /\ r.readAt = r.source
  /\ r.readAt \notin r.cancelled /\ r.pins = r.source
  /\ r.ack = r.source /\ r.readySeen = r.source
  /\ r' = [r EXCEPT !.body = r.readAt, !.readAt = -1, !.phase = "captured"]

PublishCurrentMaterial ==
  /\ Eligible /\ r.phase = "captured" /\ r.body = r.source
  /\ r.pins = r.source /\ r.ack = r.source /\ r.readySeen = r.source
  /\ r' = [r EXCEPT !.output = Output(r.body), !.hasOutput = TRUE, !.cachedDoc = r.provedDoc,
             !.phase = "done"]

\* A cancelled APC may arrive late. Draining it never replaces a fresh read.
LateOldAPC ==
  \E old \in r.reported \ r.drained:
    LET wronglyPublish == Fault = "accept-old-body" /\ Eligible
                           /\ r.phase # "done"
    IN r' = [r EXCEPT !.drained = @ \cup {old},
              !.output = IF wronglyPublish THEN Output(old) ELSE @,
              !.hasOutput = IF wronglyPublish THEN TRUE ELSE @,
              !.phase = IF wronglyPublish THEN "done" ELSE @]

\* One independent authority/scope loss. Later ACK/facts cannot restore it.
OutsideEvent ==
  /\ r.intervention = "none" /\ r.phase \notin {"done", "closed"}
  /\ \E kind \in OutsideKinds \ {"wrong-fact", "barrier-failure"}:
       r' = [r EXCEPT !.intervention = kind, !.live = FALSE, !.closed = TRUE,
               !.retiredFrom = r.phase,
               !.phase = "closed",
               !.permissionEpoch = IF kind = "revoke" THEN 1 ELSE @,
               !.ownerCurrent = IF kind = "owner" THEN FALSE ELSE @,
               !.scopeCurrent = IF kind \in {"other-document", "foreign-target"} THEN FALSE ELSE @,
               !.physicalDoc = IF kind = "foreign-target" THEN OtherDoc ELSE @]

WrongOldDocumentFact ==
  /\ r.intervention = "none" /\ r.source > 0
  /\ r.phase \notin {"done", "closed"}
  /\ r' = [r EXCEPT !.intervention = "wrong-fact", !.live = FALSE,
             !.retiredFrom = r.phase,
             !.closed = TRUE, !.phase = "closed"]

UnexplainedReadError ==
  /\ r.phase = "reading" /\ r.readAt = r.source /\ Eligible
  /\ r.readAt \notin r.cancelled
  /\ r' = [r EXCEPT !.cancelled = @ \cup {r.readAt},
             !.wire = Append(@, Frame("read-error", r.readAt))]

Next == SourceUpdate \/ InputAck \/ SendPending \/ SendReady
        \/ ReceiveReadError \/ ReceivePending \/ ReceiveReady
        \/ ReportReadCancellation \/ QueueCatalogReply \/ ReceiveCatalogReply
        \/ FactsSyncFails \/ LatchReadyRevision
        \/ RejectSupersededAckWait \/ RenewReadGrant
        \/ StartFreshRead \/ CurrentReadReturns \/ PublishCurrentMaterial
        \/ LateOldAPC \/ OutsideEvent \/ WrongOldDocumentFact \/ UnexplainedReadError
Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ r.phase \in Phases /\ r.live \in BOOLEAN /\ r.closed \in BOOLEAN
  /\ r.ownerCurrent \in BOOLEAN /\ r.scopeCurrent \in BOOLEAN
  /\ r.permissionEpoch \in 0..1 /\ r.proofEpoch = 0
  /\ r.provedDoc = TargetDoc /\ r.cachedDoc \in {OldDoc, TargetDoc}
  /\ r.physicalDoc \in {TargetDoc, OtherDoc}
  /\ r.source \in Versions /\ r.ack \in Versions /\ r.pins \in Versions
  /\ r.pendingSeen \in Versions /\ r.readySeen \in Versions
  /\ r.factPhase \in {"browser-ready", "pending", "ready"}
  /\ r.readAt \in {-1} \cup Versions /\ r.body \in {-1} \cup Versions
  /\ r.issued \subseteq Versions /\ r.cancelled \subseteq Versions
  /\ r.errorsSeen \subseteq r.cancelled /\ r.reported \subseteq r.errorsSeen
  /\ r.drained \subseteq r.reported
  /\ r.wire \in Seq([kind: FrameKinds, version: Versions]) /\ Len(r.wire) <= 7
  /\ r.pendingSent \subseteq Versions /\ r.readySent \subseteq Versions
  /\ r.successorKnown \in BOOLEAN /\ r.barriers \in 0..1 /\ r.barrierQueued \in BOOLEAN
  /\ r.caughtBeforeFact \in BOOLEAN /\ r.firstCatchHadSuccessor \in BOOLEAN
  /\ r.retry \in 0..1 /\ r.firstQualified \in BOOLEAN
  /\ r.latched \in {-1} \cup Versions /\ r.retiredFrom \in {"none"} \cup Phases
  /\ r.intervention \in {"none"} \cup OutsideKinds
  /\ r.hasOutput \in BOOLEAN
  /\ r.output \in [bodyVersion: Versions, sourceVersion: Versions,
       pinsVersion: Versions, ackVersion: Versions, readyVersion: Versions,
       authorized: BOOLEAN, physicalDoc: {TargetDoc, OtherDoc}]

TerminationIsFinal == r.closed => ~r.live
SecondCaptureConflictCloses == (r.retry = 1 /\ r.reported \ {0} # {}) => r.closed
GuardedRevisionIsCurrent == r.phase \in {"renewing", "retry", "captured"}
  => r.latched = r.source
NoOldBodyPublished == r.hasOutput =>
  r.output.bodyVersion = r.output.sourceVersion
PublicationHasFreshAuthority == r.hasOutput =>
  /\ r.output.authorized /\ r.output.physicalDoc = r.provedDoc
  /\ r.output.pinsVersion = r.output.bodyVersion
  /\ r.output.ackVersion = r.output.bodyVersion
  /\ r.output.readyVersion = r.output.bodyVersion
  /\ r.output.bodyVersion \in r.issued
RetryHasFreshGrant == r.phase = "retry" => r.pins = r.source
NoUnneededFactsSync == r.barriers = 1 => ~r.firstCatchHadSuccessor
NoPrematureRetire ==
  ~(r.closed /\ r.firstQualified /\ r.retry = 0 /\ r.intervention = "none"
    /\ r.ownerCurrent /\ r.scopeCurrent /\ r.permissionEpoch = r.proofEpoch
    /\ r.retiredFrom \in {"reading", "facts-sync", "awaiting"})

\* Intentional invariant failures establish reachable finite success, not liveness.
NoStablePublication == ~(r.phase = "done" /\ r.retry = 0 /\ r.source = 0
                         /\ r.hasOutput /\ r.output.bodyVersion = 0)
NoRecoveredPublication == ~(r.phase = "done" /\ r.retry = 1 /\ r.source = 1
                            /\ r.readySeen = 1 /\ r.barriers = 1 /\ r.caughtBeforeFact
                            /\ 0 \in r.drained /\ 1 \in r.issued
                            /\ r.cachedDoc = r.provedDoc /\ r.hasOutput
                            /\ r.output.bodyVersion = 1)
NoCoalescedPublication == ~(r.phase = "done" /\ r.retry = 1 /\ r.source = 2
                            /\ r.pendingSeen = 2 /\ r.readySeen = 2
                            /\ 0 \in r.drained /\ 2 \in r.issued /\ 1 \notin r.issued
                            /\ r.hasOutput /\ r.output.bodyVersion = 2)
=============================================================================
