-------------------------- MODULE AssistantPipeline --------------------------
\* HISTORICAL: total research deadline was retired; not current acceptance.
EXTENDS Naturals, FiniteSets, TLC

\* Bounded protocol model; a Tick is timer delivery, not a real-time proof.
CONSTANTS Sessions, MaxTurns, MaxSteps, Deadline, AcceptStale, ResetDeadline, RetargetRequest
VARIABLES phase, turn, step, age, budgetAge, research, generation, document,
          permitted, shared, pending, active, evidence, steering, queued,
          modelRevision, requested, stalePublished, mismatchedRequest

vars == <<phase, turn, step, age, budgetAge, research, generation, document,
          permitted, shared, pending, active, evidence, steering, queued,
          modelRevision, requested, stalePublished, mismatchedRequest>>
Terminal == {"Idle", "Completed", "Stopped", "TimedOut", "Failed"}
ToolKinds == {"Search", "PublicRead", "SharedRead", "Action"}
ResearchKinds == {"Search", "PublicRead"}
Running == {"Ready", "Model", "ToolReady"} \cup ToolKinds
Jobs == Sessions \X (1..MaxTurns) \X (0..1) \X (0..1) \X ({"Model"} \cup ToolKinds) \X (1..MaxSteps) \X (0..1)
None == <<>>
Job(s,kind,n) == <<s, turn[s], generation[s], document[s], kind, n, modelRevision>>

Init == /\ phase = [s \in Sessions |-> "Idle"]
        /\ turn = [s \in Sessions |-> 0]
        /\ step = turn /\ age = turn /\ budgetAge = turn
        /\ research = [s \in Sessions |-> FALSE]
        /\ generation = turn /\ document = turn
        /\ permitted = [s \in Sessions |-> TRUE] /\ shared = permitted
        /\ pending = {} /\ evidence = {}
        /\ active = [s \in Sessions |-> None]
        /\ requested = [s \in Sessions |-> ""]
        /\ steering = research /\ queued = research
        /\ modelRevision = 0 /\ stalePublished = FALSE /\ mismatchedRequest = FALSE

Begin(s) ==
    /\ phase[s] \in Terminal /\ turn[s] < MaxTurns
    /\ phase' = [phase EXCEPT ![s] = "Ready"]
    /\ turn' = [turn EXCEPT ![s] = @ + 1]
    /\ step' = [step EXCEPT ![s] = 0]
    /\ age' = [age EXCEPT ![s] = 0] /\ budgetAge' = [budgetAge EXCEPT ![s] = 0]
    /\ research' = [research EXCEPT ![s] = FALSE]
    /\ active' = [active EXCEPT ![s] = None]
    /\ requested' = [requested EXCEPT ![s] = ""]
    /\ steering' = [steering EXCEPT ![s] = FALSE]
    /\ queued' = [queued EXCEPT ![s] = FALSE]
    /\ UNCHANGED <<generation, document, permitted, shared, pending,
                   evidence, modelRevision, stalePublished, mismatchedRequest>>

PrepareModelStep(s) ==
    /\ phase[s] = "Ready" /\ step[s] < MaxSteps
    /\ phase' = [phase EXCEPT ![s] = "Model"]
    /\ step' = [step EXCEPT ![s] = @ + 1]
    /\ active' = [active EXCEPT ![s] = Job(s,"Model",step[s]+1)]
    /\ pending' = pending \cup {Job(s,"Model",step[s]+1)}
    /\ steering' = [steering EXCEPT ![s] = FALSE]
    /\ UNCHANGED <<turn, age, budgetAge, research, generation, document, permitted,
                   shared, evidence, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

DispatchTool(s) ==
    /\ phase[s] = "ToolReady" /\ requested[s] \in ToolKinds
    /\ (requested[s] = "SharedRead" => shared[s])
    /\ (requested[s] = "Action" => permitted[s])
    /\ ~(requested[s] \in ResearchKinds /\ age[s] = Deadline)
    /\ phase' = [phase EXCEPT ![s] = requested[s]]
    /\ active' = [active EXCEPT ![s] = Job(s,requested[s],step[s])]
    /\ pending' = pending \cup {Job(s,requested[s],step[s])}
    /\ research' = [research EXCEPT ![s] = @ \/ requested[s] \in ResearchKinds]
    /\ budgetAge' = (IF ResetDeadline /\ requested[s] \in ResearchKinds
                     THEN [budgetAge EXCEPT ![s] = 0] ELSE budgetAge)
    /\ UNCHANGED <<turn, step, age, generation, document, permitted, shared, evidence,
                   steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

ExpireBeforeDispatch(s) ==
    /\ phase[s] = "ToolReady" /\ requested[s] \in ResearchKinds /\ age[s] = Deadline
    /\ phase' = [phase EXCEPT ![s] = "TimedOut"]
    /\ research' = [research EXCEPT ![s] = TRUE]
    /\ active' = [active EXCEPT ![s] = None]
    /\ UNCHANGED <<turn, step, age, budgetAge, generation, document, permitted, shared,
                   pending, evidence, steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Fresh(j) ==
    /\ phase[j[1]] = j[5] /\ active[j[1]] = j
    /\ turn[j[1]] = j[2] /\ generation[j[1]] = j[3] /\ step[j[1]] = j[6]
    /\ (j[5] \in {"SharedRead","Action"} => document[j[1]] = j[4])
    /\ (j[5] = "SharedRead" => shared[j[1]])
    /\ (j[5] = "Action" => permitted[j[1]])

Reply(j, outcome) ==
    /\ j \in pending /\ outcome \in ToolKinds \cup {"Final","Error"}
    /\ pending' = pending \ {j}
    /\ LET fresh == Fresh(j)
           accept == fresh \/ AcceptStale
       IN /\ evidence' = (IF accept /\ outcome # "Error" THEN evidence \cup {j} ELSE evidence)
          /\ stalePublished' = (stalePublished \/ (accept /\ outcome # "Error" /\ ~fresh))
          /\ mismatchedRequest' = (mismatchedRequest \/
                (fresh /\ j[5] = "Model" /\ RetargetRequest /\ modelRevision # j[7]))
          /\ phase' = (IF ~fresh THEN phase ELSE [phase EXCEPT ![j[1]] =
                 IF j[5] # "Model" THEN "Ready"
                 ELSE IF outcome = "Final" THEN (IF steering[j[1]] THEN "Ready" ELSE "Completed")
                 ELSE IF outcome = "Error" THEN "Failed" ELSE "ToolReady"])
          /\ requested' = (IF fresh /\ j[5] = "Model" /\ outcome \in ToolKinds
                           THEN [requested EXCEPT ![j[1]] = outcome] ELSE requested)
          /\ active' = (IF fresh THEN [active EXCEPT ![j[1]] = None] ELSE active)
    /\ UNCHANGED <<turn, step, age, budgetAge, research, generation, document,
                   permitted, shared, steering, queued, modelRevision>>

Stop(s) ==
    /\ phase[s] \in Running
    /\ phase' = [phase EXCEPT ![s] = "Stopped"]
    /\ active' = [active EXCEPT ![s] = None]
    \* Pending callbacks remain possible; pending human input is preserved.
    /\ UNCHANGED <<turn, step, age, budgetAge, research, generation, document, permitted,
                   shared, pending, evidence, steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Tick ==
    /\ \E s \in Sessions : phase[s] \in Running /\ age[s] < Deadline
    /\ age' = [s \in Sessions |-> IF phase[s] \in Running /\ age[s] < Deadline THEN age[s]+1 ELSE age[s]]
    /\ budgetAge' = [s \in Sessions |-> IF phase[s] \in Running /\ budgetAge[s] < Deadline THEN budgetAge[s]+1 ELSE budgetAge[s]]
    /\ phase' = [s \in Sessions |-> IF phase[s] \in Running /\ research[s] /\ budgetAge'[s] = Deadline THEN "TimedOut" ELSE phase[s]]
    /\ active' = [s \in Sessions |-> IF phase'[s] = "TimedOut" THEN None ELSE active[s]]
    /\ UNCHANGED <<turn, step, research, generation, document, permitted, shared, pending, evidence,
                   steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Revoke(s) ==
    /\ permitted[s] \/ shared[s]
    /\ permitted' = [permitted EXCEPT ![s] = FALSE] /\ shared' = [shared EXCEPT ![s] = FALSE]
    /\ phase' = (IF phase[s] \in {"SharedRead","Action"} THEN [phase EXCEPT ![s] = "Stopped"] ELSE phase)
    /\ active' = (IF phase[s] \in {"SharedRead","Action"} THEN [active EXCEPT ![s] = None] ELSE active)
    /\ UNCHANGED <<turn, step, age, budgetAge, research, generation, document, pending,
                   evidence, steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Restart(s) ==
    /\ generation[s] = 0 /\ generation' = [generation EXCEPT ![s] = 1]
    /\ phase' = [phase EXCEPT ![s] = "Stopped"] /\ active' = [active EXCEPT ![s] = None]
    /\ UNCHANGED <<turn, step, age, budgetAge, research, document, permitted, shared,
                   pending, evidence, steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Navigate(s) ==
    /\ document[s] = 0 /\ document' = [document EXCEPT ![s] = 1]
    /\ phase' = (IF phase[s] \in {"SharedRead","Action"} THEN [phase EXCEPT ![s] = "Stopped"] ELSE phase)
    /\ active' = (IF phase[s] \in {"SharedRead","Action"} THEN [active EXCEPT ![s] = None] ELSE active)
    /\ UNCHANGED <<turn, step, age, budgetAge, research, generation, permitted, shared, pending,
                   evidence, steering, queued, modelRevision, requested, stalePublished, mismatchedRequest>>

Input(s, mode) ==
    /\ phase[s] \in Running /\ mode \in {"steer","queue"}
    /\ steering' = (IF mode = "steer" THEN [steering EXCEPT ![s] = TRUE] ELSE steering)
    /\ queued' = (IF mode = "queue" THEN [queued EXCEPT ![s] = TRUE] ELSE queued)
    /\ UNCHANGED <<phase, turn, step, age, budgetAge, research, generation, document, permitted,
                   shared, pending, active, evidence, modelRevision, requested, stalePublished, mismatchedRequest>>

Configure ==
    /\ modelRevision = 0 /\ modelRevision' = 1
    /\ UNCHANGED <<phase, turn, step, age, budgetAge, research, generation, document, permitted,
                   shared, pending, active, evidence, steering, queued, requested, stalePublished, mismatchedRequest>>

Next ==
    \/ (\E s \in Sessions : Begin(s) \/ PrepareModelStep(s) \/ DispatchTool(s) \/ ExpireBeforeDispatch(s)
                            \/ Stop(s) \/ Revoke(s) \/ Restart(s) \/ Navigate(s)
                            \/ (\E m \in {"steer","queue"} : Input(s,m)))
    \/ (\E j \in pending, o \in ToolKinds \cup {"Final","Error"} : Reply(j,o))
    \/ Tick \/ Configure

TypeOK == /\ phase \in [Sessions -> Terminal \cup Running] /\ turn \in [Sessions -> 0..MaxTurns]
          /\ step \in [Sessions -> 0..MaxSteps] /\ age \in [Sessions -> 0..Deadline]
          /\ pending \subseteq Jobs /\ evidence \subseteq Jobs
NoLatePublication == ~stalePublished
ResearchBounded == \A s \in Sessions : research[s] /\ age[s] = Deadline => phase[s] \in Terminal
NoUnauthorizedAction == \A s \in Sessions : phase[s] = "Action" => permitted[s]
NoUnsharedRead == \A s \in Sessions : phase[s] = "SharedRead" => shared[s]
ModelRequestPinned == ~mismatchedRequest
ResearchTerminates == \A s \in Sessions : (phase[s] \in ResearchKinds) ~> (phase[s] \in Terminal)
Spec == Init /\ [][Next]_vars /\ WF_vars(Tick) /\ (\A s \in Sessions : WF_vars(ExpireBeforeDispatch(s)))
=============================================================================
