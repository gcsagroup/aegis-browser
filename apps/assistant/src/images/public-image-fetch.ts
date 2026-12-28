import {waitForAbort} from '../abort.ts';
import {lookup} from 'node:dns/promises';
import {BlockList, isIP} from 'node:net';
import {request as httpRequest, type IncomingMessage} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {proxyRouteFor} from '@deepseek-ai/dsh-http-proxy';
import type {SaveImageAttachment} from '@deepseek-ai/dsh-attachment/types';
import {IMAGE_INPUT_LIMITS, assistantImageMediaType} from './policy.ts';

export type ImageFetchCode = 'unsafe-address' | 'proxy-unavailable' | 'network' | 'http' | 'format' | 'too-large';
export class PublicImageError extends Error {
  readonly code: ImageFetchCode;
  readonly httpStatus?: number;
  constructor(code: ImageFetchCode, httpStatus?: number) {
    super('公开图片未能取得。'); this.code = code;
    if (code === 'http' && Number.isInteger(httpStatus) && httpStatus! >= 100 && httpStatus! <= 599) this.httpStatus = httpStatus;
  }
}
const denied4 = new BlockList(), global6 = new BlockList(), denied6 = new BlockList(), benchmark4 = new BlockList();
benchmark4.addSubnet('198.18.0.0', 15, 'ipv4');
for (const [network, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as const) denied4.addSubnet(network, prefix, 'ipv4');
global6.addSubnet('2000::', 3, 'ipv6');
for (const [network, prefix] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as const) denied6.addSubnet(network, prefix, 'ipv6');
export function publicImageAddress(address: string): boolean {
  return isIP(address) === 4 ? !denied4.check(address, 'ipv4')
    : isIP(address) === 6 && global6.check(address, 'ipv6') && !denied6.check(address, 'ipv6');
}
export function publicImageUrl(raw: string): URL {
  let url: URL; try {url = new URL(raw);} catch {throw new PublicImageError('unsafe-address');}
  if (raw.length > 4096 || raw !== raw.trim() || /[\x00-\x20\\]/.test(raw) || !['http:', 'https:'].includes(url.protocol)
    || url.username || url.password || url.hash || url.port && url.port !== '80' && url.port !== '443') throw new PublicImageError('unsafe-address');
  return url;
}
export interface ImageAddress {address: string; family: 4 | 6}
/** Trusted transport seam for deterministic HTTP tests; never exposed in a tool or IPC. */
export interface ImageNetwork {
  resolve(host: string): Promise<readonly ImageAddress[]>;
  proxied(url: URL): boolean;
  open(url: URL, address: ImageAddress, signal: AbortSignal): Promise<IncomingMessage>;
}
function open(url: URL, address: ImageAddress, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET', agent: false, signal, headers: {accept: 'image/png,image/jpeg,image/webp'},
      // Pin the checked address while retaining the original Host and TLS server name.
      lookup: (_host, options, callback) => {
        if (typeof options === 'object' && options.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
    }, resolve);
    request.once('error', reject); request.end();
  });
}
const network: ImageNetwork = {
  resolve: host => lookup(host, {all: true, verbatim: true}) as Promise<ImageAddress[]>,
  // Without the SDK's installed route, an ambient Node/system proxy cannot be safely pinned either.
  proxied: url => proxyRouteFor(url).proxied || ['HTTPS_PROXY','https_proxy','HTTP_PROXY','http_proxy','ALL_PROXY','all_proxy'].some(key => !!process.env[key]),
  open,
};

// Cloudflare's fixed JSON API is a provider contract, not a general DNS wire parser.
// Only an all-198.18/15 OS answer may use it. It never makes that reserved range public.
function dnsName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) throw new PublicImageError('unsafe-address');
  const name = value.toLowerCase().replace(/\.$/, '');
  if (!name || name.split('.').some(label => !label || label.length > 63 || !/^[a-z0-9_-]+$/.test(label))) throw new PublicImageError('unsafe-address');
  return name;
}
function dnsAnswers(value: unknown, host: string, type: 1 | 28): ImageAddress[] {
  const fail = (): never => {throw new PublicImageError('unsafe-address');};
  const object = (item: unknown): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item);
  if (!object(value) || value.Status !== 0 || value.TC !== false || value.CD === true
    || !Array.isArray(value.Question) || value.Question.length !== 1) return fail();
  const question = value.Question[0];
  if (!object(question) || dnsName(question.name) !== dnsName(host) || question.type !== type) return fail();
  const answer = value.Answer ?? [];
  if (!Array.isArray(answer) || answer.length > 64) return fail();
  const records = answer.map((item: unknown) => {
    if (!object(item) || item.type !== 1 && item.type !== 5 && item.type !== 28 || !Number.isSafeInteger(item.TTL) || Number(item.TTL) < 0 || typeof item.data !== 'string') return fail();
    const owner = dnsName(item.name);
    if (item.type === 5) return {owner, target: dnsName(item.data), address: undefined};
    if (item.type !== type || isIP(item.data) !== (type === 1 ? 4 : 6) || !publicImageAddress(item.data)) return fail();
    return {owner, target: undefined, address: item.data};
  });
  const visited = new Set<string>(); let owner = dnsName(host);
  for (let depth = 0; depth <= 8; depth++) {
    if (visited.has(owner)) return fail(); visited.add(owner);
    const current = records.filter(record => record.owner === owner);
    const aliases = current.filter(record => record.target !== undefined), addresses = current.filter(record => record.address !== undefined);
    if (aliases.length) {
      if (aliases.length !== 1 || addresses.length || depth === 8) return fail();
      owner = aliases[0]!.target!; continue;
    }
    if (records.some(record => !visited.has(record.owner))) return fail();
    return addresses.map(record => ({address: record.address!, family: type === 1 ? 4 : 6}));
  }
  return fail();
}
async function publicDns(host: string, signal: AbortSignal): Promise<ImageAddress[]> {
  const pair = new AbortController(), active = AbortSignal.any([signal, pair.signal]);
  const queries = ([1,28] as const).map(async type => {
    active.throwIfAborted();
    const endpoint = new URL('https://cloudflare-dns.com/dns-query');
    endpoint.searchParams.set('name', dnsName(host)); endpoint.searchParams.set('type', String(type));
    // Use the application's normal fetch route and TLS authentication, not a new proxy bypass.
    const pending = fetch(endpoint, {headers: {accept: 'application/dns-json'}, credentials: 'omit', redirect: 'error', signal: active});
    void pending.then(response => {if (active.aborted) void response.body?.cancel().catch(() => {});}, () => {});
    const response = await waitForAbort(pending, active);
    if (active.aborted) {void response.body?.cancel().catch(() => {}); active.throwIfAborted();}
    const declared = response.headers.get('content-length');
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/dns-json'
      || declared && (!/^\d+$/.test(declared) || Number(declared) > 65536)) {
      void response.body?.cancel().catch(() => {}); throw new PublicImageError('unsafe-address');
    }
    const reader = response.body?.getReader(); if (!reader) throw new PublicImageError('unsafe-address');
    const chunks: Uint8Array[] = []; let bytes = 0;
    try {
      for (;;) {
        const next = await waitForAbort(reader.read(), active); active.throwIfAborted();
        if (next.done) break; bytes += next.value.byteLength;
        if (bytes > 65536) throw new PublicImageError('unsafe-address'); chunks.push(next.value);
      }
      return dnsAnswers(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks))), host, type);
    } catch (error) {
      active.throwIfAborted(); throw error instanceof PublicImageError ? error : new PublicImageError('unsafe-address');
    } finally {await reader.cancel().catch(() => {});}
  });
  return (async () => {
    const answers = await Promise.all(queries); active.throwIfAborted();
    const addresses = answers.flat(); if (!addresses.length) throw new PublicImageError('unsafe-address');
    return addresses;
  })().finally(async () => {
    // One invalid DNS reply must retire its sibling before trying another image candidate.
    pair.abort(); await Promise.allSettled(queries);
  });
}

/** Binary retrieval is limited to an accepted search candidate, with no credentials or browser state. */
export async function fetchPublicImage(raw: string, signal: AbortSignal, transport: ImageNetwork = network): Promise<SaveImageAttachment> {
  let url = publicImageUrl(raw);
  try {
    for (let hop = 0; hop <= 3; hop++) {
      signal.throwIfAborted();
      // A proxy can resolve at the far end; its dispatcher does not expose a DNS pin.
      // Refuse instead of silently bypassing the application's proxy or claiming a public-address proof.
      if (transport.proxied(url)) throw new PublicImageError('proxy-unavailable');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      let addresses = isIP(host) ? [{address: host, family: isIP(host) as 4 | 6}] : await waitForAbort(transport.resolve(host), signal);
      signal.throwIfAborted();
      if (!isIP(host) && addresses.length && addresses.every(value => value.family === 4 && benchmark4.check(value.address, 'ipv4'))) addresses = await publicDns(host, signal);
      signal.throwIfAborted();
      if (!addresses.length || addresses.some(value => !publicImageAddress(value.address))) throw new PublicImageError('unsafe-address');
      const opening = transport.open(url, addresses[0]!, signal);
      void opening.then(response => {if (signal.aborted) response.destroy();}, () => {});
      const response = await waitForAbort(opening, signal);
      try {
        signal.throwIfAborted();
        if ([301,302,303,307,308].includes(response.statusCode ?? 0)) {
          const location = response.headers.location;
          if (!location || hop === 3) throw new PublicImageError('http', response.statusCode);
          url = publicImageUrl(new URL(location, url).href); continue;
        }
        if (response.statusCode !== 200) throw new PublicImageError('http', response.statusCode);
        const type = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
        if (!assistantImageMediaType(type)) throw new PublicImageError('format');
        const declared = response.headers['content-length'];
        if (declared && (!/^\d+$/.test(declared) || Number(declared) > IMAGE_INPUT_LIMITS.maxImageBytes)) throw new PublicImageError('too-large');
        const chunks: Uint8Array[] = []; let bytes = 0;
        for await (const chunk of response) {
          signal.throwIfAborted();
          const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk as Uint8Array;
          bytes += data.byteLength;
          if (bytes > IMAGE_INPUT_LIMITS.maxImageBytes) throw new PublicImageError('too-large');
          chunks.push(data);
        }
        signal.throwIfAborted();
        if (!bytes) throw new PublicImageError('format');
        return {mediaType: type, data: Buffer.concat(chunks), name: '网页图片'};
      } finally {response.destroy();}
    }
    throw new PublicImageError('http');
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof PublicImageError ? error : new PublicImageError('network');
  }
}
