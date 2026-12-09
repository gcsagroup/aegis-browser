--------------------------- MODULE ModelSettings ---------------------------
EXTENDS Naturals, FiniteSets, TLC

\* Finite abstraction of one key replacement and one probe per Profile.
\* No key bytes, OS ACLs, HTTP implementation or model quality are proved here.
CONSTANTS Profiles, DeleteCommittedKey, AcceptOldProbe, ShareProfileKey, SplitRouteCommit
VARIABLES stage, savedRef, endpoint, keys, prepared, edit, closed, issued, probe, result, stale
vars == <<stage, savedRef, endpoint, keys, prepared, edit, closed, issued, probe, result, stale>>
None == <<>>

Init == /\ stage = [p \in Profiles |-> "Idle"]
        /\ savedRef = [p \in Profiles |-> 0] /\ endpoint = savedRef
        /\ keys = [p \in Profiles |-> {0}]
        /\ prepared = [p \in Profiles |-> None]
        /\ edit = savedRef /\ closed = [p \in Profiles |-> FALSE]
        /\ issued = closed /\ probe = prepared /\ result = closed /\ stale = FALSE

WriteFreshKey(p) ==
    /\ stage[p] = "Idle"
    /\ stage' = [stage EXCEPT ![p] = "KeyWritten"]
    /\ keys' = [keys EXCEPT ![p] = @ \cup {1}]
    /\ UNCHANGED <<savedRef, endpoint, prepared, edit, closed, issued, probe, result, stale>>

CommitRoute(p) ==
    /\ stage[p] = "KeyWritten"
    /\ stage' = [stage EXCEPT ![p] = "Committed"]
    /\ endpoint' = [endpoint EXCEPT ![p] = 1]
    /\ savedRef' = (IF SplitRouteCommit THEN savedRef ELSE [savedRef EXCEPT ![p] = 1])
    /\ UNCHANGED <<keys, prepared, edit, closed, issued, probe, result, stale>>

\* An error may be reported before OR after commit. Cleanup must not infer
\* that losing the receipt means the namespace write did not commit.
FinishOrLoseReceipt(p) ==
    /\ stage[p] \in {"KeyWritten", "Committed"}
    /\ stage' = [stage EXCEPT ![p] = "Done"]
    /\ keys' = (IF DeleteCommittedKey \/ savedRef[p] # 1
                 THEN [keys EXCEPT ![p] = @ \ {1}] ELSE keys)
    /\ UNCHANGED <<savedRef, endpoint, prepared, edit, closed, issued, probe, result, stale>>

PrepareCall(p) ==
    /\ prepared[p] = None
    /\ LET owner == IF ShareProfileKey THEN CHOOSE q \in Profiles : q # p ELSE p
       IN prepared' = [prepared EXCEPT ![p] = <<owner, savedRef[p]>>]
    /\ UNCHANGED <<stage, savedRef, endpoint, keys, edit, closed, issued, probe, result, stale>>

StartProbe(p) ==
    /\ ~issued[p] /\ ~closed[p]
    /\ issued' = [issued EXCEPT ![p] = TRUE]
    /\ probe' = [probe EXCEPT ![p] = <<edit[p]>>]
    /\ UNCHANGED <<stage, savedRef, endpoint, keys, prepared, edit, closed, result, stale>>

EditDraft(p) ==
    /\ edit[p] = 0 /\ edit' = [edit EXCEPT ![p] = 1]
    /\ UNCHANGED <<stage, savedRef, endpoint, keys, prepared, closed, issued, probe, result, stale>>

CloseEditor(p) ==
    /\ ~closed[p] /\ closed' = [closed EXCEPT ![p] = TRUE]
    /\ UNCHANGED <<stage, savedRef, endpoint, keys, prepared, edit, issued, probe, result, stale>>

ProbeReply(p) ==
    /\ probe[p] # None
    /\ LET fresh == ~closed[p] /\ probe[p][1] = edit[p]
           accept == fresh \/ AcceptOldProbe
       IN /\ result' = [result EXCEPT ![p] = accept]
          /\ stale' = (stale \/ (accept /\ ~fresh))
    /\ probe' = [probe EXCEPT ![p] = None]
    /\ UNCHANGED <<stage, savedRef, endpoint, keys, prepared, edit, closed, issued>>

Next == \E p \in Profiles : WriteFreshKey(p) \/ CommitRoute(p) \/ FinishOrLoseReceipt(p)
                              \/ PrepareCall(p) \/ StartProbe(p) \/ EditDraft(p)
                              \/ CloseEditor(p) \/ ProbeReply(p)

TypeOK == /\ stage \in [Profiles -> {"Idle", "KeyWritten", "Committed", "Done"}]
          /\ savedRef \in [Profiles -> {0,1}] /\ endpoint \in [Profiles -> {0,1}]
          /\ keys \in [Profiles -> SUBSET {0,1}]
          /\ edit \in [Profiles -> {0,1}]
          /\ closed \in [Profiles -> BOOLEAN] /\ issued \in [Profiles -> BOOLEAN]
          /\ result \in [Profiles -> BOOLEAN] /\ stale \in BOOLEAN
CommittedKeyAvailable == \A p \in Profiles : savedRef[p] \in keys[p]
PreparedKeyAvailable == \A p \in Profiles : IF prepared[p] = None THEN TRUE
                         ELSE prepared[p][2] \in keys[prepared[p][1]]
ProfileKeyOwned == \A p \in Profiles : IF prepared[p] = None THEN TRUE ELSE prepared[p][1] = p
RoutePairAtomic == endpoint = savedRef
NoStaleProbePublication == ~stale
Spec == Init /\ [][Next]_vars
=============================================================================
