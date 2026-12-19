// Match provider status prefixes and machine tokens only. Never render the payload.
export function insufficientCredit(code: unknown, message: unknown): boolean {
  if (code === 'PAYMENT_REQUIRED' || code === 402 || code === '402') return true;
  if (code === 'RATE_LIMIT') return false;
  if (typeof message !== 'string') return false;
  const detail = message.slice(0, 2048);
  return /^(?:(?:HTTP|Error|status(?: code)?)[: ]+)?402(?=\s*(?:$|payment\b|[{:–-]|insufficient\b))/i.test(detail.trimStart()) ||
    /\b(?:insufficient[_ ]balance|credit_balance_exhausted|insufficient[_ ]credits)\b/i.test(detail);
}
