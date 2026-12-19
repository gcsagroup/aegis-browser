import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { regenerationSource, type regenerationInputs } from '../regeneration.ts';
import type { TranscriptEvent, TranscriptRow } from './transcript.ts';
import {stoppedHistoryPublication, publicationMatchesKnownOrigins} from '../stopped-history.ts';

type TurnRow = Extract<TranscriptRow, { kind: 'turn' }>;
type Position = { event: number; part: number };
type Owner = { id: string; rootTurn?: number; at: Position };
type Step = { owner?: Owner; at: Position; fixed?: true };
const compare = (a: Position, b: Position) => a.event - b.event || a.part - b.part;

/** Execution turns remain intact. Only presentation is split at claimed human
 * inputs; step/attempt identity anchors both transient and settled output.
 */
export function orderTranscriptRows(rows: readonly TranscriptRow[], events: readonly TranscriptEvent[],
  activeTurn: number | undefined, inputs: ReturnType<typeof regenerationInputs>) {
  const users = new Map(rows.filter(row => row.kind === 'user').map(row => [row.key, row]));
  const positioned: { row: TranscriptRow; at: Position }[] = [];
  const seenUsers = new Set<string>(), seenInputs = new Set<string>();
  const owners = new Map<number, Owner>(), steps = new Map<string, Step>();
  const answers = new Map<string, Step>(), starts = new Map<number, Position>();
  const latestSteps = new Map<number, { number: number; point: Step }>();
  let current: number | undefined, previousOwner: Owner | undefined;
  const accept = (message: UserMessage, index: number, part: number) => {
    if (message.source.kind === 'user') {
      const key = `user:${message.id}`, row = users.get(key);
      if (row && !seenUsers.has(key)) { seenUsers.add(key); positioned.push({ row, at: { event: index, part } }); }
    }
    if (seenInputs.has(message.id)) return;
    const regeneration = regenerationSource(message.source);
    if (message.source.kind !== 'user' && !regeneration) return;
    seenInputs.add(message.id);
    const owner: Owner = { id: regeneration?.originalMessageId ?? message.id, at: { event: index, part: part + 1 },
      ...regeneration ? { rootTurn: regeneration.rootTurn } : {} };
    if (current !== undefined) {
      owners.set(current, owner);
      const pending = latestSteps.get(current)?.point;
      // A paged/legacy window may omit claim. Admission can fill an otherwise
      // pending step, but can never reassign material already shown.
      if (pending && !pending.fixed) {
        pending.owner = owner;
        if (compare(owner.at, pending.at) > 0) pending.at = owner.at;
      }
    }
    previousOwner = owner;
  };
  for (let index = 0; index < events.length; index++) {
    const event = events[index]!;
    if (event.type === 'turn/start') {
      current = event.data.turn; starts.set(current, { event: index, part: 0 });
      if (previousOwner) owners.set(current, previousOwner);
    }
    const claimed = inputs.claimEvents.get(event.seq) ?? [];
    for (let part = 0; part < claimed.length; part++) accept(claimed[part]!, index, part * 2);
    if (event.type === 'user/message') accept(event.data, index, 0);
    if (event.type === 'step/start') {
      const key = `${event.data.turn}:${event.data.step}`;
      const point = steps.get(key) ?? { owner: owners.get(event.data.turn), at: { event: index, part: 0 } };
      steps.set(key, point);
      if (event.data.step >= (latestSteps.get(event.data.turn)?.number ?? -1)) latestSteps.set(event.data.turn, { number: event.data.step, point });
    }
    if (event.type === 'assistant/message' || event.type === 'assistant/attempt' || event.type === 'assistant/live-chunk'
      || event.type === 'tool/call' || event.type === 'tool/result') {
      const key = `${event.data.turn}:${event.data.step}`;
      const point = steps.get(key) ?? { owner: owners.get(event.data.turn), at: { event: index, part: 0 } };
      point.fixed = true; steps.set(key, point);
      if (event.type === 'assistant/message' || event.type === 'assistant/attempt') answers.set(`assistant:${key}`, point);
      if (event.type === 'assistant/live-chunk') answers.set(`live:${key}:${event.data.attemptId}`, point);
    }
    if (event.type === 'turn/end' && current === event.data.turn) current = undefined;
  }
  let activeRowKey: string | undefined;
  for (const original of rows) {
    if (original.kind !== 'turn') continue;
    const latest = owners.get(original.turn);
    const fallback: Step = { owner: latest, at: latest?.at ?? starts.get(original.turn) ?? { event: events.length, part: 0 } };
    const groups = new Map<string, { row: TurnRow; at: Position; owner?: Owner }>();
    const group = (point: Step) => {
      const id = point.owner?.id ?? '', existing = groups.get(id);
      if (existing) { if (compare(point.at, existing.at) < 0) existing.at = point.at; return existing; }
      const value = { owner: point.owner, at: point.at, row: { ...original, rootTurn: point.owner ? point.owner.rootTurn : original.rootTurn,
        questionId: point.owner?.id, answers: [], files: undefined, images: undefined, operations: undefined,
        workspaceRead: undefined, workspaceSteps: undefined, workspaceTargets: undefined, workspacePreviewStep: undefined, workspacePreviewPart: undefined,
        notice: '', imageNotice: undefined, actionNotice: undefined, budgetNotice: undefined,
        evidence: { searches: [] } } as TurnRow };
      groups.set(id, value); return value;
    };
    const answerPoint = (answer: TurnRow['answers'][number]) => answers.get(answer.key)
      ?? (answer.step === undefined ? undefined : steps.get(`${original.turn}:${answer.step}`)) ?? fallback;
    for (const answer of original.answers) group(answerPoint(answer)).row.answers.push(answer);
    for (const file of original.files ?? []) {
      const point = file.step === undefined ? fallback : steps.get(`${original.turn}:${file.step}`) ?? fallback;
      (group(point).row.files ??= []).push(file);
    }
    for (const image of original.images ?? []) {
      const point = steps.get(`${original.turn}:${image.step}`) ?? fallback;
      (group(point).row.images ??= []).push(image);
    }
    for (const operation of original.operations ?? []) {
      const point = steps.get(`${original.turn}:${operation.step}`) ?? fallback;
      (group(point).row.operations ??= []).push(operation);
    }
    for (const activity of original.workspaceSteps ?? []) {
      const row = group(steps.get(`${original.turn}:${activity.step}`) ?? fallback).row;
      if (row.workspacePreviewStep === undefined || activity.step < row.workspacePreviewStep
        || activity.step === row.workspacePreviewStep && activity.part !== undefined
          && (row.workspacePreviewPart === undefined || activity.part < row.workspacePreviewPart)) {
        row.workspacePreviewStep = activity.step; row.workspacePreviewPart = activity.part;
      }
      const previous = row.workspaceTargets ?? [], targets = activity.targetIds;
      // An inventory has no selected result. Never replace a specific page with a sibling.
      if (activity.inventory && previous.length) continue;
      row.workspaceRead = activity.read;
      row.workspaceTargets = (targets.length === 1 ? [...previous.filter(id => id !== targets[0]), targets[0]!]
        : [...new Set([...previous, ...targets])]).slice(-10);
    }
    // Notices and the existing aggregate evidence describe the execution turn.
    // Show them once, at its tail, rather than duplicating them as per-answer citations.
    const tail = latest ? group(fallback) : [...groups.values()].sort((a, b) => compare(a.at, b.at)).at(-1) ?? group(fallback);
    tail.row.notice = original.notice; tail.row.actionNotice = original.actionNotice; tail.row.budgetNotice = original.budgetNotice;
    tail.row.imageNotice = original.imageNotice; tail.row.evidence = original.evidence;
    tail.row.settlingStep = original.settlingStep;
    const segments = [...groups.values()].sort((a, b) => compare(a.at, b.at));
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index]!;
      segment.row.answers.sort((a, b) => compare(answerPoint(a).at, answerPoint(b).at));
      segment.row.files?.sort((a, b) => (a.step ?? Infinity) - (b.step ?? Infinity));
      segment.row.key = index === 0 ? original.key : `${original.key}:input:${segment.owner?.id ?? index}`;
      segment.row.continued = segment !== tail || undefined;
      segment.row.processScope = segments.length > 1 && segment === tail || undefined;
      if (segment !== tail) segment.row.settlingStep = undefined;
      positioned.push({ row: segment.row, at: segment.at });
    }
    if (original.turn === activeTurn) activeRowKey = tail.row.key;
  }
  // A user row normally has a claim/admission anchor. Keep unfamiliar legacy
  // material visible rather than guessing a new delivery event for it.
  const durable = events.filter(event => event.type !== 'assistant/live-chunk');
  const historical = new Map<string, number>(durable.flatMap(event => {
    const value = stoppedHistoryPublication(event);
    return value?.source.claimSeq !== undefined && value.source.originalInput.kind === 'rpc'
      && publicationMatchesKnownOrigins(value, durable) ? [[`user:${value.source.originalId}`, value.source.claimSeq] as const] : [];
  }));
  for (const [key, row] of users) if (!seenUsers.has(key)) {
    const claim = historical.get(key);
    const anchor = claim === undefined ? -1 : events.findIndex(event => Number(event.seq) >= claim);
    // This is only a display anchor. Calling accept() here would steal the
    // current turn's question owner. Missing old prefixes sort before this window.
    positioned.push({row, at: claim === undefined ? {event: events.length, part: 0}
      : {event: (anchor < 0 ? events.length : anchor) - .5, part: claim}});
  }
  positioned.sort((a, b) => compare(a.at, b.at));
  return { rows: positioned.map(item => item.row), activeRowKey };
}
