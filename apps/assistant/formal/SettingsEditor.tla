---------------------------- MODULE SettingsEditor ----------------------------
EXTENDS Naturals, FiniteSets
\* Product editor/configuration contract, not credential-store atomicity.
\* The HTTP request, serialized Host write, and UI receipt are distinct.
CONSTANTS Editors, First, Fault, Scenario, EditLimit
VARIABLE s
vars == <<s>>

EmptyRead == [applied |-> FALSE, fresh |-> TRUE, consent |-> TRUE,
              present |-> TRUE, keptOpen |-> TRUE,
              expectedRev |-> 0, gotRev |-> 0,
              expectedBody |-> 0, gotBody |-> 0]
EmptyWrite == [done |-> FALSE, expected |-> 0, observed |-> 0]
EmptyConflict == [reported |-> FALSE, before |-> 0, after |-> 0]
EmptySave == [applied |-> FALSE, fresh |-> TRUE]
Init ==
  s = [revision |-> 0, body |-> 0, present |-> TRUE, highWater |-> 0,
       externalUsed |-> FALSE, hostOwner |-> "none",
       opened |-> [e \in Editors |-> TRUE],
       closeUsed |-> [e \in Editors |-> FALSE],
       generation |-> [e \in Editors |-> 0],
       baseline |-> [e \in Editors |-> 0],
       baselineBody |-> [e \in Editors |-> 0],
       draft |-> [e \in Editors |-> 0],
       dirty |-> [e \in Editors |-> FALSE],
       edits |-> [e \in Editors |-> 0],
       readUsed |-> [e \in Editors |-> FALSE],
       readPhase |-> [e \in Editors |-> "idle"],
       readGeneration |-> [e \in Editors |-> 0],
       readConsent |-> [e \in Editors |-> TRUE],
       readRevision |-> [e \in Editors |-> 0],
       readBody |-> [e \in Editors |-> 0],
       readPresent |-> [e \in Editors |-> TRUE],
       readPublication |-> [e \in Editors |-> EmptyRead],
       saveUsed |-> [e \in Editors |-> FALSE],
       savePhase |-> [e \in Editors |-> "idle"],
       saveWaiting |-> [e \in Editors |-> FALSE],
       saveGeneration |-> [e \in Editors |-> 0],
       saveRevision |-> [e \in Editors |-> 0],
       saveBody |-> [e \in Editors |-> 0],
       saveBeforeBody |-> [e \in Editors |-> 0],
       saveResult |-> [e \in Editors |-> "none"],
       ackRevision |-> [e \in Editors |-> 0],
       writes |-> [e \in Editors |-> EmptyWrite],
       conflicts |-> [e \in Editors |-> EmptyConflict],
       failedReads |-> [e \in Editors |-> EmptyConflict],
       savePublication |-> [e \in Editors |-> EmptySave]]

ReadCurrent(e) == s.opened[e] /\ s.readGeneration[e] = s.generation[e]
ReadBusy(e) == s.readPhase[e] \in {"requested", "snapshot"} /\ ReadCurrent(e)
Edit(e, value) ==
  /\ s.opened[e] /\ ~s.saveWaiting[e] /\ s.edits[e] < EditLimit
  /\ value \in {1, 2} /\ value # s.draft[e]
  /\ s' = [s EXCEPT !.draft[e] = value, !.dirty[e] = TRUE,
                    !.edits[e] = @ + 1, !.generation[e] = @ + 1]

BeginRead(e, consent) ==
  /\ s.opened[e] /\ ~s.saveWaiting[e] /\ ~s.readUsed[e]
  /\ consent \in BOOLEAN
  /\ LET allowed == ~s.dirty[e] \/ consent
     IN s' = [s EXCEPT !.readUsed[e] = TRUE,
           !.readPhase[e] = IF allowed \/ Fault = "consent" THEN "requested" ELSE "done",
           !.generation[e] = @ + 1, !.readGeneration[e] = s.generation[e] + 1,
           !.readConsent[e] = allowed]
ReadSnapshot(e) ==
  /\ s.readPhase[e] = "requested"
  /\ s' = [s EXCEPT !.readPhase[e] = "snapshot",
       !.readRevision[e] = s.revision, !.readBody[e] = s.body,
       !.readPresent[e] = s.present]
PublishRead(e) ==
  /\ s.readPhase[e] = "snapshot"
  /\ LET apply == ReadCurrent(e) \/ Fault = "stale-read"
         keep == s.readPresent[e] \/ Fault = "deleted"
         body == IF Fault = "mixed" /\ s.readPresent[e]
                 THEN s.draft[e] ELSE s.readBody[e]
     IN s' = [s EXCEPT !.readPhase[e] = "done",
       !.readPublication[e] = IF apply THEN
           [applied |-> TRUE, fresh |-> ReadCurrent(e),
            consent |-> s.readConsent[e], present |-> s.readPresent[e],
            keptOpen |-> keep, expectedRev |-> s.readRevision[e],
            gotRev |-> s.readRevision[e], expectedBody |-> s.readBody[e],
            gotBody |-> body] ELSE @,
       !.opened[e] = IF apply THEN keep ELSE @,
       !.baseline[e] = IF apply THEN s.readRevision[e] ELSE @,
       !.baselineBody[e] = IF apply THEN s.readBody[e] ELSE @,
       !.draft[e] = IF apply THEN body ELSE @,
       !.dirty[e] = IF apply THEN FALSE ELSE @]
FailRead(e) ==
  /\ s.readPhase[e] \in {"requested", "snapshot"}
  /\ LET after == IF Fault = "read-failure" THEN 0 ELSE s.draft[e]
     IN s' = [s EXCEPT !.readPhase[e] = "done", !.draft[e] = after,
       !.failedReads[e] = [reported |-> TRUE, before |-> s.draft[e], after |-> after]]

\* Other UI writes use the same Host configuration fence. An external direct
\* ConfigEditor/file writer is outside this bounded product-editor contract.
ExternalWrite(value) ==
  /\ ~s.externalUsed /\ s.hostOwner = "none" /\ value \in {1, 2}
  /\ s' = [s EXCEPT !.externalUsed = TRUE, !.revision = @ + 1,
                    !.highWater = s.revision + 1, !.body = value]
ExternalRemove ==
  /\ ~s.externalUsed /\ s.hostOwner = "none"
  /\ s' = [s EXCEPT !.externalUsed = TRUE, !.revision = @ + 1,
                    !.highWater = s.revision + 1, !.present = FALSE]

BeginSave(e) ==
  /\ s.opened[e] /\ ~s.saveUsed[e] /\ ~s.saveWaiting[e] /\ ~ReadBusy(e)
  /\ s' = [s EXCEPT !.saveUsed[e] = TRUE, !.savePhase[e] = "sent",
       !.saveWaiting[e] = TRUE, !.generation[e] = @ + 1,
       !.saveGeneration[e] = s.generation[e] + 1,
       !.saveRevision[e] = s.baseline[e], !.saveBody[e] = s.draft[e]]
HostEnter(e) ==
  /\ s.savePhase[e] = "sent"
  /\ IF s.hostOwner = "none"
     THEN s' = [s EXCEPT !.hostOwner = e, !.savePhase[e] = "working"]
     ELSE s' = [s EXCEPT !.savePhase[e] = "reply", !.saveResult[e] = "busy"]
HostCommit(e) ==
  /\ s.savePhase[e] = "working" /\ s.hostOwner = e
  /\ LET accepted == s.present /\ (s.revision = s.saveRevision[e] \/ Fault = "cas")
     IN IF accepted
        THEN s' = [s EXCEPT !.revision = @ + 1, !.highWater = s.revision + 1,
             !.body = s.saveBody[e], !.savePhase[e] = "stored",
             !.saveResult[e] = "saved", !.ackRevision[e] = s.revision + 1,
             !.saveBeforeBody[e] = s.body,
             !.writes[e] = [done |-> TRUE, expected |-> s.saveRevision[e],
                            observed |-> s.revision]]
        ELSE s' = [s EXCEPT !.savePhase[e] = "stored",
                           !.saveResult[e] = "conflict"]
HostReturn(e) ==
  /\ s.savePhase[e] = "stored" /\ s.hostOwner = e
  /\ s' = [s EXCEPT !.savePhase[e] = "reply", !.hostOwner = "none"]
ClientSaveReply(e) ==
  /\ s.savePhase[e] = "reply"
  /\ LET fresh == s.opened[e] /\ s.saveWaiting[e]
                  /\ s.saveGeneration[e] = s.generation[e]
         apply == fresh \/ (Fault = "stale-save" /\ s.saveResult[e] = "saved")
         conflict == apply /\ s.saveResult[e] \in {"busy", "conflict"}
         after == IF conflict /\ Fault = "conflict" THEN 0 ELSE s.draft[e]
     IN s' = [s EXCEPT !.savePhase[e] = "done", !.saveWaiting[e] = FALSE,
       !.savePublication[e] = [applied |-> apply, fresh |-> fresh],
       !.conflicts[e] = IF conflict THEN
          [reported |-> TRUE, before |-> s.draft[e], after |-> after] ELSE @,
       !.draft[e] = after,
       !.baseline[e] = IF apply /\ s.saveResult[e] = "saved"
                      THEN s.ackRevision[e] ELSE @,
       !.baselineBody[e] = IF apply /\ s.saveResult[e] = "saved"
                          THEN s.saveBody[e] ELSE @,
       !.dirty[e] = IF apply /\ s.saveResult[e] = "saved" THEN FALSE ELSE @]

\* A timeout loses the UI receipt, not the already issued Host operation.
LoseSaveReceipt(e) ==
  /\ s.saveWaiting[e] /\ s.savePhase[e] # "done"
  /\ LET rollback == Fault = "rollback" /\ s.saveResult[e] = "saved"
                     /\ s.revision = s.ackRevision[e]
     IN s' = [s EXCEPT !.saveWaiting[e] = FALSE,
          !.revision = IF rollback THEN s.saveRevision[e] ELSE @,
          !.body = IF rollback THEN s.saveBeforeBody[e] ELSE @]
Close(e) ==
  /\ s.opened[e] /\ ~s.closeUsed[e] /\ ~s.saveWaiting[e]
  /\ s' = [s EXCEPT !.opened[e] = FALSE, !.closeUsed[e] = TRUE,
                    !.generation[e] = @ + 1]
Dispose(e) ==
  /\ s.opened[e] /\ ~s.closeUsed[e]
  /\ s' = [s EXCEPT !.opened[e] = FALSE, !.closeUsed[e] = TRUE,
                    !.generation[e] = @ + 1]

SaveNext == (IF s.edits[First] = 0 THEN Edit(First, 1)
             ELSE BeginSave(First))
            \/ HostEnter(First) \/ HostCommit(First) \/ HostReturn(First)
            \/ ClientSaveReply(First)
ReloadNext == ExternalWrite(1) \/
    (s.externalUsed /\ BeginRead(First, TRUE)) \/
    ReadSnapshot(First) \/ PublishRead(First)
CasNext == \E e \in Editors:
    (\E value \in {1, 2}: Edit(e, value)) \/ BeginSave(e) \/
    HostEnter(e) \/ HostCommit(e) \/ HostReturn(e) \/ ClientSaveReply(e)
AllNext ==
    (\E e \in Editors:
      (\E value \in {1, 2}: Edit(e, value)) \/
      (\E consent \in BOOLEAN: BeginRead(e, consent)) \/
      ReadSnapshot(e) \/ PublishRead(e) \/ FailRead(e) \/
      BeginSave(e) \/ HostEnter(e) \/ HostCommit(e) \/ HostReturn(e) \/
      ClientSaveReply(e) \/ LoseSaveReceipt(e) \/ Close(e) \/ Dispose(e))
    \/ (\E value \in {1, 2}: ExternalWrite(value)) \/ ExternalRemove
Next == CASE Scenario = "save" -> SaveNext
          [] Scenario = "reload" -> ReloadNext
          [] Scenario = "cas" -> CasNext
          [] OTHER -> AllNext
Spec == Init /\ [][Next]_vars
StableSpec == Spec /\ WF_vars(Next)

TypeOK ==
  /\ s.revision \in 0..3 /\ s.highWater \in 0..3 /\ s.body \in 0..2
  /\ s.present \in BOOLEAN /\ s.externalUsed \in BOOLEAN
  /\ s.hostOwner \in Editors \cup {"none"}
  /\ s.generation \in [Editors -> 0..5]
  /\ s.baseline \in [Editors -> 0..3] /\ s.draft \in [Editors -> 0..2]
  /\ s.baselineBody \in [Editors -> 0..2]
  /\ s.edits \in [Editors -> 0..EditLimit]
  /\ s.readPhase \in [Editors -> {"idle", "requested", "snapshot", "done"}]
  /\ s.savePhase \in [Editors -> {"idle", "sent", "working", "stored", "reply", "done"}]
  /\ s.saveResult \in [Editors -> {"none", "saved", "conflict", "busy"}]
  /\ \A field \in {"opened", "closeUsed", "dirty", "readUsed", "readConsent",
                   "readPresent", "saveUsed", "saveWaiting"}:
       s[field] \in [Editors -> BOOLEAN]
NoLostUpdate == \A e \in Editors:
  s.writes[e].done => s.writes[e].expected = s.writes[e].observed
CompleteReloadBaseline == \A e \in Editors:
  s.readPublication[e].applied /\ s.readPublication[e].present =>
    s.readPublication[e].gotRev = s.readPublication[e].expectedRev /\
    s.readPublication[e].gotBody = s.readPublication[e].expectedBody
NoStaleReload == \A e \in Editors:
  s.readPublication[e].applied => s.readPublication[e].fresh
DirtyReloadConsented == \A e \in Editors:
  s.readPublication[e].applied => s.readPublication[e].consent
RemovedSourceCloses == \A e \in Editors:
  s.readPublication[e].applied /\ ~s.readPublication[e].present =>
    ~s.readPublication[e].keptOpen
ConflictKeepsDraft == \A e \in Editors:
  s.conflicts[e].reported => s.conflicts[e].before = s.conflicts[e].after
ReadFailureKeepsDraft == \A e \in Editors:
  s.failedReads[e].reported => s.failedReads[e].before = s.failedReads[e].after
NoStaleSavePublication == \A e \in Editors:
  s.savePublication[e].applied => s.savePublication[e].fresh
NoReceiptRollback == s.revision >= s.highWater
EventuallySaved == <>(s.savePhase[First] = "done" /\ s.saveResult[First] = "saved")
EventuallyReloaded == <>(s.readPublication[First].applied /\
                         s.baseline[First] = 1 /\ s.draft[First] = 1)
=============================================================================
