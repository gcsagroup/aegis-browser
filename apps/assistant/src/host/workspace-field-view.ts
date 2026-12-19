import type {Context} from '@deepseek-ai/cordis';
import type {SessionProjectionSummaryExcluded} from '@deepseek-ai/dsh-session-projection';
import {z} from 'zod';
import {fieldViewKey, type FieldView} from '../browser/workspace-field.ts';

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap { aegisObservedFields: SessionProjectionSummaryExcluded<FieldView> }
}
const rows = z.array(z.tuple([z.number(), z.number(), z.enum(['matched','mismatched','unavailable'])]));
const schema = z.object({calls:z.array(z.number()), rows});
type State = z.infer<typeof schema>;

/** Deliver only the result/call link and its published observation. The raw
 * arguments, field values and page data never enter the projection cache. */
export function installFieldView(ctx: Context) {
  ctx.inject(['sessionProjections'], async child => {
    const handle = await child.sessionProjections.register({
      key:fieldViewKey, stateVersion:1, stateSchema:schema,
      init: ():State => ({calls:[], rows:[]}),
      apply(state:State, event):State {
        if (event.type === 'turn/end' || (event.type === 'user/message' && event.data.source.kind === 'user'))
          return state.calls.length ? {...state,calls:[]} : state;
        if (event.type === 'tool/call' && event.data.name === 'browser_workspace_action') {
          let operation:unknown;
          try { operation = JSON.parse(event.data.arguments)?.operation; } catch { return state; }
          if (operation === 'fill') return {...state, calls:[...state.calls,event.seq]};
        }
        if (event.type !== 'tool/result' || event.sourceEventSeqs?.length !== 1) return state;
        const [source] = event.sourceEventSeqs;
        if (source === undefined || !state.calls.includes(source)) return state;
        const next = {...state,calls:state.calls.filter(seq => seq !== source)};
        const message = event.data.message, [part] = message.content;
        if (message.isError || message.content.length !== 1 || part?.type !== 'text') return next;
        let field:unknown;
        try { field = JSON.parse(part.text)?.fieldAtObservation; } catch { return next; }
        if (field !== 'matched' && field !== 'mismatched' && field !== 'unavailable') return next;
        return {...next,rows:[...state.rows,[event.seq,source,field]]};
      },
      wire:{summary:false,viewSchema:rows,view:(s:State)=>s.rows},
    });
    child.effect(()=>()=>handle.dispose());
  });
}
