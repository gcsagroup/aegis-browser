import {lookup} from 'node:dns/promises';
import {waitForAbort} from '../abort.ts';
import type {SearchExcerpt} from '../search/excerpt-recovery.ts';

// Only corroborate this specific Local resolution failure. No new resolver,
// proxy, browser session or connection to the rejected address.
export function matchesLocalAddressFailure(url: string, failure: string) {
  const host = new URL(url).hostname;
  const reason = host + ' does not resolve to an address Firecrawl Local may reach';
  return failure === reason || failure === "Tool 'firecrawl_scrape' execution failed: " + reason;
}

export async function publicCopyForVirtualDns(
  url: string, read: NonNullable<SearchExcerpt['readPublicCopy']>, signal: AbortSignal,
  resolve = (host: string) => lookup(host, {all:true}),
) {
  if (signal.aborted) return;
  const host = new URL(url).hostname;
  try {
    const check = AbortSignal.any([signal, AbortSignal.timeout(350)]);
    const addresses = await waitForAbort(resolve(host),check);
    if (!addresses.length || !addresses.every(ip=>ip.family === 4 && /^198\.(18|19)\./.test(ip.address))) return;
    signal.throwIfAborted();
    const budget = AbortSignal.any([signal,AbortSignal.timeout(3000)]);
    const text = await read(budget);
    if (budget.aborted || !text) return;
    return {
      supplemental_search_data: {source:'Exa',kind:'external_search_material',url,text,freshness:'unknown',possibly_truncated:true},
      local_read_receipt: {firecrawl_scrape:'failed',reason:'no_permitted_address',target_body_verified:false,browser_open_confirmed:false},
    };
  } catch {
    // Optional search material cannot displace the original failure or excerpt.
    return;
  }
}
