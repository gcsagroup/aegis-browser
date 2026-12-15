import type {UiMessageId} from './ui-messages.ts';
import {INTERJECTION_CANCELLED, INTERJECTION_STALE, INTERJECTION_UNCONFIRMED} from './interruption.ts';

// 兼容旧版桥接协议。右侧是固定的传输值，修改翻译时不能改变。
// 客户端仅按当前操作的白名单匹配，外部错误、词条标识和其他操作的提示都不能透传。
export const sendRefusals = {
  'interruption.cancelled': INTERJECTION_CANCELLED,
  'interruption.stale': INTERJECTION_STALE,
  'interruption.unconfirmed': INTERJECTION_UNCONFIRMED,
  'send.tabChanged': '标签页已切换，请在当前页面重新发送。',
  'send.tabUnavailable': '标签页连接暂时不可用，请重试。',
  'send.sourceChanged': '选中的跨窗口网页已变化，请重新选择后发送。',
  'send.answerRunning': '当前回答尚未结束，请等待或停止后再发送。',
  'send.modelUnavailable': '该模型当前不可用，请重新选择。',
  'send.reasoningUnsupported': '该模型暂不支持此思考设置，请重新选择。',
  'send.pendingBeforeSwitch': '当前还有待处理消息，请先处理或停止当前任务后再切换模型发送；草稿已保留。',
} as const satisfies Partial<Record<UiMessageId, string>>;

export const retryRefusals = {
  'retry.targetChanged': '重新回答请求的目标已变化，请重新操作。',
  'retry.cancelled': '上次重新回答已取消，请重新操作。',
  'retry.invalid': '重新回答请求无效。',
  'retry.invalidSource': '待处理的重新回答来源无效，请重试。',
  'retry.chooseModel': '请先选择可用模型。',
  'retry.otherPending': '还有其他待处理的问题，请稍后重试。',
  'retry.pendingChanged': '待处理的重新回答已变化，请重试。',
  'retry.waitForPending': '还有待处理的问题，请等待或停止后再重新回答。',
  'retry.notReady': '暂时无法重新回答，请确认上一轮已结束后重试。',
  'retry.chatClosed': '对话尚未打开，请重试。',
  'retry.serviceUnavailable': '重新回答服务尚未就绪。',
} as const satisfies Partial<Record<UiMessageId, string>>;

export function refusalId<Key extends UiMessageId>(messages: Record<Key, string>, value: unknown): Key | undefined {
  if (typeof value !== 'string') return;
  for (const [key, wireValue] of Object.entries(messages)) {
    if (wireValue === value) return key as Key;
  }
}
