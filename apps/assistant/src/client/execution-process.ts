import type {ExecutionRecord} from './execution-records.ts';

/** One presentation slot. The official transcript owns actions and terminal facts. */
export function createExecutionProcess(document: Document) {
  const element = document.createElement('div'); element.className = 'execution-process execution-header'; element.hidden = true;
  const activity = document.createElement('div'); activity.className = 'execution-activity'; activity.hidden = true;
  element.append(activity);
  let hasOperations = false, active = false;
  const render = () => {
    activity.hidden = !active;
    element.dataset.activity = String(active);
    element.hidden = !active;
  };
  const setActivity = (node?: HTMLElement) => {
    // The caller may present a new command (for example preparing a retry)
    // in a settled row before its next formal turn exists.
    active = !!node;
    if (active && node && node.parentElement !== activity) activity.append(node);
    render();
  };
  return {element, get hasOperations() {return hasOperations;}, activity: setActivity,
    update(records: readonly ExecutionRecord[], terminal: boolean, _endKind?: string, _elapsedMs?: number) {
      hasOperations = records.length > 0;
      if (terminal) active = false;
      render();
    },
  };
}
