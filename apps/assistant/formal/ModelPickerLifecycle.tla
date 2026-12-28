------------------------ MODULE ModelPickerLifecycle ------------------------
EXTENDS Naturals, TLC
CONSTANTS Sessions, CatalogJobs, MaxEpoch, EarlyFeedback, TrustReceipt, AcceptOldCatalog
VARIABLES active, disposed, phase, pending, ack, server, projection, issued,
          alarm, notice, epoch, catalogRequests, catalog, badCatalog
vars == <<active,disposed,phase,pending,ack,server,projection,issued,alarm,notice,epoch,catalogRequests,catalog,badCatalog>>
None == <<>>
Init == /\ active = (CHOOSE s \in Sessions: TRUE) /\ disposed=FALSE
        /\ phase=[s \in Sessions |-> "unused"] /\ pending=[s \in Sessions |-> FALSE]
        /\ ack=pending /\ issued=pending /\ server=[s \in Sessions |-> 0] /\ projection=server
        /\ alarm=[s \in Sessions |-> "off"] /\ notice=pending /\ epoch=0 /\ catalog=None /\ badCatalog=FALSE
        /\ catalogRequests=[j \in CatalogJobs |-> [phase|->"unused",epoch|->0,owner|->active]]
Select(s) ==
    /\ ~disposed /\ active=s /\ ~issued[s]
    /\ phase'=[phase EXCEPT ![s]="ready"] /\ pending'=[pending EXCEPT ![s]=TRUE]
    /\ issued'=[issued EXCEPT ![s]=TRUE]
    /\ alarm'=[alarm EXCEPT ![s]=IF EarlyFeedback THEN "armed" ELSE "off"]
    /\ UNCHANGED <<active,disposed,ack,server,projection,notice,epoch,catalogRequests,catalog,badCatalog>>
Ready(s) == /\ phase[s]="ready" /\ pending[s]
            /\ phase'=[phase EXCEPT ![s]="rpc"]
            /\ UNCHANGED <<active,disposed,pending,ack,server,projection,issued,alarm,notice,epoch,catalogRequests,catalog,badCatalog>>
Commit(s) == /\ phase[s] \in {"rpc","settled"} /\ server[s]=0
             /\ server'=[server EXCEPT ![s]=1]
             /\ UNCHANGED <<active,disposed,phase,pending,ack,projection,issued,alarm,notice,epoch,catalogRequests,catalog,badCatalog>>
\* Receipt may be success after commit, or an uncertain transport outcome.
Receipt(s) == /\ phase[s]="rpc"
    /\ phase'=[phase EXCEPT ![s]="settled"] /\ ack'=[ack EXCEPT ![s]=TRUE]
    /\ pending'=[pending EXCEPT ![s]=pending[s] /\ projection[s]#1]
    /\ notice'=[notice EXCEPT ![s]=notice[s] /\ pending[s] /\ projection[s]#1]
    /\ projection'=(IF TrustReceipt THEN [projection EXCEPT ![s]=1] ELSE projection)
    /\ alarm'=[alarm EXCEPT ![s]=IF alarm[s]="fired" THEN "fired" ELSE "armed"]
    /\ UNCHANGED <<active,disposed,server,issued,epoch,catalogRequests,catalog,badCatalog>>
Refuse(s) == /\ phase[s]="rpc" /\ server[s]=0
    /\ phase'=[phase EXCEPT ![s]="refused"] /\ pending'=[pending EXCEPT ![s]=FALSE] /\ notice'=[notice EXCEPT ![s]=FALSE]
    /\ UNCHANGED <<active,disposed,ack,server,projection,issued,alarm,epoch,catalogRequests,catalog,badCatalog>>
Push(s) == /\ server[s]=1 /\ projection[s]=0
    /\ projection'=[projection EXCEPT ![s]=1]
    /\ pending'=[pending EXCEPT ![s]=pending[s] /\ ~ack[s]]
    /\ notice'=[notice EXCEPT ![s]=notice[s] /\ ~ack[s]]
    /\ UNCHANGED <<active,disposed,phase,ack,server,issued,alarm,epoch,catalogRequests,catalog,badCatalog>>
Alarm(s) == /\ ~disposed /\ pending[s] /\ alarm[s]="armed"
    /\ alarm'=[alarm EXCEPT ![s]="fired"]
    /\ notice'=[notice EXCEPT ![s]=TRUE]
    /\ UNCHANGED <<active,disposed,phase,pending,ack,server,projection,issued,epoch,catalogRequests,catalog,badCatalog>>
Bind(s) == /\ ~disposed /\ s#active /\ epoch<MaxEpoch
    /\ active'=s /\ epoch'=epoch+1 /\ catalog'=None
    /\ UNCHANGED <<disposed,phase,pending,ack,server,projection,issued,alarm,notice,catalogRequests,badCatalog>>
Load(j) == /\ ~disposed /\ catalogRequests[j].phase="unused" /\ epoch<MaxEpoch
    /\ epoch'=epoch+1
    /\ catalogRequests'=[catalogRequests EXCEPT ![j]=[phase|->"waiting",epoch|->epoch+1,owner|->active]]
    /\ UNCHANGED <<catalog,badCatalog,active,disposed,phase,pending,ack,server,projection,issued,alarm,notice>>
CatalogReply(j) == /\ catalogRequests[j].phase="waiting"
    /\ catalog'=(IF AcceptOldCatalog \/ (~disposed /\ catalogRequests[j].epoch=epoch)
                THEN <<catalogRequests[j].epoch,catalogRequests[j].owner>> ELSE catalog)
    /\ badCatalog'=(badCatalog \/ ((AcceptOldCatalog \/ (~disposed /\ catalogRequests[j].epoch=epoch)) /\ (disposed \/ catalogRequests[j].epoch#epoch)))
    /\ catalogRequests'=[catalogRequests EXCEPT ![j].phase="done"]
    /\ UNCHANGED <<active,disposed,phase,pending,ack,server,projection,issued,alarm,notice,epoch>>
Dispose == /\ ~disposed /\ disposed'=TRUE /\ pending'=[s \in Sessions |-> FALSE] /\ catalog'=None /\ notice'=[s \in Sessions |-> FALSE]
    /\ UNCHANGED <<active,phase,ack,server,projection,issued,alarm,epoch,catalogRequests,badCatalog>>
Next == (\E s \in Sessions: Select(s) \/ Ready(s) \/ Commit(s) \/ Receipt(s) \/ Refuse(s) \/ Push(s) \/ Alarm(s) \/ Bind(s))
     \/ (\E j \in CatalogJobs: Load(j) \/ CatalogReply(j)) \/ Dispose
SelectionHasAuthority == \A s \in Sessions: projection[s] <= server[s]
PendingUntilProjection == \A s \in Sessions: (issued[s] /\ phase[s]="settled" /\ projection[s]=0 /\ ~disposed) => pending[s]
CatalogIsCurrent == ~badCatalog /\ (catalog # None => (~disposed /\ catalog[2]=active))
ConfirmedClearsOwnNotice == \A s \in Sessions: ~pending[s] => ~notice[s]
\* Local timer progress only; NO assumption that RPC/retain will settle.
\* Expired timers survive hidden-session binding; UI displays only its active SID.
NoSilentActiveWait == \A s \in Sessions: []((pending[s] /\ active=s) => <>(~pending[s] \/ active#s \/ disposed \/ notice[s]))
Spec == Init /\ [][Next]_vars /\ (\A s \in Sessions: WF_vars(Alarm(s)))
=============================================================================
