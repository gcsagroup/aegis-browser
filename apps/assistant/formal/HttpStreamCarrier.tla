------------------------- MODULE HttpStreamCarrier -------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS ByteBudget, BatchLimit, Fault
VARIABLE s
vars == <<s>>

Ids == {1, 2}
Epochs == {0, 1}
Pairs == Ids \X Epochs
Pair(id, epoch) == <<id, epoch>>
Current(id) == Pair(id, s.epoch[id])
Other(id) == IF id = 1 THEN 2 ELSE 1
Order == IF s.readStart = 1 THEN <<1, 2>> ELSE <<2, 1>>
SeqSet(q) == {q[i] : i \in 1..Len(q)}
Prefix(n) == IF n = 0 THEN <<>> ELSE SubSeq(<<1, 2, 3>>, 1, n)
Prefixes == {Prefix(n) : n \in 0..3}

\* Packets 1/2 are data; packet 3 is terminal. The second stream's first
\* packet needs an otherwise empty response. Costs abstract encoded bytes,
\* not JavaScript string length or an exact JSON envelope.
Cost(id, packet) == IF id = 2 /\ packet = 1 THEN 2 ELSE 1
RECURSIVE SumCosts(_, _)
SumCosts(id, q) == IF Len(q) = 0 THEN 0
                  ELSE Cost(id, Head(q)) + SumCosts(id, Tail(q))
WireCost == SumCosts(1, s.batch[1]) + SumCosts(2, s.batch[2])
Ready(id) == s.live[id] /\ s.head[Current(id)] # 0
Eligible(id) == Ready(id) /\ Cost(id, s.head[Current(id)]) <= ByteBudget
WireFor(p) == IF s.readEpoch[p[1]] = p[2] THEN s.batch[p[1]] ELSE <<>>
Accounted(p) == SeqSet(s.delivered[p]) \cup SeqSet(WireFor(p))
                \cup (IF s.head[p] = 0 THEN {} ELSE {s.head[p]})

Init ==
  s = [epoch |-> [id \in Ids |-> 0], live |-> [id \in Ids |-> TRUE],
       produced |-> [p \in Pairs |-> 0], pending |-> {},
       head |-> [p \in Pairs |-> 0], delivered |-> [p \in Pairs |-> <<>>],
       phase |-> "idle", cursor |-> 1, readStart |-> 1, scan |-> 1,
       readEpoch |-> [id \in Ids |-> 0], batch |-> [id \in Ids |-> <<>>],
       eligible |-> [id \in Ids |-> FALSE], skipped |-> [id \in Ids |-> 0],
       leaked |-> FALSE]

\* One pending next() per stream INSTANCE, including a cancelled instance
\* still quiescing while the same wire id has already opened a new epoch.
StartPull(id) ==
  LET p == Current(id) IN
    /\ s.live[id] /\ p \notin s.pending /\ s.head[p] = 0
    /\ s.produced[p] < 3
    /\ s' = [s EXCEPT !.pending = @ \cup {p}]

ResolvePull(p) ==
  /\ p \in s.pending
  /\ IF s.live[p[1]] /\ p = Current(p[1])
       THEN s' = [s EXCEPT !.pending = @ \ {p},
                           !.produced[p] = @ + 1,
                           !.head[p] = s.produced[p] + 1]
       ELSE s' = [s EXCEPT !.pending = @ \ {p}]

BeginRead ==
  /\ s.phase = "idle" /\ (\E id \in Ids: Ready(id))
  /\ s' = [s EXCEPT !.phase = "draining", !.readStart = s.cursor,
                    !.cursor = IF Fault = "no-rotate" THEN s.cursor ELSE Other(s.cursor),
                    !.scan = 1, !.readEpoch = s.epoch,
                    !.eligible = [id \in Ids |-> Eligible(id)],
                    !.batch = [id \in Ids |-> <<>>]]

HeadUsable(id) == s.live[id] /\ s.readEpoch[id] = s.epoch[id]
                 /\ s.head[Current(id)] # 0
CanTake(id) ==
  /\ HeadUsable(id)
  /\ Len(s.batch[id]) < BatchLimit
  /\ WireCost + Cost(id, s.head[Current(id)]) <= ByteBudget
  /\ s.batch[id] # <<3>>
  /\ ~(s.head[Current(id)] = 3 /\ Len(s.batch[id]) > 0)

\* The response is keyed by id: data.values may contain multiple data
\* packets, but a terminal never shares that id's frame with preceding data.
TakeHead ==
  /\ s.phase = "draining" /\ s.scan <= 2
  /\ LET id == Order[s.scan]
         p == Current(id)
     IN /\ CanTake(id)
        /\ s' = [s EXCEPT !.batch[id] = Append(@, s.head[p]), !.head[p] = 0]

Advance ==
  /\ s.phase = "draining" /\ s.scan <= 2
  /\ LET id == Order[s.scan]
         p == Current(id)
         overBytes == HeadUsable(id)
                      /\ WireCost + Cost(id, s.head[p]) > ByteBudget
         blockedFirst == overBytes /\ Len(s.batch[id]) = 0
     IN /\ (~CanTake(id) \/ Len(s.batch[id]) > 0)
        /\ s' = [s EXCEPT !.scan = IF blockedFirst THEN 3 ELSE @ + 1,
                     !.cursor = IF blockedFirst /\ Fault # "no-rotate" THEN id ELSE @,
                     !.head[p] = IF Fault = "drop-head" /\ overBytes THEN 0 ELSE @]

FinishRead ==
  /\ s.phase = "draining" /\ s.scan = 3
  /\ s' = [s EXCEPT !.phase = "inflight",
                    !.batch = [id \in Ids |->
                      IF s.live[id] /\ s.readEpoch[id] = s.epoch[id]
                      THEN s.batch[id] ELSE <<>>],
                    !.skipped = [id \in Ids |->
                      IF s.eligible[id] /\ s.live[id]
                         /\ s.readEpoch[id] = s.epoch[id] /\ Len(s.batch[id]) = 0
                      THEN s.skipped[id] + 1 ELSE 0]]

Accept(id) == s.live[id] /\ (s.readEpoch[id] = s.epoch[id] \/ Fault = "old-epoch")

\* The captured response can arrive after cancel/reopen. Only the current
\* exact stream instance may consume its values; the old batch is not replayed.
DeliverValue(id) ==
  /\ s.phase = "inflight" /\ Len(s.batch[id]) > 0
  /\ LET p == Current(id)
         packet == Head(s.batch[id])
     IN s' = [s EXCEPT
          !.delivered[p] = IF Accept(id) THEN Append(@, packet) ELSE @,
          !.leaked = @ \/ (Accept(id) /\ s.readEpoch[id] # s.epoch[id]),
          !.live[id] = IF Accept(id) /\ packet = 3 THEN FALSE ELSE @,
          !.batch[id] = IF Accept(id) THEN Tail(@) ELSE <<>>]

\* Values are consumed separately, so cancellation/reopening is explored
\* between two yields inside one data.values frame, not only between reads.
EndRead ==
  /\ s.phase = "inflight" /\ (\A id \in Ids: Len(s.batch[id]) = 0)
  /\ s' = [s EXCEPT !.phase = "idle"]

Cancel(id) ==
  /\ s.live[id]
  /\ s' = [s EXCEPT !.live[id] = FALSE, !.head[Current(id)] = 0,
                    !.skipped[id] = 0]

Reopen(id) ==
  /\ ~s.live[id] /\ s.epoch[id] = 0
  /\ s' = [s EXCEPT !.epoch[id] = 1, !.live[id] = TRUE, !.skipped[id] = 0]

Next == (\E id \in Ids: StartPull(id) \/ Cancel(id) \/ Reopen(id))
        \/ (\E p \in Pairs: ResolvePull(p))
        \/ BeginRead \/ TakeHead \/ Advance \/ FinishRead
        \/ (\E id \in Ids: DeliverValue(id)) \/ EndRead

TypeOK ==
  /\ s.epoch \in [Ids -> Epochs] /\ s.live \in [Ids -> BOOLEAN]
  /\ s.produced \in [Pairs -> 0..3] /\ s.pending \subseteq Pairs
  /\ s.head \in [Pairs -> 0..3] /\ s.delivered \in [Pairs -> Seq(1..3)]
  /\ s.phase \in {"idle", "draining", "inflight"}
  /\ s.cursor \in Ids /\ s.readStart \in Ids /\ s.scan \in 1..3
  /\ s.readEpoch \in [Ids -> Epochs] /\ s.batch \in [Ids -> Seq(1..3)]
  /\ s.eligible \in [Ids -> BOOLEAN] /\ s.skipped \in [Ids -> Nat]
  /\ s.leaked \in BOOLEAN
SinglePending == \A p \in Pairs: p \in s.pending => s.head[p] = 0
BoundedDrain == WireCost <= ByteBudget /\ (\A id \in Ids: Len(s.batch[id]) <= BatchLimit)
UniqueFrameShape == \A id \in Ids:
  s.batch[id] = <<3>> \/ \A i \in 1..Len(s.batch[id]): s.batch[id][i] \in {1, 2}
FIFO == \A p \in Pairs: s.delivered[p] \in Prefixes
TerminalAfterData == \A p \in Pairs:
  3 \in SeqSet(s.delivered[p]) => s.delivered[p] = <<1, 2, 3>>
NoLostHead == \A id \in Ids:
  s.live[id] => Accounted(Current(id)) = 1..s.produced[Current(id)]
NoEpochLeak == ~s.leaked
\* Bounded opportunity, not unconditional network liveness: a continuously
\* eligible head fitting an empty response cannot be skipped by two reads.
EligibleHeadGetsTurn == \A id \in Ids: s.skipped[id] <= 1

Spec == Init /\ [][Next]_vars
=============================================================================
