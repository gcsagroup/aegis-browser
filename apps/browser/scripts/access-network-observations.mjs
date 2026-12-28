import {isIP} from 'node:net';

const observers = new Map([
  ['http', 'origin'], ['https', 'origin'], ['dns', 'resolver'],
  ['ipv6', 'origin'], ['webrtc', 'stun'],
]);

// 统一网络端点记录的 IPv6 表示，包括双栈监听器收到的 IPv4 映射地址。
function address(value) {
  if (typeof value !== 'string' || !isIP(value) || value.includes('%')) {
    throw new Error('网络观测需要套接字对端的 IP 地址');
  }
  if (isIP(value) === 4) return value;
  const ipv6 = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/u.exec(ipv6);
  if (!mapped) return ipv6;
  const [high, low] = mapped.slice(1).map(part => parseInt(part, 16));
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

function classify(channel, client, received) {
  const unknown = reason => ({status: 'UNVERIFIED', reason});
  const sample = phase => {
    const probe = client.get(`${phase}/${channel}`);
    if (!probe) return {};
    const peers = received.filter(record => record.phase === phase &&
        record.channel === channel && record.endpoint === probe.endpoint &&
        record.nonce === probe.nonce).map(record => record.peer);
    return {probe, peers};
  };
  const load = sample('load');
  const off = sample('off');
  if (!load.probe || !off.probe || load.probe.endpoint !== off.probe.endpoint) {
    return unknown('缺少同一受控端点的开启和关闭保护探针');
  }
  if (!load.peers.length || !off.peers.length) return unknown('缺少能关联探针的独立对端记录');
  const allowed = load.probe.expectedPeers;
  const inFamily = ip => channel !== 'ipv6' || isIP(ip) === 6;
  if (allowed.some(inFamily) && load.peers.some(ip =>
    inFamily(ip) && !allowed.includes(ip) && off.peers.includes(ip))) {
    return {status: 'DIRECT_CONTROL_MATCH', reason: '保护开启时出现了直连对照的来源，且不在预期保护出口内'};
  }
  if (channel === 'ipv6' && [...off.peers, ...load.peers, ...allowed].some(ip => isIP(ip) !== 6)) {
    return unknown('IPv6 探针缺少纯 IPv6 路径对照');
  }
  if (off.peers.some(ip => allowed.includes(ip))) return unknown('直连对照与保护出口重叠');
  if (load.peers.every(ip => allowed.includes(ip))) {
    return {status: 'EXPECTED_PATH_OBSERVED', reason: '本次探针的所有独立观测均来自预期保护出口'};
  }
  return unknown('独立端点看到了未归属的来源');
}

export function reportNetworkObservations(receipts) {
  const client = new Map();
  const nonces = new Set();
  const received = [];
  for (const {step, receipt} of receipts) {
    if (!['load', 'off'].includes(step.name) || receipt?.correlationId !== step.correlationId ||
        !Array.isArray(receipt.records) || !['browser', 'origin', 'resolver', 'stun'].includes(receipt.source)) {
      throw new Error('网络观测来源、步骤或关联 ID 无效');
    }
    for (const row of receipt.records) {
      if (!observers.has(row?.channel) || typeof row.endpoint !== 'string' ||
          !/^[a-zA-Z0-9._-]{1,128}$/u.test(row.endpoint) ||
          typeof row.nonce !== 'string' || !/^[a-f0-9]{32}$/u.test(row.nonce)) {
        throw new Error('网络观测通道、端点标识或探针随机值无效');
      }
      if (receipt.source === 'browser') {
        const key = `${step.name}/${row.channel}`;
        if (client.has(key) || nonces.has(row.nonce)) throw new Error('同次测量重复使用了探针或随机值');
        nonces.add(row.nonce);
        const probe = {endpoint: row.endpoint, nonce: row.nonce};
        if (step.name === 'load') {
          if (!Array.isArray(row.expectedPeers) || !row.expectedPeers.length) {
            throw new Error('开启保护探针需要事先指定该通道的预期来源');
          }
          probe.expectedPeers = row.expectedPeers.map(address);
        }
        client.set(key, probe);
      } else {
        if (observers.get(row.channel) !== receipt.source) throw new Error('观测端与探针通道不匹配');
        received.push({...row, phase: step.name, peer: address(row.peer)});
      }
    }
  }
  return Object.fromEntries([...observers.keys()].map(channel => [channel, classify(channel, client, received)]));
}
