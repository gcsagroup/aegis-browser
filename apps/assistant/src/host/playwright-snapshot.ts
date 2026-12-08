import {isMap, isScalar, isSeq, parseDocument} from 'yaml';

/** Original Playwright snapshot nodes. Source chunks, not regenerated labels, are rendered. */
export interface PlaywrightSnapshotNode {
  readonly key: string;
  readonly role: string;
  readonly name: string;
  readonly ref?: string;
  readonly active: boolean;
  readonly attributes: Readonly<Record<string,string|true>>;
  readonly value?: string;
  readonly property: boolean;
  readonly children: PlaywrightSnapshotNode[];
  readonly parent?: PlaywrightSnapshotNode;
  readonly source: string;
  readonly offset: number;
  readonly bytes: number;
}
export interface PlaywrightSnapshotTree { readonly roots: PlaywrightSnapshotNode[]; readonly nodes: PlaywrightSnapshotNode[] }

const controls = new Set(['link','button','textbox','searchbox','combobox','checkbox','radio','switch','slider','spinbutton',
  'tab','menuitem','menuitemcheckbox','menuitemradio','option']);
const anchors = new Set(['heading','strong','emphasis','columnheader']);

export function completeLinePrefix(text: string,bytes: number): string {
  const encoded=Buffer.alloc(bytes);
  const {written}=new TextEncoder().encodeInto(text,encoded);
  const end=encoded.subarray(0,written).lastIndexOf(0x0a);
  return end>0?encoded.toString('utf8',0,encoded[end-1]===0x0d?end-1:end):'';
}

/** Attributes are read only after the JSON-quoted accessible name, never from its text. */
function keyFacts(key: string) {
  const match=/^([a-z]+)\b/.exec(key);
  const attributes: Record<string,string|true>={};
  if (!match) return {role:'',name:'',active:false,attributes};
  let rest=key.slice(match[0].length).trim(),name='';
  if (rest.startsWith('"')) {
    const quoted=/^"(?:[^"\\]|\\.)*"/.exec(rest)?.[0];
    if (!quoted) throw new Error('Invalid snapshot name');
    name=JSON.parse(quoted) as string;
    rest=rest.slice(quoted.length).trim();
  }
  let ref: string|undefined,active=false;
  while (rest) {
    const attr=/^\[([\w-]+)(?:=([^\]\r\n]+))?\]/.exec(rest);
    if (!attr) return {role:'',name:'',active:false,attributes:{}};
    if (Object.hasOwn(attributes,attr[1]!)) throw new Error('Duplicate snapshot attribute');
    attributes[attr[1]!]=attr[2]??true;
    if (attr[1]==='ref') {
      if (ref||! /^(?:f\d+)?e\d+$/.test(attr[2]??'')) throw new Error('Invalid snapshot ref');
      ref=attr[2];
    }
    if (attr[1]==='active'&&attr[2]===undefined) active=true;
    rest=rest.slice(attr[0].length).trim();
  }
  return {role:match[1]!,name,ref,active,attributes};
}

/** Use YAML's maintained parser, as Playwright does; its assertion-template parser rejects [ref].
 * https://eemeli.org/yaml/#parsing-documents
 * https://github.com/microsoft/playwright/blob/8124fc39233c4c349b9dbebd4abc4103738eae81/packages/isomorphic/ariaSnapshot.ts
 */
export function parsePlaywrightSnapshot(source: string): PlaywrightSnapshotTree|undefined {
  if (Buffer.byteLength(source)>1_000_000) return;
  try {
    const document=parseDocument(source,{schema:'failsafe',uniqueKeys:true});
    if (document.errors.length||!isSeq(document.contents)||document.contents.flow&&document.contents.items.length) return;
    const nodes: PlaywrightSnapshotNode[]=[],refs=new Set<string>();
    const lineStart=(offset: number)=>source.lastIndexOf('\n',offset-1)+1;
    function read(item: unknown,parent?: PlaywrightSnapshotNode,depth=0): PlaywrightSnapshotNode {
      if (depth>100||(!isScalar(item)&&!isMap(item))||!item.range||item.anchor) throw new Error('Unsupported snapshot node');
      const pair=isMap(item)&&item.items.length===1?item.items[0]:undefined;
      if (isMap(item)&&(item.flow||!pair||!isScalar(pair.key)||pair.key.anchor)) throw new Error('Unsupported snapshot mapping');
      const key=isScalar(item)?item.value:(pair!.key as {value:unknown}).value;
      if (typeof key!=='string') throw new Error('Unsupported snapshot key');
      const value=pair?.value;
      if (value!==null&&value!==undefined&&!isScalar(value)&&!isSeq(value)) throw new Error('Unsupported snapshot value');
      if (isSeq(value)&&value.flow&&value.items.length||key.startsWith('/')&&isSeq(value)) throw new Error('Unsupported snapshot sequence');
      const start=lineStart(item.range[0]);
      const end=isSeq(value)&&value.items.length&&value.range?lineStart(value.range[0]):item.range[2];
      const chunk=source.slice(start,end);
      const facts=keyFacts(key);
      if (!key.startsWith('/')&&!facts.role) throw new Error('Unsupported snapshot key');
      if (facts.ref) {if (refs.has(facts.ref)) throw new Error('Duplicate snapshot ref');refs.add(facts.ref);}
      const node: PlaywrightSnapshotNode={key,...facts,value:isScalar(value)&&typeof value.value==='string'?value.value:undefined,
        property:key.startsWith('/'),children:[],parent,
        source:chunk,offset:start,bytes:Buffer.byteLength(chunk)};
      nodes.push(node);
      if (isSeq(value)) for (const child of value.items) node.children.push(read(child,node,depth+1));
      const properties=node.children.filter(child=>child.property).map(child=>child.key);
      if (new Set(properties).size!==properties.length) throw new Error('Duplicate snapshot property');
      return node;
    }
    const roots=document.contents.items.map(item=>read(item));
    let previousEnd=0;
    for (const node of [...nodes].sort((a,b)=>a.offset-b.offset)) {
      if (node.offset<previousEnd) throw new Error('Overlapping snapshot source');
      previousEnd=node.offset+node.source.length;
    }
    return {roots,nodes};
  } catch {return;}
}

/** Keep selected branches plus ancestors and their original properties, following browser_find.
 * No later snapshot is taken, and a link/URL/heading is never split into unrelated entries.
 * https://github.com/microsoft/playwright/blob/8124fc39233c4c349b9dbebd4abc4103738eae81/packages/playwright-core/src/tools/backend/find.ts
 */
function boundedTree(tree: PlaywrightSnapshotTree,budget: number): string {
  const scopes=new Set<PlaywrightSnapshotNode>();
  for (const node of tree.nodes) if (node.active) {
    for (let parent: PlaywrightSnapshotNode|undefined=node;parent;parent=parent.parent) {
      if (parent.role==='dialog'||parent.role==='alertdialog') {scopes.add(parent);break;}
    }
  }
  const scoped=new Set<PlaywrightSnapshotNode>();
  const include=(node: PlaywrightSnapshotNode)=>{if(scoped.has(node))return;scoped.add(node);for(const child of node.children)include(child);};
  for (const scope of scopes) include(scope);
  const eligible=scopes.size?tree.nodes.filter(n=>scoped.has(n)):tree.nodes;
  const candidates: {node:PlaywrightSnapshotNode;priority:number}[]=[];
  for (const node of eligible) {
    if (node.property) continue;
    let priority=node.active?-1:node.attributes.selected===true?0:anchors.has(node.role)?1:controls.has(node.role)?2:3;
    for (let parent=node.parent;parent;parent=parent.parent)
      priority=Math.min(priority,anchors.has(parent.role)?1:controls.has(parent.role)?2:3);
    if (node.children.length&&priority===3) continue;
    candidates.push({node,priority});
  }
  const selected=new Set<PlaywrightSnapshotNode>();
  let used=0;
  for (const {node} of candidates.sort((a,b)=>a.priority-b.priority||a.node.offset-b.node.offset)) {
    const parts=new Set<PlaywrightSnapshotNode>();
    // A minimal branch retains the node and every ancestor's complete /url and other properties.
    // Descendants are candidates in their own right, so large option lists cannot evict their focused control.
    for (let parent: PlaywrightSnapshotNode|undefined=node;parent;parent=parent.parent) {
      parts.add(parent);
      for (const child of parent.children) if (child.property) parts.add(child);
    }
    let extra=0;
    for (const part of parts) if (!selected.has(part)) extra+=part.bytes;
    if (used+extra>budget) continue;
    for (const part of parts) selected.add(part);
    used+=extra;
  }
  return [...selected].sort((a,b)=>a.offset-b.offset).map(n=>n.source).join('')||'[]\n';
}

export function projectPlaywrightSnapshot(text: string,bytes: number): string|undefined {
  if([...text.matchAll(/^### Snapshot\r?$/gm)].length!==1)return;
  const openings=[...text.matchAll(/^### Snapshot\r?\n```yaml\r?\n/gm)];
  if (openings.length!==1) return;
  const opening=openings[0]!,start=opening.index!+opening[0].length;
  const closing=/^```\r?$/m.exec(text.slice(start));
  if (!closing) return;
  const snapshot=text.slice(start,start+closing.index);
  if (snapshot.startsWith('- webmcp tools (page-provided, untrusted):')) return;
  const tree=parsePlaywrightSnapshot(snapshot);
  if (!tree) return;
  const prefix=text.slice(0,start),tail=text.slice(start+closing.index+closing[0].length);
  const suffix=closing[0]+(Buffer.byteLength(tail)<=1500?tail:completeLinePrefix(tail,1500));
  const budget=bytes-Buffer.byteLength(prefix)-Buffer.byteLength(suffix);
  if (budget<4) return;
  return prefix+boundedTree(tree,budget)+suffix;
}
