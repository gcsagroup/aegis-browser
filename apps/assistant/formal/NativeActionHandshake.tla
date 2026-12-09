------------------------ MODULE NativeActionHandshake ------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Scenario, Fault, AbsentToken
VARIABLE s
vars == <<s>>

None == AbsentToken
Document(id) == [profileId |-> "profile-a", windowId |-> "window-a",
                 tabId |-> "tab-a", documentId |-> id,
                 url |-> "https://fixture.invalid/form", title |-> "fixture"]
Scope(sid, rid, doc, readRev) ==
    [sid |-> sid, rid |-> rid, document |-> doc, readRevision |-> readRev]
Stamp(scope, permissionRev) ==
    [contextId |-> "context-a", sid |-> scope.sid, rid |-> scope.rid,
     document |-> scope.document, readRevision |-> scope.readRevision,
     permissionRevision |-> permissionRev, callId |-> "call-a"]
InitialScope == Scope("sid-a", "rid-a", Document("doc-a"), 0)
Phases == {"approval", "grant-pending", "grant-reply", "authorized", "begun",
           "observed", "submit-approval", "ready", "wire-pending", "inflight",
           "reply-ready", "settled", "rejected", "retired"}

Init ==
    s \in {[phase |-> "approval", mode |-> m, grantScope |-> g,
            current |-> InitialScope, cancelled |-> FALSE,
            permission |-> [revision |-> 0, scope |-> "none", sid |-> None,
                            rid |-> None, contextId |-> "context-a"],
            request |-> Stamp(InitialScope, 0), approval |-> "pending",
            submissionApproval |-> "pending", refFresh |-> FALSE, refOwner |-> None,
            challengeOwner |-> None,
            challenge |-> "absent", localConsumed |-> FALSE,
            wire |-> None, hostAtSend |-> None, replayed |-> FALSE,
            runner |-> "idle", runnerOwner |-> None, inputPossible |-> FALSE,
            inputFired |-> FALSE, webConsequence |-> FALSE,
            reply |-> "none", outcome |-> "none", retired |-> FALSE,
            stopRequested |-> FALSE, stopConfirmed |-> FALSE,
            stopReplyLost |-> FALSE, handedOff |-> FALSE,
            handoffEvidence |-> None, changed |-> None,
            dispatches |-> <<>>, inputs |-> <<>>, publications |-> <<>>,
            retryIssued |-> FALSE]
          : m \in (IF Scenario = "all" THEN {"ordinary", "submit"} ELSE {"submit"}),
            g \in (IF Scenario = "all" THEN {"task", "session"} ELSE {"task"})}

HostScopeCurrent ==
    /\ ~s.cancelled /\ ~s.retired
    /\ s.current.sid = s.request.sid /\ s.current.rid = s.request.rid
    /\ s.current.document = s.request.document
    /\ s.current.readRevision = s.request.readRevision
ReadGrantCurrent(t) ==
    /\ (Fault = "SkipDocumentCheck" \/ t.document = s.current.document)
    /\ (Fault = "SkipReadRevisionCheck" \/ t.readRevision = s.current.readRevision)
PermissionCurrent(t) ==
    Fault = "SkipPermissionCheck" \/
    /\ s.permission.scope \in {"task", "session"}
    /\ s.permission.sid = t.sid
    /\ s.permission.contextId = t.contextId
    /\ s.permission.revision = t.permissionRevision
    /\ (s.permission.scope = "session" \/ s.permission.rid = t.rid)
NativeCurrent(t) == ReadGrantCurrent(t) /\ PermissionCurrent(t)
RunnerOwns(t) == s.runnerOwner # None /\ s.runnerOwner.sid = t.sid
                 /\ s.runnerOwner.rid = t.rid
                 /\ s.runnerOwner.permissionRevision = t.permissionRevision

AllowAction ==
    /\ s.phase = "approval" /\ ~s.retired
    /\ s' = [s EXCEPT !.approval = "allowed", !.phase = "grant-pending"]
RejectAction ==
    /\ Scenario = "all" /\ s.phase = "approval" /\ ~s.retired
    /\ s' = [s EXCEPT !.approval = "rejected", !.phase = "rejected",
             !.outcome = "rejected", !.retired = TRUE]

\* DSH approval is committed first. Native then independently validates the
\* old permission epoch, the read grant and actual idle physical runner.
CommitGrant ==
    /\ s.phase = "grant-pending" /\ HostScopeCurrent
    /\ s.permission.revision = s.request.permissionRevision
    /\ s.runner = "idle" /\ s.permission.scope = "none"
    /\ s' = [s EXCEPT
        !.permission = [revision |-> s.permission.revision + 1,
                        scope |-> s.grantScope, sid |-> s.request.sid,
                        rid |-> IF s.grantScope = "task" THEN s.request.rid ELSE None,
                        contextId |-> s.request.contextId],
        !.request.permissionRevision = s.permission.revision + 1,
        !.phase = "grant-reply"]
AcceptGrantReply ==
    /\ s.phase = "grant-reply" /\ HostScopeCurrent
    /\ s' = [s EXCEPT !.phase = "authorized"]
Begin ==
    /\ s.phase = "authorized" /\ HostScopeCurrent /\ NativeCurrent(s.request)
    /\ s.runner = "idle"
    /\ s' = [s EXCEPT !.runner = "open", !.runnerOwner = s.request,
             !.phase = "begun"]
Observe ==
    /\ s.phase = "begun" /\ HostScopeCurrent /\ NativeCurrent(s.request)
    /\ RunnerOwns(s.request) /\ s.runner = "open"
    /\ s' = [s EXCEPT !.refFresh = TRUE, !.refOwner = s.request, !.phase = "observed"]
PrepareSubmission ==
    /\ s.phase = "observed" /\ s.mode = "submit" /\ s.refFresh
    /\ HostScopeCurrent /\ NativeCurrent(s.request)
    /\ s' = [s EXCEPT !.refFresh = FALSE, !.challenge = "fresh", !.challengeOwner = s.request,
             !.phase = "submit-approval"]
AllowSubmission ==
    /\ s.phase = "submit-approval" /\ ~s.retired /\ Scenario # "rejected"
    /\ s' = [s EXCEPT !.submissionApproval = "allowed", !.phase = "ready"]
RejectSubmission ==
    /\ s.phase = "submit-approval" /\ ~s.retired
    /\ Scenario \in {"all", "rejected"}
    /\ s' = [s EXCEPT !.submissionApproval = "rejected",
             !.challenge = "consumed", !.phase = "rejected",
             !.outcome = "rejected", !.retired = TRUE]
ReadyOrdinary ==
    /\ s.phase = "observed" /\ s.mode = "ordinary" /\ HostScopeCurrent
    /\ s' = [s EXCEPT !.phase = "ready"]

\* Sending to Native is separate from Native admission. The environment may
\* change between these actions; no cross-process atomic validation is assumed.
HostSend ==
    /\ s.phase = "ready" /\ HostScopeCurrent /\ ~s.localConsumed
    /\ s' = [s EXCEPT !.wire = s.request,
        !.hostAtSend = [active |-> TRUE, scope |-> s.current],
        !.localConsumed = TRUE, !.phase = "wire-pending"]
CredentialOwner == IF s.mode = "submit" THEN s.challengeOwner ELSE s.refOwner
CredentialFresh ==
    IF s.mode = "submit" THEN
        (s.challenge = "fresh" \/ Fault = "ReuseChallenge")
    ELSE (s.refFresh \/ Fault = "ReuseObservation")
NativeAdmits ==
    /\ s.wire # None /\ NativeCurrent(s.wire) /\ RunnerOwns(s.wire)
    /\ s.runner = "open" /\ CredentialOwner = s.wire /\ CredentialFresh
DispatchWitness ==
    [token |-> s.wire, current |-> s.current, permission |-> s.permission,
     host |-> s.hostAtSend, mode |-> s.mode,
     credentialOwner |-> CredentialOwner,
     credentialFresh |-> IF s.mode = "submit" THEN s.challenge = "fresh" ELSE s.refFresh,
     credential |-> IF s.mode = "submit" THEN "challenge-a" ELSE "ref-a"]
NativeDispatch ==
    /\ s.phase = "wire-pending" /\ NativeAdmits /\ Len(s.dispatches) < 2
    /\ s' = [s EXCEPT !.dispatches = Append(@, DispatchWitness),
        !.challenge = IF s.mode = "submit" THEN "consumed" ELSE s.challenge,
        !.refFresh = FALSE, !.runner = "busy", !.inputPossible = TRUE,
        !.inputFired = FALSE, !.reply = "pending", !.phase = "inflight"]
NativeRefusal ==
    /\ s.phase = "wire-pending" /\ ~NativeAdmits
    /\ LET correctableRef == s.mode = "ordinary" /\ NativeCurrent(s.wire)
                              /\ RunnerOwns(s.wire) /\ s.runner = "open" /\ ~s.refFresh
       IN s' = [s EXCEPT !.phase = IF correctableRef THEN "settled" ELSE "rejected",
           !.outcome = IF @ = "none" THEN "rejected" ELSE @,
           !.retired = ~correctableRef]

\* An adversarial duplicate old Native payload is not an automatic Host retry.
\* Normal consumption rejects it even after a known result has settled.
DuplicateOldWire ==
    /\ Scenario = "all" /\ s.phase = "settled" /\ ~s.retired /\ ~s.replayed
    /\ Len(s.dispatches) = 1
    /\ s' = [s EXCEPT !.replayed = TRUE, !.phase = "wire-pending"]

\* The in-flight input may still execute after cancel/retire/Stop starts.
\* Stop confirmation closes this possibility, but does not undo prior input.
ApplyInput ==
    /\ s.inputPossible /\ ~s.inputFired /\ ~s.stopConfirmed
    /\ s' = [s EXCEPT !.inputFired = TRUE,
        !.inputs = Append(@, [owner |-> s.wire, afterCancel |-> s.cancelled,
                              afterStopProof |-> s.stopConfirmed])]
NativeFinish ==
    /\ s.inputPossible /\ s.inputFired /\ s.reply = "pending"
    /\ s' = [s EXCEPT !.inputPossible = FALSE, !.reply = "ready",
        !.runner = IF s.stopRequested THEN "stopping" ELSE "open",
        !.phase = IF s.retired THEN "retired" ELSE "reply-ready"]
LoseActionReply ==
    /\ s.reply = "ready" /\ s.outcome = "none"
    /\ Scenario \in {"all", "unknown"}
    /\ s' = [s EXCEPT !.reply = "lost", !.outcome = "unknown",
             !.retired = TRUE, !.phase = "retired"]
DeliverReply ==
    /\ s.reply = "ready" /\ ~s.handedOff /\ Scenario # "unknown"
    /\ LET currentOwner == s.current.sid = s.request.sid /\ s.current.rid = s.request.rid
           publish == currentOwner /\ ~s.cancelled /\ ~s.retired
       IN s' = [s EXCEPT !.reply = IF publish THEN "accepted" ELSE "discarded",
           !.publications = IF publish THEN Append(@, [from |-> s.wire, to |-> s.request]) ELSE @,
           !.outcome = IF publish THEN "applied" ELSE IF @ = "none" THEN "unknown" ELSE @,
           !.phase = IF publish THEN "settled" ELSE "retired",
           !.retired = ~publish]

\* One disturbance per run, at an arbitrary handshake boundary. Document and
\* read-grant epochs vary independently to check both concrete Native gates.
ChangeDocument ==
    /\ Scenario = "all" /\ s.changed = None /\ ~s.handedOff
    /\ s' = [s EXCEPT !.current.document = Document("doc-b"), !.changed = "document"]
ChangeReadRevision ==
    /\ Scenario = "all" /\ s.changed = None /\ ~s.handedOff
    /\ s' = [s EXCEPT !.current.readRevision = 1, !.changed = "read-revision"]
RevokePermission ==
    /\ Scenario = "all" /\ s.changed = None /\ ~s.handedOff
    /\ s' = [s EXCEPT !.permission.revision = @ + 1, !.permission.scope = "none",
             !.changed = "permission"]
Cancel ==
    /\ Scenario = "all" /\ s.changed = None /\ ~s.handedOff
    /\ s' = [s EXCEPT !.cancelled = TRUE, !.retired = TRUE, !.changed = "cancel"]
NoticeInvalidation ==
    /\ ~s.retired
    /\ (s.current.document # s.request.document \/
        s.current.readRevision # s.request.readRevision \/
        s.permission.revision > s.request.permissionRevision)
    /\ s' = [s EXCEPT !.retired = TRUE]
StartStop ==
    /\ s.retired /\ ~s.stopRequested
    /\ (s.runner # "idle" \/ s.permission.scope # "none")
    /\ s' = [s EXCEPT !.stopRequested = TRUE, !.runner = "stopping",
        !.challenge = "consumed", !.refFresh = FALSE,
        !.permission = IF s.permission.scope = "task"
            THEN [s.permission EXCEPT !.scope = "none", !.revision = @ + 1]
            ELSE s.permission]
ConfirmInputStopped ==
    /\ s.stopRequested /\ ~s.stopConfirmed /\ ~s.handedOff
    /\ s' = [s EXCEPT !.stopConfirmed = TRUE, !.runner = "idle",
        !.inputPossible = FALSE,
        !.reply = IF s.reply = "pending" THEN "ready" ELSE s.reply]
LoseStopReply ==
    /\ Scenario = "all" /\ s.stopRequested /\ ~s.stopConfirmed /\ ~s.stopReplyLost
    /\ s' = [s EXCEPT !.stopReplyLost = TRUE,
             !.outcome = IF @ = "none" THEN "unknown" ELSE @]

\* This represents only the next physical-owner admission, not another whole
\* Host turn. A grant/revoke RPC response is deliberately not stop evidence.
AdmitNextOwner ==
    /\ s.retired /\ s.stopRequested /\ ~s.handedOff
    /\ (s.stopConfirmed \/ Fault = "ReleaseWithoutStopAck")
    /\ \E nextSid \in {"sid-a", "sid-b"} :
        LET next == Scope(nextSid, "rid-b", s.current.document, s.current.readRevision)
        IN s' = [s EXCEPT !.handedOff = TRUE, !.current = next,
            !.handoffEvidence = [inputStopped |-> s.stopConfirmed,
                                  oldInputPossible |-> s.inputPossible],
            !.runner = "open", !.runnerOwner = Stamp(next, s.permission.revision + 1)]
LateReply ==
    /\ s.handedOff /\ s.reply = "ready"
    /\ s' = [s EXCEPT !.reply = "discarded",
        !.publications = IF Fault = "AcceptForeignLateReply"
            THEN Append(@, [from |-> s.wire, to |-> Stamp(s.current, s.permission.revision + 1)])
            ELSE @]
HostRetryUnknown ==
    /\ s.outcome = "unknown" /\ ~s.retryIssued
    /\ (Fault = "RetryUnknown" \/ ~s.retired)
    /\ s' = [s EXCEPT !.retryIssued = TRUE]

\* A page/network consequence caused by prior input is allowed even after a
\* confirmed input stop and new owner admission. ACK is not business rollback.
WebConsequence ==
    /\ Len(s.inputs) > 0 /\ ~s.webConsequence
    /\ (Scenario # "unknown" \/ (s.stopConfirmed /\ s.handedOff))
    /\ s' = [s EXCEPT !.webConsequence = TRUE]

Next == AllowAction \/ RejectAction \/ CommitGrant \/ AcceptGrantReply \/ Begin \/ Observe
        \/ PrepareSubmission \/ AllowSubmission \/ RejectSubmission \/ ReadyOrdinary
        \/ HostSend \/ NativeDispatch \/ NativeRefusal \/ DuplicateOldWire
        \/ ApplyInput \/ NativeFinish \/ LoseActionReply \/ DeliverReply
        \/ ChangeDocument \/ ChangeReadRevision \/ RevokePermission \/ Cancel
        \/ NoticeInvalidation \/ StartStop \/ ConfirmInputStopped \/ LoseStopReply
        \/ AdmitNextOwner \/ LateReply \/ HostRetryUnknown \/ WebConsequence

TypeOK ==
    /\ s.phase \in Phases /\ s.mode \in {"ordinary", "submit"}
    /\ s.grantScope \in {"task", "session"}
    /\ s.current.sid \in {"sid-a", "sid-b"} /\ s.current.rid \in {"rid-a", "rid-b"}
    /\ s.current.document \in {Document("doc-a"), Document("doc-b")}
    /\ s.current.readRevision \in 0..1 /\ s.permission.revision \in 0..3
    /\ s.permission.scope \in {"none", "task", "session"}
    /\ s.runner \in {"idle", "open", "busy", "stopping"}
    /\ s.challenge \in {"absent", "fresh", "consumed"}
    /\ s.refOwner \in {None, s.request} /\ s.challengeOwner \in {None, s.request}
    /\ s.reply \in {"none", "pending", "ready", "lost", "accepted", "discarded"}
    /\ s.outcome \in {"none", "applied", "rejected", "unknown"}
    /\ Len(s.dispatches) <= 2 /\ Len(s.inputs) <= 2 /\ Len(s.publications) <= 2
    /\ \A f \in {s.cancelled, s.refFresh, s.localConsumed, s.replayed,
                  s.inputPossible, s.inputFired, s.webConsequence, s.retired,
                  s.stopRequested, s.stopConfirmed, s.stopReplyLost,
                  s.handedOff, s.retryIssued} : f \in BOOLEAN
DispatchDocumentCurrent ==
    \A i \in 1..Len(s.dispatches) :
        LET d == s.dispatches[i] IN
        /\ d.token.document = d.current.document
        /\ d.token.readRevision = d.current.readRevision
DispatchPermissionCurrent ==
    \A i \in 1..Len(s.dispatches) :
        LET d == s.dispatches[i] IN
        /\ d.permission.scope \in {"task", "session"}
        /\ d.permission.sid = d.token.sid /\ d.permission.contextId = d.token.contextId
        /\ d.permission.revision = d.token.permissionRevision
        /\ (d.permission.scope = "session" \/ d.permission.rid = d.token.rid)
DispatchHasHostApproval ==
    \A i \in 1..Len(s.dispatches) :
        /\ s.dispatches[i].host.active /\ s.approval = "allowed"
        /\ (s.mode = "ordinary" \/ s.submissionApproval = "allowed")
CredentialOwned ==
    \A i \in 1..Len(s.dispatches) : s.dispatches[i].credentialOwner = s.dispatches[i].token
OneShotObservation ==
    \A i \in 1..Len(s.dispatches) :
        s.dispatches[i].mode = "ordinary" => s.dispatches[i].credentialFresh
OneShotChallenge ==
    \A i \in 1..Len(s.dispatches) :
        s.dispatches[i].mode = "submit" => s.dispatches[i].credentialFresh
NoUnconfirmedHandoff ==
    s.handoffEvidence # None => s.handoffEvidence.inputStopped
NoInputAfterStopProof ==
    \A i \in 1..Len(s.inputs) : ~s.inputs[i].afterStopProof
ReceiptOwned ==
    \A i \in 1..Len(s.publications) : s.publications[i].from = s.publications[i].to
NoAutomaticUnknownRetry == ~s.retryIssued

ScenarioFinished ==
    IF Scenario = "success" THEN s.outcome = "applied" /\ Len(s.inputs) = 1
    ELSE IF Scenario = "rejected" THEN
        s.outcome = "rejected" /\ s.submissionApproval = "rejected" /\ Len(s.dispatches) = 0
    ELSE IF Scenario = "unknown" THEN
        s.outcome = "unknown" /\ s.reply = "lost" /\ s.stopConfirmed
        /\ s.handedOff /\ s.webConsequence /\ Len(s.dispatches) = 1
    ELSE TRUE
EventuallyScenarioFinished == <>ScenarioFinished
ProgressFairness ==
    /\ WF_vars(AllowAction) /\ WF_vars(CommitGrant) /\ WF_vars(AcceptGrantReply)
    /\ WF_vars(Begin) /\ WF_vars(Observe) /\ WF_vars(PrepareSubmission)
    /\ WF_vars(AllowSubmission) /\ WF_vars(RejectSubmission) /\ WF_vars(HostSend)
    /\ WF_vars(NativeDispatch) /\ WF_vars(ApplyInput) /\ WF_vars(NativeFinish)
    /\ WF_vars(LoseActionReply) /\ WF_vars(DeliverReply) /\ WF_vars(StartStop)
    /\ WF_vars(ConfirmInputStopped) /\ WF_vars(AdmitNextOwner) /\ WF_vars(WebConsequence)
Spec == Init /\ [][Next]_vars /\ (IF Scenario = "all" THEN TRUE ELSE ProgressFairness)
=============================================================================
