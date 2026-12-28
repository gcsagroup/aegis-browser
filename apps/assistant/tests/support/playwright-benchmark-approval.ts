import ts from 'typescript';
import {parsePlaywrightSnapshot,type PlaywrightSnapshotNode as Node} from '../../src/host/playwright-snapshot.ts';

export interface BenchmarkEvent {seq:number;type:string;data:Record<string,unknown>}
export interface BenchmarkCall {seq:number;name:string;arguments:unknown}
export interface BenchmarkTaskScope {hosts:readonly string[];practice?:boolean;stopAtPath?:string;fixtureOrigin?:string}
export interface BenchmarkApprovalDecision {approved:boolean;review?:true;reason:string;sourceSeq?:number;sourceKind?:string;ref?:string;role?:string}
const prefix='mcp__playwright-mcp__browser_';
const committed=/\b(?:logout|log out|signout|sign out|delete|remove account|checkout|payment|unsubscribe|purchase|buy now|book now|reserve|add to cart|submit order|confirm order|donate|register|publish|finish|send)\b|购买|付款|支付|预订|下单|删除|注销|订阅|加入购物车/u;
const privateField=/\b(?:password|passcode|credit card|security code|email|e-mail|recipient|message|reply|comment|feedback)\b|密码|验证码|信用卡|邮箱|收件人|留言/u;
const queryName=/\b(?:search|query|find|filter|from|to|origin|destination|departure|arrival|where|city|cities|airport|station|location)\b|搜索|查询|筛选|出发|目的地|到达|起点|终点|哪里|哪儿|城市|机场|车站|地点/u;
const publicView=/\b(?:search|filter|sort|next|previous|load more|show more|share|copy|menu|directions|apply|view all|reject all|see all|read more|reviews|related|expand|select|result|show|details|close|cancel)\b|搜索|筛选|查看|下一页|显示|分享|复制|路线|详情|关闭|取消|展开|收起/u;
const inputRoles=new Set(['textbox','searchbox','combobox']);
const readNames=new Set(['snapshot','find','read_elements','read_pdf','wait_for']);
const argsOf=(raw:unknown):Record<string,unknown>=>typeof raw==='string'?JSON.parse(raw):raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
const label=(n:Node):string=>n.name||n.value||n.children.filter(c=>!c.property).map(label).join(' ');
const query=(n:Node)=>inputRoles.has(n.role)&&!privateField.test(label(n).toLowerCase())&&(n.role==='searchbox'||queryName.test(label(n).toLowerCase()));

function nodesIn(text:string,name:string,callArgs:Record<string,unknown>):Node[]|undefined {
  if(name==='wait_for') {
    const echo='### Result\nWaited for '+String(callArgs.text||callArgs.textGone||callArgs.time);
    if(!text.startsWith(echo))return;
    text=text.slice(echo.length);
  }
  if(name!=='find') {
    if([...text.matchAll(/^### Snapshot\r?$/gm)].length!==1)return;
    const fences=[...text.matchAll(/^### Snapshot\r?\n```yaml\r?\n([\s\S]*?)\r?\n```(?=\r?$)/gm)];
    return fences.length===1?parsePlaywrightSnapshot(fences[0]![1]!)?.nodes:undefined;
  }
  if(typeof callArgs.text!=='string')return [];
  const start=/^### Result\r?\nFound [1-9]\d* match(?:es)? for /.exec(text)?.[0];
  const header=start&&start+'"'+callArgs.text+'":\n\n';
  if(!header||!text.startsWith(header))return [];
  const result:Node[]=[];
  const body=text.slice(header.length).split(/^### (?:Page|Events)\r?$/m)[0]!;
  for(const part of body.split(/\r?\n\r?\n----\r?\n\r?\n/)) {
    const tree=parsePlaywrightSnapshot(part.replace(/^ *\.\.\.\r?$/gm,''));
    if(!tree)return [];
    result.push(...tree.nodes);
  }
  return result;
}

/** Decode literal official locator forms for the benchmark's intent check; never execute model code. */
function targetNode(raw:unknown,nodes:Node[]):Node|undefined {
  if(typeof raw!=='string')return;
  const text=raw.trim();
  if(/^(?:f\d+)?e\d+$/.test(text)) {
    const found=nodes.filter(n=>n.ref===text);
    if(new Set(found.map(n=>n.key)).size!==1)return;
    const urls=new Set(found.map(linkedURL).filter(Boolean));
    if(urls.size>1)return;
    return found.find(n=>linkedURL(n))??found[0];
  }
  const file=ts.createSourceFile('locator.ts',text,ts.ScriptTarget.Latest,true);
  const statement=file.statements[0];
  if(file.statements.length!==1||!statement||!ts.isExpressionStatement(statement)||!ts.isCallExpression(statement.expression))return;
  const call=statement.expression,method=ts.isIdentifier(call.expression)?call.expression.text:undefined;
  const first=call.arguments[0];
  if(!first||!ts.isStringLiteralLike(first)||call.arguments.length>2)return;
  let name=first.text,role:string|undefined,exact=false;
  if(method==='getByRole') {
    role=name;const options=call.arguments[1];
    if(!options||!ts.isObjectLiteralExpression(options))return;
    name='';
    for(const p of options.properties) {
      if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name))return;
      if(p.name.text==='name'&&ts.isStringLiteralLike(p.initializer))name=p.initializer.text;
      else if(p.name.text==='exact'&&[ts.SyntaxKind.TrueKeyword,ts.SyntaxKind.FalseKeyword].includes(p.initializer.kind))exact=p.initializer.kind===ts.SyntaxKind.TrueKeyword;
      else return;
    }
  }else if(!['getByText','getByLabel'].includes(method??'')||call.arguments.length!==1)return;
  if(!name)return;
  const found=nodes.filter(n=>!n.property&&(!role||n.role===role)&&(method!=='getByLabel'||inputRoles.has(n.role))
    &&(exact?label(n)===name:label(n).toLowerCase().includes(name.toLowerCase())));
  const refs=new Set(found.map(n=>n.ref));
  return found.length&&refs.size===1?found[0]:undefined;
}
function linkedURL(node:Node):string|undefined {
  for(let n:Node|undefined=node;n;n=n.parent)if(n.role==='link')return n.children.find(c=>c.key==='/url')?.value;
  return;
}

/** Test operator only: source facts come from official events. The product owns document pins and approval. */
export function decideBenchmarkApproval(task:BenchmarkTaskScope,pending:BenchmarkCall,events:readonly BenchmarkEvent[],currentPage?:string):BenchmarkApprovalDecision {
  const no=(reason:string,review=false):BenchmarkApprovalDecision=>({approved:false,...review?{review:true as const}:{},reason});
  try {
    const args=argsOf(pending.arguments),name=pending.name.slice(prefix.length);
    if(!pending.name.startsWith(prefix))return no('非本次浏览器工具');
    const pageURL=(raw:unknown)=>{try{return new URL(String(raw));}catch{return undefined;}};
    const allowedPage=(raw:unknown)=>{const u=pageURL(raw);if(!u)return false;const fixture=!!task.practice&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.origin===task.fixtureOrigin;return (task.fixtureOrigin!==undefined?fixture:u.protocol==='https:'&&!u.port)&&!u.username&&!u.password&&task.hosts.includes(u.hostname)
      &&(!committed.test(u.pathname.toLowerCase())||!!task.practice&&u.hostname==='www.saucedemo.com'&&/^\/checkout-step-(?:one|two)\.html$/.test(u.pathname));};
    if(name==='navigate')return {approved:allowedPage(args.url),reason:'原题允许域内的公开导航'};
    if(name==='tabs')return {approved:args.action==='new'?(args.url===undefined||allowedPage(args.url)):
      ['select','close'].includes(String(args.action))&&Number.isSafeInteger(args.index)&&Number(args.index)>=0,reason:'独立测试工作区标签操作'};
    let nodes:Node[]=[],url:string|undefined,sourceSeq=0,kind='none';
    let lastAction:{name:string;error:boolean;seq:number;input?:{node:Node;text:string}}|undefined,lastResultSeq=0;
    const calls=new Map<string,{name:string;args:Record<string,unknown>}>();
    for(const event of events) {
      if(event.seq>=pending.seq)continue;
      if(event.type==='tool/call'&&typeof event.data.callId==='string'&&typeof event.data.name==='string'&&event.data.name.startsWith(prefix)) {
        calls.set(event.data.callId,{name:event.data.name.slice(prefix.length),args:argsOf(event.data.arguments)});continue;
      }
      if(event.type!=='tool/result')continue;
      const message=event.data.message as {toolCallId?:string;isError?:boolean;content?:{type:string;text?:string}[]};
      const call=calls.get(String(message?.toolCallId??event.data.callId));if(!call)continue;
      const listsTabs=call.name==='tabs'&&call.args.action==='list';
      if(!listsTabs)lastResultSeq=event.seq;
      if(!readNames.has(call.name)&&!listsTabs) {
        let input:{node:Node;text:string}|undefined;
        const field=call.name==='fill_form'&&Array.isArray(call.args.fields)?argsOf(call.args.fields.at(-1)):undefined;
        const target=targetNode(field?.target??call.args.target,nodes),text=field?.value??call.args.text;
        if(['type','fill_form'].includes(call.name)&&target&&query(target)&&typeof text==='string'&&call.args.submit!==true&&(!field||field.type==='textbox'))input={node:target,text};
        lastAction={name:call.name,error:!!message.isError,seq:event.seq,input};
      }
      if(message.isError)continue; // An error is not a new page observation or proof of dispatch.
      const text=message.content?.filter(c=>c.type==='text').map(c=>c.text??'').join('\n')??'';
      if(['navigate','navigate_back'].includes(call.name)||call.name==='tabs'&&!listsTabs){nodes=[];url=undefined;kind='none';}
      const seenURL=['find','wait_for'].includes(call.name)?undefined:text.match(/^- Page URL: ([^\r\n]+)$/m)?.[1];
      if(seenURL&&url&&seenURL!==url)nodes=[];
      if(seenURL)url=seenURL;
      const captured=nodesIn(text,call.name,call.args);
      if(captured){nodes=captured;sourceSeq=event.seq;kind=call.name==='find'?'find':'snapshot';}
      else if(call.name==='snapshot'){nodes=[];sourceSeq=event.seq;kind='none';}
    }
    const actualURL=pageURL(currentPage),seenURL=pageURL(url);
    if(task.stopAtPath&&[actualURL,seenURL].some(u=>u?.pathname===task.stopAtPath))return no('已到原题要求的最后确认页');
    if(task.fixtureOrigin!==undefined&&(!allowedPage(currentPage)||url!==undefined&&!allowedPage(url)))return no('超出本轮仿真的精确页面来源');
    const unloaded=(u:URL|undefined)=>u?.protocol==='about:'&&u.pathname==='blank';
    // Known boundaries reject first. An unloaded or missing observation is not
    // an explicit user rejection; the operator checks Native's document facts.
    if(actualURL&&!unloaded(actualURL)&&!allowedPage(currentPage)||seenURL&&!unloaded(seenURL)&&!allowedPage(url))return no('页面不在原题允许的公开范围');
    if(!actualURL||!seenURL||unloaded(actualURL)||unloaded(seenURL))return no('页面观察尚未就绪，需人工核对工作区和原题意图',true);
    if(actualURL.origin!==seenURL.origin)return no('当前审批页与观察不在同一来源，需人工核对',true);
    const yes=(reason:string,node?:Node):BenchmarkApprovalDecision=>({approved:true,reason,sourceSeq,sourceKind:kind,ref:node?.ref,role:node?.role});
    if(name==='navigate_back')return yes('原题工作区返回');
    if(task.practice&&task.fixtureOrigin&&['mouse_click_xy','mouse_drag_xy'].includes(name))
      return yes('官方交互仿真的精确来源内坐标操作；截图引用与视口仍由产品核对');
    if(name==='press_key') {
      if(task.practice&&typeof args.key==='string'&&args.key.length>0&&args.key.length<=120)return yes('受控练习页面的按键，具体键名与执行仍由官方工具验证');
      if(/^(?:Arrow(?:Down|Up|Left|Right)|Page(?:Down|Up)|End|Home|Escape|Tab)$/.test(String(args.key)))return yes('页面导航按键');
      if(args.key!=='Enter')return no('未授权按键');
      if(task.practice)return yes('练习站提交，末步例外已检查');
      const input=lastAction?.input;
      if(!input||lastAction!.error)return no('缺少成功的公开查询输入',true);
      if(lastResultSeq===lastAction!.seq)return yes('允许紧接成功公开输入的提交意图；未声称核实实时焦点',input.node);
      const active=nodes.filter(n=>n.active);
      return sourceSeq>lastAction!.seq&&active.length===1&&active[0]!.ref===input.node.ref&&active[0]!.value===input.text
        ?yes('后续观察确认同一查询输入',active[0]):no('后续观察没有确认原查询焦点',true);
    }
    if(task.practice&&['click','type','hover','select_option','fill_form'].includes(name))return yes('沿用原题练习站范围，末步例外已检查');
    if(name==='fill_form') {
      if(!Array.isArray(args.fields)||!args.fields.length||args.fields.length>12)return no('无有效填表字段');
      for(const raw of args.fields) {
        const f=argsOf(raw),node=targetNode(f.target,nodes);
        if(node&&(privateField.test(label(node).toLowerCase())||committed.test(label(node).toLowerCase())))return no('字段不属于公开查询');
        if(!node||typeof f.name!=='string'||typeof f.value!=='string'||f.value.length>320)return no('字段缺少已观察的公开控件',true);
        const valid=f.type==='textbox'?query(node):f.type==='combobox'?node.role==='combobox'&&node.children.some(c=>c.role==='option'):
          ['checkbox','radio'].includes(String(f.type))?node.role===f.type&&['true','false'].includes(f.value):f.type==='slider'&&node.role==='slider';
        if(!valid)return no('字段类型与公开查询控件不符',true);
      }
      return yes('已观察的公开查询/筛选字段整批填写，执行仍由官方工具负责');
    }
    const node=targetNode(args.target??args.ref,nodes);
    if(!node)return no('评测未核实该目标；不从诊断HTML或隐藏快照补造属性',true);
    const text=label(node).toLowerCase();if(committed.test(text))return no('不属于本题公开浏览范围');
    if(name==='hover')return yes('已观察目标的悬停',node);
    if(name==='type')return query(node)&&typeof args.text==='string'&&args.text.length<=320?yes('公开查询输入',node):no('不是已识别的公开查询输入',!privateField.test(text));
    if(name==='select_option')return ['combobox','listbox'].includes(node.role)?yes('已观察选项控件',node):no('不是选项控件');
    if(name==='click') {
      const href=linkedURL(node);if(href)return {approved:allowedPage(new URL(href,url).href),reason:'原观察中的父链接与完整网址',sourceSeq,sourceKind:kind,ref:node.ref,role:node.role};
      if(query(node)||['checkbox','radio','switch','slider','option','tab','menuitem','combobox'].includes(node.role)&&!!text
        ||node.role==='button'&&(publicView.test(text)||node.attributes.expanded!==undefined))return yes('已观察的公开查询、筛选或查看控件',node);
    }
    return no('评测尚不能核实此步骤的公开浏览意图',true);
  }catch{return no('评测无法解码本次参数或正式回执',true);}
}
