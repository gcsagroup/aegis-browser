----------------------- MODULE BrowserReadScopeHandoff -----------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC
CONSTANTS Scenario, Fault
VARIABLE r
vars == <<r>>

CaseNames == {"same-doc", "new-doc", "new-tab", "activate", "unknown", "not-shown",
              "unshared", "unowned", "cross", "foreign-proof", "legacy", "container"}
Cases == IF Scenario = "all" THEN CaseNames
         ELSE IF Scenario = "same" THEN {"same-doc"}
         ELSE IF Scenario = "cross" THEN {"cross"} ELSE {"new-doc"}
Disturbances == IF Scenario = "all" THEN {"none", "stop", "owner", "sid", "rid", "selection", "sharing",
                                         "foreign", "sibling", "membership", "revision", "grant", "later"}
               ELSE IF Scenario = "selection-aba" THEN {"selection"}
               ELSE IF Scenario = "sharing-aba" THEN {"sharing"}
               ELSE IF Scenario = "late-stop" THEN {"stop"}
               ELSE IF Scenario \in {"foreign", "sibling", "membership"} THEN {Scenario}
               ELSE {"none"}
Mode == IF r.case = "new-tab" THEN "new" ELSE IF r.case = "activate" THEN "activate" ELSE "current"
Committed == r.case # "unknown"
Shown == r.case # "not-shown"
FinalDoc == IF r.case = "same-doc" THEN 0 ELSE 1
FinalURL == IF r.case = "cross" THEN "cross-final" ELSE "same-final"
Owned == r.ownerLive /\ r.sid = "sid1" /\ r.rid = "rid1" /\ r.proofRID = "rid1" /\ r.container
BeforeEligible == Mode = "current" /\ r.case # "legacy" /\ r.case # "unshared" /\ r.ownerLive
BeforeSet == {"A", "B"}
GuardKeys == {"owner", "operation", "target", "origin", "selection", "sharing", "membership",
              "siblings", "grant", "revision", "stop", "proofCurrent"}

Init == \E c \in Cases, d \in Disturbances :
  r = [case |-> c, disturbance |-> d, phase |-> "ready", disturbed |-> FALSE,
       ownerLive |-> c # "unowned", sid |-> "sid1", rid |-> "rid1",
       proofRID |-> IF c = "foreign-proof" THEN "rid2" ELSE "rid1", container |-> TRUE,
       stopped |-> FALSE, selectionEpoch |-> 0, sharingEpoch |-> 0, active |-> "A",
       shared |-> BeforeSet, sibling |-> 0, sourceRevision |-> 0, bindingGrant |-> 0,
       haveBefore |-> FALSE, nativeLease |-> TRUE, nativeCommit |-> FALSE,
       actualDoc |-> 0, actualStamp |-> "old", actualURL |-> "old",
       proofAvailable |-> FALSE, proofDoc |-> 0, proofStamp |-> "none", proofURL |-> "none",
       catalogDoc |-> 0, catalogStamp |-> "none", catalogURL |-> "none",
       catalogSet |-> {}, catalogSibling |-> 0, catalogRevision |-> 0,
       pinIssued |-> FALSE, readVersion |-> 0, readPerformed |-> FALSE, readSafe |-> TRUE,
       cuEnded |-> FALSE, cuEverEnded |-> FALSE, cuAuthorized |-> FALSE,
       witness |-> [g \in GuardKeys |-> TRUE], last |-> "init"]

Begin == /\ r.phase = "ready"
         /\ r' = [r EXCEPT !.haveBefore = BeforeEligible, !.cuEnded = TRUE,
                    !.cuEverEnded = TRUE, !.proofAvailable = FALSE, !.phase = "inflight", !.last = "retire-old-CU"]
\* Physical commit is not rolled back by cancellation or a rejected read handoff.
FinishNative == /\ r.phase = "inflight"
  /\ r' = [r EXCEPT !.nativeCommit = Committed,
    !.actualDoc = IF Mode = "current" /\ Committed THEN FinalDoc ELSE @,
    !.actualStamp = IF Mode = "current" /\ Committed THEN "owned" ELSE @,
    !.actualURL = IF Mode = "current" /\ Committed THEN FinalURL ELSE @,
    !.container = r.case # "container",
    !.sourceRevision = IF Mode = "current" /\ Committed THEN @ + 1 ELSE @,
    !.proofAvailable = Mode = "current" /\ r.case # "legacy" /\ Committed /\ Shown /\ r.nativeLease /\ r.ownerLive /\ ~r.stopped
                       /\ r.selectionEpoch = 0 /\ r.active = "A" /\ r.sid = "sid1" /\ r.rid = "rid1" /\ r.case # "container",
    !.proofDoc = FinalDoc, !.proofStamp = "owned", !.proofURL = FinalURL,
    !.phase = "reply", !.last = "private-current-commit"]
Reply == /\ r.phase = "reply" /\ r' = [r EXCEPT !.phase = "catalog", !.last = "receive-one-RPC"]
Catalog == /\ r.phase = "catalog"
  /\ r' = [r EXCEPT !.catalogDoc = r.actualDoc, !.catalogStamp = r.actualStamp,
    !.catalogURL = r.actualURL, !.catalogSet = r.shared, !.catalogSibling = r.sibling,
    !.catalogRevision = r.sourceRevision, !.phase = "authorize", !.last = "fresh-catalog"]

\* proofDoc is an abstraction of Native navigation-id/committed-document/entry
\* ownership bound into targetStamp, NOT a new wire field or physical-doc lock.
Truth == [owner |-> Owned,
  operation |-> r.haveBefore /\ Mode = "current" /\ Committed /\ Shown /\ r.case # "legacy",
  target |-> r.catalogDoc = r.proofDoc /\ r.catalogStamp = r.proofStamp /\ r.catalogURL = r.proofURL
             /\ r.actualDoc = r.catalogDoc /\ r.actualStamp = r.catalogStamp /\ r.actualURL = r.catalogURL,
  origin |-> r.case # "cross", selection |-> r.selectionEpoch = 0 /\ r.active = "A",
  sharing |-> r.sharingEpoch = 0, membership |-> r.catalogSet = BeforeSet /\ r.shared = r.catalogSet,
  siblings |-> r.catalogSibling = 0 /\ r.sibling = r.catalogSibling,
  grant |-> r.bindingGrant = 0, revision |-> r.catalogRevision = r.sourceRevision,
  stop |-> ~r.stopped, proofCurrent |-> r.proofAvailable]
Gate(g) == Truth[g] \/ Fault = "skip-" \o g
Allowed == \A g \in GuardKeys : Gate(g)
ABAReady == (Scenario # "selection-aba" \/ r.selectionEpoch = 2)
            /\ (Scenario # "sharing-aba" \/ r.sharingEpoch = 2)
InstallWindow == ABAReady /\ (Scenario # "late-stop" \/ r.stopped)
Authorize == /\ r.phase = "authorize" /\ ABAReady /\ Allowed
             /\ r' = [r EXCEPT !.pinIssued = TRUE, !.phase = "install", !.last = "authorize-existing-read-set"]
InstallRead == /\ r.phase = "install" /\ InstallWindow /\ Allowed
  /\ r' = [r EXCEPT !.readVersion = 1, !.witness = Truth,
    !.cuEnded = IF Fault = "revive-cu" THEN FALSE ELSE @,
    !.cuAuthorized = IF Fault = "revive-cu" THEN TRUE ELSE @,
    !.phase = "read", !.last = "publish-new-read-version"]
Reject == /\ r.phase \in {"authorize", "install"} /\ ABAReady /\ ~Allowed
          /\ r' = [r EXCEPT !.phase = "done", !.last = "reject-read-keep-browser-fact"]
Read == /\ r.phase = "read" /\ (\A g \in GuardKeys : Truth[g])
        /\ r' = [r EXCEPT !.readPerformed = TRUE, !.readSafe = \A g \in GuardKeys : Truth[g],
                           !.phase = "done", !.last = "consume-read-only"]
RetireRead == /\ r.phase = "read" /\ ~(\A g \in GuardKeys : Truth[g])
              /\ r' = [r EXCEPT !.phase = "done", !.last = "retire-stale-read"]

\* One outside change per trace. Restoration uses a new epoch even when the
\* selected tab/shared set looks identical. Physical navigation may still finish.
Disturb == /\ ~r.disturbed /\ r.disturbance # "none"
  /\ r.phase \in {"inflight", "reply", "catalog", "authorize", "install", "read"}
  /\ (Scenario # "late-stop" \/ r.phase = "install")
  /\ (r.disturbance # "revision" \/ r.phase \in {"install", "read"})
  /\ r' = [r EXCEPT !.disturbed = TRUE,
    !.stopped = @ \/ r.disturbance = "stop",
    !.ownerLive = @ /\ r.disturbance # "owner",
    !.sid = IF r.disturbance = "sid" THEN "sid2" ELSE @,
    !.rid = IF r.disturbance = "rid" THEN "rid2" ELSE @,
    !.selectionEpoch = IF r.disturbance = "selection" THEN 1 ELSE @,
    !.active = IF r.disturbance = "selection" THEN "B" ELSE @,
    !.sharingEpoch = IF r.disturbance = "sharing" THEN 1 ELSE @,
    !.shared = IF r.disturbance = "sharing" THEN {"A"} ELSE IF r.disturbance = "membership" THEN {"A", "B", "C"} ELSE @,
    !.sibling = IF r.disturbance = "sibling" THEN 1 ELSE @,
    !.bindingGrant = IF r.disturbance = "grant" THEN 1 ELSE @,
    !.actualDoc = IF r.disturbance = "foreign" THEN 2 ELSE @,
    !.actualStamp = IF r.disturbance = "foreign" THEN "foreign" ELSE @,
    !.nativeLease = @ /\ r.disturbance # "foreign",
    !.sourceRevision = IF r.disturbance \in {"sharing", "membership", "sibling", "foreign", "revision"} THEN @ + 1 ELSE @,
    !.proofAvailable = @ /\ r.disturbance # "later", !.last = "outside-change"]
RestoreSelection == /\ r.selectionEpoch = 1 /\ r.phase # "done"
  /\ r' = [r EXCEPT !.selectionEpoch = 2, !.active = "A", !.last = "selection-back-ABA"]
RestoreSharing == /\ r.sharingEpoch = 1 /\ r.phase # "done"
  /\ r' = [r EXCEPT !.sharingEpoch = 2, !.shared = BeforeSet, !.sourceRevision = @ + 1, !.last = "sharing-back-ABA"]

Next == Begin \/ FinishNative \/ Reply \/ Catalog \/ Authorize \/ InstallRead \/ Reject
        \/ Read \/ RetireRead \/ Disturb \/ RestoreSelection \/ RestoreSharing
Spec == Init /\ [][Next]_vars
TypeOK == /\ r.case \in CaseNames /\ r.phase \in {"ready", "inflight", "reply", "catalog", "authorize", "install", "read", "done"}
          /\ r.readVersion \in 0..1 /\ r.bindingGrant \in 0..1 /\ r.actualDoc \in 0..2 /\ r.catalogDoc \in 0..2
          /\ r.selectionEpoch \in 0..2 /\ r.sharingEpoch \in 0..2 /\ r.sourceRevision \in 0..3
          /\ r.witness \in [GuardKeys -> BOOLEAN]
Installed(g) == r.readVersion = 0 \/ r.witness[g]
InstalledReadOwned == Installed("owner")
InstalledReadCommittedCurrent == Installed("operation")
InstalledReadTargetExact == Installed("target")
InstalledReadSameOrigin == Installed("origin")
InstalledReadSelectionFresh == Installed("selection")
InstalledReadSharingFresh == Installed("sharing")
InstalledReadSetExact == Installed("membership")
InstalledReadSiblingsUnchanged == Installed("siblings")
InstalledReadGrantFresh == Installed("grant")
InstalledReadSourceFresh == Installed("revision")
InstalledReadNotStopped == Installed("stop")
InstalledReadProofCurrent == Installed("proofCurrent")
NoCuResurrection == ~r.cuEverEnded \/ r.cuEnded
NoCUGrantFromRead == ~r.cuAuthorized
ConsumedReadIsSafe == ~r.readPerformed \/ r.readSafe
NoSameDocumentReadWitness == ~(r.case = "same-doc" /\ r.readVersion = 1 /\ r.pinIssued)
NoNewDocumentReadWitness == ~(r.case = "new-doc" /\ r.readVersion = 1 /\ r.catalogDoc = 1 /\ r.pinIssued)
=============================================================================
