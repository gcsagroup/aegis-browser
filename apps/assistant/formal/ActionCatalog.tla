---------------------------- MODULE ActionCatalog ----------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Targets, Rids, Batches, Documents, MaxChanges, Scenario, Fault
VARIABLES env, claimed, kind, phase, resolved, resolution, catalog, frozen,
          sharedObservation, linkedObservation, attempt, event, changes
vars == <<env, claimed, kind, phase, resolved, resolution, catalog, frozen,
          sharedObservation, linkedObservation, attempt, event, changes>>

None == [absent |-> TRUE]
NoRid == "none"
First(S) == CHOOSE x \in S : TRUE
Other(x, S) == CHOOSE y \in S : y # x
Kinds == {"shared", "linked", "open"}
Phases == {"unclaimed", "claimed", "resolved", "assembled", "executing", "finding", "done"}
ChangeNames == {"rid", "claim", "sources", "linkedSources", "navigateA", "navigateB",
                "revoke", "openOff", "cancel", "pending", "refresh"}
ToolNames == {"browser_observe", "browser_action", "browser_open_tab"}

\* page/linked/open are effective current capability predicates, not grants
\* obtained by reading a tool schema. scope is BrowserTurnPayload identity.
Init ==
    /\ env = [rid |-> First(Rids), scope |-> 0,
              batch |-> First(Batches), linkedBatch |-> First(Batches),
              docs |-> [t \in Targets |-> First(Documents)],
              page |-> TRUE, linked |-> TRUE, open |-> TRUE,
              cancelled |-> FALSE, pending |-> FALSE]
    /\ claimed = NoRid
    /\ kind \in (IF Scenario = "all" THEN Kinds
                 ELSE IF Scenario = "linked" THEN {"linked"}
                 ELSE IF Scenario = "open" THEN {"open"} ELSE {"shared"})
    /\ phase = "unclaimed"
    /\ resolved = {} /\ resolution = None /\ catalog = {} /\ frozen = FALSE
    /\ sharedObservation = None /\ linkedObservation = None
    /\ attempt = None /\ event = None /\ changes = {}

\* Official rc.1: claim -> resolve schemas -> assemble -> pre-step callback.
\* Observation is intentionally absent from Names: discovery is not admission.
Names(e, rid) ==
    IF rid = e.rid THEN
      (IF e.page \/ e.linked THEN {"browser_observe", "browser_action"} ELSE {})
      \cup (IF e.open THEN {"browser_open_tab"} ELSE {})
    ELSE {}
Claim ==
    /\ phase = "unclaimed" /\ claimed' = env.rid /\ phase' = "claimed"
    /\ UNCHANGED <<env, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, event, changes>>
Resolve ==
    /\ phase = "claimed" /\ resolved' = Names(env, claimed)
    /\ resolution' = [current |-> env, claim |-> claimed] /\ phase' = "resolved"
    /\ UNCHANGED <<env, claimed, kind, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, event, changes>>
Assemble ==
    /\ phase = "resolved" /\ catalog' = resolved /\ frozen' = TRUE /\ phase' = "assembled"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution,
                   sharedObservation, linkedObservation, attempt, event, changes>>
PreStep ==
    /\ phase = "assembled" /\ phase' = "executing"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, event, changes>>

Active == ~env.cancelled /\ env.rid = claimed
Observation(k, t, b) ==
    [kind |-> k, rid |-> env.rid, target |-> t, document |-> env.docs[t], batch |-> b]
ObserveShared ==
    /\ phase = "executing"
    /\ sharedObservation = None /\ Active /\ env.page /\ ~env.pending
    /\ "browser_observe" \in catalog
    /\ \E t \in Targets : sharedObservation' = Observation("shared", t, env.batch)
    /\ UNCHANGED <<env, claimed, kind, phase, resolved, resolution, catalog, frozen,
                   linkedObservation, attempt, event, changes>>
ObserveLinked ==
    /\ phase = "executing" /\ kind = "linked" /\ linkedObservation = None
    /\ Active /\ env.linked /\ "browser_observe" \in catalog
    /\ \E t \in Targets : linkedObservation' = Observation("linked", t, env.linkedBatch)
    /\ UNCHANGED <<env, claimed, kind, phase, resolved, resolution, catalog, frozen,
                   sharedObservation, attempt, event, changes>>
SharedChecks(t) ==
    /\ sharedObservation # None /\ Active /\ env.page /\ ~env.pending
    /\ (Fault = "SkipSharedRIDCheck" \/ sharedObservation.rid = env.rid)
    /\ (Fault = "SkipSharedTargetCheck" \/ sharedObservation.target = t)
    /\ sharedObservation.document = env.docs[t]
    /\ (Fault = "SkipSharedBatchCheck" \/ sharedObservation.batch = env.batch)
LinkedUsed == IF Fault = "BorrowSharedForLinked" /\ linkedObservation = None
              THEN sharedObservation ELSE linkedObservation
LinkedChecks(t) ==
    /\ LinkedUsed # None /\ Active /\ env.linked
    /\ LinkedUsed.rid = env.rid /\ LinkedUsed.target = t
    /\ LinkedUsed.document = env.docs[t]
    /\ (Fault = "SkipLinkedBatchCheck" \/ LinkedUsed.batch = env.linkedBatch)
Witness(k, t, obs) ==
    [kind |-> k, current |-> env, claim |-> claimed, target |-> t, observation |-> obs]
RefreshDone == Scenario # "shared-refresh" \/ "refresh" \in changes
DispatchShared ==
    /\ phase = "executing" /\ kind = "shared" /\ RefreshDone
    /\ "browser_action" \in catalog
    /\ \E t \in Targets : SharedChecks(t) /\ event' = Witness("shared", t, sharedObservation)
    /\ phase' = "done"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, changes>>
DispatchLinked ==
    /\ phase = "executing" /\ kind = "linked" /\ "browser_action" \in catalog
    /\ \E t \in Targets : LinkedChecks(t) /\ event' = Witness("linked", t, LinkedUsed)
    /\ phase' = "done"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, changes>>
BeginFind ==
    /\ phase = "executing" /\ kind = "open" /\ env.open
    /\ "browser_open_tab" \in catalog
    /\ \E t \in Targets : SharedChecks(t)
          /\ attempt' = Witness("open-start", t, sharedObservation)
    /\ phase' = "finding"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, event, changes>>
\* findCreatedTab has returned an existing id. Each guard is independently
\* faultable. A valid historical BeginFind does not authorize a late success.
ResumeChecks ==
    /\ (Fault = "SkipOpenCancelCheck" \/ ~env.cancelled)
    /\ (Fault = "SkipOpenScopeCheck" \/ env.scope = attempt.current.scope)
    /\ (Fault = "SkipOpenRIDCheck" \/ claimed = attempt.current.rid)
    /\ (Fault = "SkipOpenCapabilityCheck" \/ env.open)
    /\ (Fault = "SkipOpenPendingCheck" \/ ~env.pending)
FindReply ==
    /\ phase = "finding"
    /\ event' = IF ResumeChecks
                 THEN [kind |-> "open", current |-> env, claim |-> claimed, started |-> attempt]
                 ELSE None
    /\ phase' = "done"
    /\ UNCHANGED <<env, claimed, kind, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, changes>>

\* At most MaxChanges distinct disturbances, before OR after dispatch. Keeping
\* events immutable prevents revocation from retroactively invalidating history.
Disturb(name, nextEnv, nextClaim) ==
    /\ Scenario = "all" /\ name \notin changes /\ Cardinality(changes) < MaxChanges
    /\ env' = nextEnv /\ claimed' = nextClaim /\ changes' = changes \cup {name}
    /\ UNCHANGED <<kind, phase, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, event>>
ChangeRID == Disturb("rid", [env EXCEPT !.rid = Other(@, Rids), !.scope = @ + 1], Other(env.rid, Rids))
ChangeClaim == /\ claimed # NoRid /\ Disturb("claim", env, Other(claimed, Rids))
ChangeSources == /\ env.batch = First(Batches) /\ Disturb("sources", [env EXCEPT !.batch = Other(@, Batches), !.scope = @ + 1], claimed)
ChangeLinkedSources == /\ env.linkedBatch = First(Batches) /\ Disturb("linkedSources", [env EXCEPT !.linkedBatch = Other(@, Batches), !.scope = @ + 1], claimed)
\* Batch identities never recycle: this bound admits only initial -> replacement.
Navigate(t) == /\ env.batch = First(Batches) /\ env.linkedBatch = First(Batches)
    /\ Disturb(IF t = First(Targets) THEN "navigateA" ELSE "navigateB",
    [env EXCEPT !.docs[t] = Other(@, Documents), !.batch = Other(@, Batches),
                !.linkedBatch = Other(@, Batches), !.scope = @ + 1], claimed)
Revoke == Disturb("revoke", [env EXCEPT !.page = FALSE, !.linked = FALSE, !.open = FALSE], claimed)
DisableOpen == Disturb("openOff", [env EXCEPT !.open = FALSE], claimed)
Cancel == Disturb("cancel", [env EXCEPT !.cancelled = TRUE], claimed)
Pending == Disturb("pending", [env EXCEPT !.pending = TRUE], claimed)
Refresh == Disturb("refresh", [env EXCEPT !.scope = @ + 1], claimed)
RefreshForProgress ==
    /\ Scenario = "shared-refresh" /\ phase = "executing"
    /\ sharedObservation # None /\ "refresh" \notin changes
    /\ env' = [env EXCEPT !.scope = @ + 1] /\ changes' = changes \cup {"refresh"}
    /\ UNCHANGED <<claimed, kind, phase, resolved, resolution, catalog, frozen,
                   sharedObservation, linkedObservation, attempt, event>>

Next == Claim \/ Resolve \/ Assemble \/ PreStep \/ ObserveShared \/ ObserveLinked
     \/ DispatchShared \/ DispatchLinked \/ BeginFind \/ FindReply
     \/ ChangeRID \/ ChangeClaim \/ ChangeSources \/ ChangeLinkedSources
     \/ (\E t \in Targets : Navigate(t)) \/ Revoke \/ DisableOpen \/ Cancel \/ Pending
     \/ Refresh \/ RefreshForProgress

TypeOK ==
    /\ kind \in Kinds /\ phase \in Phases /\ claimed \in Rids \cup {NoRid}
    /\ env.rid \in Rids /\ env.scope \in 0..MaxChanges
    /\ env.batch \in Batches /\ env.linkedBatch \in Batches /\ env.docs \in [Targets -> Documents]
    /\ env.page \in BOOLEAN /\ env.linked \in BOOLEAN /\ env.open \in BOOLEAN
    /\ env.cancelled \in BOOLEAN /\ env.pending \in BOOLEAN
    /\ changes \subseteq ChangeNames /\ Cardinality(changes) <= MaxChanges
    /\ resolved \subseteq ToolNames /\ catalog \subseteq ToolNames /\ frozen \in BOOLEAN
CatalogMatchesResolved ==
    /\ (resolution # None => resolved = Names(resolution.current, resolution.claim))
    /\ (frozen => catalog = resolved)
SharedExact(e) ==
    /\ ~e.current.cancelled /\ e.current.page /\ ~e.current.pending
    /\ e.current.rid = e.claim /\ e.observation.rid = e.current.rid
    /\ e.observation.kind = "shared" /\ e.observation.target = e.target
    /\ e.observation.document = e.current.docs[e.target]
    /\ e.observation.batch = e.current.batch
SharedDispatchAuthorized == event = None \/ event.kind # "shared" \/ SharedExact(event)
LinkedDispatchAuthorized ==
    event = None \/ event.kind # "linked" \/
    ( /\ ~event.current.cancelled /\ event.current.linked
      /\ event.current.rid = event.claim /\ event.observation.rid = event.current.rid
      /\ event.observation.kind = "linked" /\ event.observation.target = event.target
      /\ event.observation.document = event.current.docs[event.target]
      /\ event.observation.batch = event.current.linkedBatch )
OpenReuseAuthorized ==
    event = None \/ event.kind # "open" \/
    ( /\ SharedExact(event.started) /\ event.started.current.open
      /\ ~event.current.cancelled /\ event.current.open /\ ~event.current.pending
      /\ event.current.scope = event.started.current.scope
      /\ event.current.rid = event.started.current.rid
      /\ event.claim = event.started.current.rid )
\* Stable configurations assume scheduling of this explicit call and simulated
\* find response only. No network/RPC termination or LLM choice is asserted.
EventuallySuccessful == <>(event # None)
ProgressFairness ==
    /\ WF_vars(Claim) /\ WF_vars(Resolve) /\ WF_vars(Assemble) /\ WF_vars(PreStep)
    /\ WF_vars(ObserveShared) /\ WF_vars(ObserveLinked) /\ WF_vars(DispatchShared)
    /\ WF_vars(DispatchLinked) /\ WF_vars(BeginFind) /\ WF_vars(FindReply)
    /\ WF_vars(RefreshForProgress)
Spec == Init /\ [][Next]_vars /\ (IF Scenario = "all" THEN TRUE ELSE ProgressFairness)
=============================================================================
