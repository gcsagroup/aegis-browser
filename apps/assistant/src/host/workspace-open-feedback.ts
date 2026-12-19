import {describeLocation} from './workspace-link.ts';
import {readWorkspaceOpenResult} from '../browser/workspace-open-result.ts';

/** Pure model projection of a successful tool value. Post-policy failures and
 * cancellation remain SDK-owned; no finalizer restores an earlier receipt. */
export function workspaceOpenFeedback(value:string,requestedUrl?:string):string {
  const receipt=readWorkspaceOpenResult([{type:'text',text:value}]);
  if(!receipt)return '未取得可验证的开页回执，不能确认目标已打开。不要重复开页；按本轮实际可用工具核对当前状态。';
  let outcome:string;
  if(receipt.dispatch==='not-dispatched')outcome='本次打开未派发，不能报告已打开。';
  else switch(receipt.navigation.status){
    case 'error':
      outcome=receipt.navigation.browserErrorPage
        ? '网页加载失败，浏览器显示错误页'+(receipt.navigation.httpStatus ? '（HTTP '+receipt.navigation.httpStatus+'）' : '')+'。'
          +(receipt.navigation.errorPageUrl ? '错误页地址栏显示 '+JSON.stringify(receipt.navigation.errorPageUrl)+'。' : '')
          +(receipt.navigation.netError ? '浏览器错误代码 '+receipt.navigation.netError+'。' : '')
          +'当前可见的是浏览器错误提示。未取得网站正文，响应体是否为空未知。'
        : '网页加载失败，不能当作目标网页已打开。可核对现有目标、更正网址或按用户任务换来源。';
      break;
    case 'unknown':
      // Model-only verification summary, derived from this receipt. A tab's
      // placement is not a page outcome; keep the canonical facts below intact.
      outcome='Navigation is UNCONFIRMED. Only a tab handle exists; target-page opening is NOT verified. Do not report that the page opened or loaded.\n'+JSON.stringify({navigation_status:'unknown',target_page_opened:'NOT_VERIFIED',
        ...receipt.targetId&&receipt.targetStamp?{verification:{tool:'browser_workspace',
          arguments:{operation:'read',target_id:receipt.targetId,target_stamp:receipt.targetStamp}}}:{},
        rule:'A created tab is not proof of an opened page. If browser_workspace is offered, verify the existing target or report that opening is unconfirmed; do not open again. Later evidence does not rewrite this original navigation result.'});
      break;
    case 'committed':outcome='导航已提交，浏览器按网址直接打开了页面，本次 open 未点击网页控件。正文尚未读取，全部资源是否加载完成未知。';break;
    case 'download':outcome='已交浏览器处理下载；不代表文件下载完成，也不代表网页正文已加载。按实际下载状态核对。';break;
    case 'not-requested':outcome='回执未确认导航请求，不能据此报告目标网页已打开。';break;
  }
  const presentation=receipt.navigation.status==='unknown'?'':{background:'目标在后台；无需为了确认而切到前台。',shown:'目标已显示到前台。',
    'not-shown':'目标未显示到前台。',unknown:'目标是否已展示尚未确认。'}[receipt.presentation.status];
  const location=receipt.navigation.status==='committed'&&requestedUrl&&receipt.navigation.url
    ?'\n本次为直接打开网址。'+describeLocation(requestedUrl,receipt.navigation.url):'';
  // Quoting keeps encoded newlines and other URL text inside a data boundary.
  let readable=receipt.navigation.url;
  if(readable)try{readable=decodeURI(readable);}catch{/* Invalid encoding stays literal. */}
  const address=readable?`\n导航 URL 的解码文本（用于辨认文字；导航参数使用原始回执 URL）：${JSON.stringify(readable)}`:'';
  return `${outcome}\n${presentation}${location}${address}\n真实回执（页面身份和各项事实）：\n${JSON.stringify(receipt)}`;
}
