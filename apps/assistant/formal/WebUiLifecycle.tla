--------------------------- MODULE WebUiLifecycle ---------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS GuardEpoch, Initializers
VARIABLES connected, epoch, tasks, handlers, cleanup
vars == <<connected,epoch,tasks,handlers,cleanup>>
Init == /\ connected=FALSE /\ epoch=0
        /\ tasks=[i \in Initializers |-> [phase|->"unused",epoch|->0]]
        /\ handlers={} /\ cleanup={}
Connect(i) == /\ ~connected /\ tasks[i].phase="unused"
    /\ connected'=TRUE /\ epoch'=epoch+1
    /\ tasks'=[tasks EXCEPT ![i]=[phase|->"await-import",epoch|->epoch+1]]
    /\ UNCHANGED <<handlers,cleanup>>
Disconnect == /\ connected /\ connected'=FALSE /\ epoch'=epoch+1
    /\ handlers'=handlers \ cleanup /\ cleanup'={}
    /\ UNCHANGED tasks
ImportReady(i) == /\ tasks[i].phase="await-import"
    /\ LET accept == connected /\ (~GuardEpoch \/ tasks[i].epoch=epoch)
       IN /\ handlers'=IF accept THEN handlers \cup {i} ELSE handlers
          /\ cleanup'=IF accept THEN {i} ELSE cleanup
    /\ tasks'=[tasks EXCEPT ![i].phase="done"]
    /\ UNCHANGED <<connected,epoch>>
Next == (\E i \in Initializers: Connect(i) \/ ImportReady(i)) \/ Disconnect
OneLiveInitialization == Cardinality(handlers)<=1
NoOrphanHandlers == ~connected => handlers={}
Spec == Init /\ [][Next]_vars
=============================================================================
