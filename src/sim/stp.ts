// Yayılan Ağaç Protokolü (802.1D) — kararlı durum hesaplaması.
// BPDU çerçeveleri tek tek gönderilmez; kök seçimi, kök/atanmış/alternatif port rolleri
// standarttaki öncelik vektörü karşılaştırmasıyla hesaplanır. Port durum geçişleri
// (dinleme → öğrenme → iletim) motor tarafından zamanlayıcılarla uygulanır.
import type { Network } from './engine';

export interface StpPortInfo {
  role: 'root' | 'designated' | 'alternate';
  edge: boolean;
  cost: number;
  segment: number;
}
export interface StpBridgeInfo {
  deviceId: string;
  priority: number;
  mac: string;
  bridgeId: string;
  rootId: string;
  rootCost: number;
  rootPort?: string;
  isRoot: boolean;
}
export interface StpResult {
  bridges: Map<string, StpBridgeInfo>;
  /** anahtar: `${deviceId}|${attachment}` */
  ports: Map<string, StpPortInfo>;
}

function portCost(mbps: number) {
  if (mbps >= 10000) return 2;
  if (mbps >= 1000) return 4;
  if (mbps >= 100) return 19;
  if (mbps >= 10) return 100;
  return 250;
}

export function computeStp(net: Network): StpResult {
  const bridges = new Map<string, StpBridgeInfo>();
  const ports = new Map<string, StpPortInfo>();

  const isBridge = (id: string) => {
    const d = net.devices.get(id);
    return !!d && !!d.def.stp && d.node.config.stp?.enabled !== false;
  };
  const isTransparent = (id: string) => {
    const d = net.devices.get(id);
    if (!d) return false;
    if (d.def.l1) return true;
    // STP çalıştırmayan L2 cihazlar BPDU'ları da iletir
    if (['ap', 'extender', 'switch', 'bridge', 'mesh'].includes(d.def.kind) && !isBridge(id)) return true;
    return false;
  };

  // Birleşim-bul ile segmentler: düğüm = "dev|att"
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; }
    return r;
  };
  const add = (x: string) => { if (!parent.has(x)) parent.set(x, x); };
  const union = (a: string, b: string) => { add(a); add(b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const segSpeed = new Map<string, number>();

  const attOf = (dev: string, port: string, linkId: string) => {
    const d = net.devices.get(dev)!;
    return d.portDef(port)?.multi ? `${port}@${linkId}` : port;
  };

  for (const l of net.links.values()) {
    const st = net.linkStatus.get(l.id);
    if (!st?.up) continue;
    const a = `${l.a.device}|${attOf(l.a.device, l.a.port, l.id)}`;
    const b = `${l.b.device}|${attOf(l.b.device, l.b.port, l.id)}`;
    union(a, b);
    for (const k of [a, b]) segSpeed.set(k, Math.min(segSpeed.get(k) ?? Infinity, st.speedMbps));
  }
  // Şeffaf cihazların tüm portları aynı segment
  for (const d of net.devices.values()) {
    if (!isTransparent(d.node.id)) continue;
    const atts = net.attachments(d).map((a) => `${d.node.id}|${a}`);
    for (let i = 1; i < atts.length; i++) union(atts[0], atts[i]);
  }

  // Köprü portlarını segmentlere grupla
  const segPorts = new Map<string, { dev: string; att: string; cost: number }[]>();
  for (const d of net.devices.values()) {
    if (!isBridge(d.node.id)) continue;
    const mac = d.mac(d.def.ports[0].id);
    const priority = d.node.config.stp?.priority ?? 32768;
    bridges.set(d.node.id, {
      deviceId: d.node.id, priority, mac, bridgeId: `${priority}.${mac}`, rootId: '', rootCost: 0, isRoot: false,
    });
    for (const att of net.attachments(d)) {
      const key = `${d.node.id}|${att}`;
      if (!parent.has(key)) continue;
      const seg = find(key);
      const speed = segSpeed.get(key) ?? 1000;
      const custom = d.iface(att.split('@')[0])?.stpCost;
      const arr = segPorts.get(seg) ?? [];
      arr.push({ dev: d.node.id, att, cost: custom || portCost(speed) });
      segPorts.set(seg, arr);
    }
  }

  const cmpId = (a: StpBridgeInfo, b: StpBridgeInfo) => (a.priority - b.priority) || a.mac.localeCompare(b.mac);

  // Bağlantılı bileşenler (köprüler arası) — her bileşende ayrı kök
  const adj = new Map<string, { seg: string; to: string; att: string; cost: number }[]>();
  for (const [seg, list] of segPorts) {
    for (const p of list) for (const q of list) {
      if (p.dev === q.dev) continue;
      const arr = adj.get(p.dev) ?? [];
      arr.push({ seg, to: q.dev, att: p.att, cost: p.cost });
      adj.set(p.dev, arr);
    }
  }
  const visited = new Set<string>();
  const dist = new Map<string, number>();
  const rootOf = new Map<string, string>();
  for (const b of [...bridges.values()].sort(cmpId)) {
    if (visited.has(b.deviceId)) continue;
    // bileşeni topla
    const comp: string[] = [];
    const stack = [b.deviceId];
    visited.add(b.deviceId);
    while (stack.length) {
      const x = stack.pop()!;
      comp.push(x);
      for (const e of adj.get(x) ?? []) if (!visited.has(e.to)) { visited.add(e.to); stack.push(e.to); }
    }
    const root = comp.map((id) => bridges.get(id)!).sort(cmpId)[0];
    // Dijkstra: maliyet alıcı köprünün port maliyetiyle eklenir
    const d = new Map<string, number>([[root.deviceId, 0]]);
    const done = new Set<string>();
    for (;;) {
      let best: string | null = null;
      for (const [k, v] of d) if (!done.has(k) && (best === null || v < d.get(best)!)) best = k;
      if (best === null) break;
      done.add(best);
      // komşular: best → q; q'nun kendi portundan maliyet
      for (const [seg, list] of segPorts) {
        if (!list.some((p) => p.dev === best)) continue;
        for (const q of list) {
          if (q.dev === best) continue;
          const nd = d.get(best)! + q.cost;
          if (nd < (d.get(q.dev) ?? Infinity)) d.set(q.dev, nd);
        }
      }
    }
    for (const id of comp) { dist.set(id, d.get(id) ?? Infinity); rootOf.set(id, root.deviceId); }
  }

  // Segment başına atanmış port
  const designated = new Map<string, { dev: string; att: string }>();
  let segIdx = 0;
  const segIndex = new Map<string, number>();
  for (const [seg, list] of segPorts) {
    segIndex.set(seg, segIdx++);
    const best = [...list].sort((p, q) =>
      (dist.get(p.dev)! - dist.get(q.dev)!) || cmpId(bridges.get(p.dev)!, bridges.get(q.dev)!) || p.att.localeCompare(q.att),
    )[0];
    designated.set(seg, best);
  }

  // Kök portlar
  for (const b of bridges.values()) {
    b.rootId = bridges.get(rootOf.get(b.deviceId)!)?.bridgeId ?? b.bridgeId;
    b.rootCost = dist.get(b.deviceId) ?? 0;
    b.isRoot = rootOf.get(b.deviceId) === b.deviceId;
    if (b.isRoot) continue;
    let bestKey: [number, StpBridgeInfo, string, string] | null = null;
    for (const [seg, list] of segPorts) {
      const mine = list.filter((p) => p.dev === b.deviceId);
      const des = designated.get(seg)!;
      if (des.dev === b.deviceId) continue;
      for (const p of mine) {
        const viaCost = dist.get(des.dev)! + p.cost;
        const cand: [number, StpBridgeInfo, string, string] = [viaCost, bridges.get(des.dev)!, des.att, p.att];
        if (
          !bestKey ||
          cand[0] < bestKey[0] ||
          (cand[0] === bestKey[0] && (cmpId(cand[1], bestKey[1]) < 0 || (cmpId(cand[1], bestKey[1]) === 0 && (cand[2] + cand[3]).localeCompare(bestKey[2] + bestKey[3]) < 0)))
        ) bestKey = cand;
      }
    }
    b.rootPort = bestKey?.[3];
  }

  for (const [seg, list] of segPorts) {
    const des = designated.get(seg)!;
    const edge = list.length === 1;
    for (const p of list) {
      const b = bridges.get(p.dev)!;
      let role: StpPortInfo['role'];
      if (p.dev === des.dev && p.att === des.att) role = 'designated';
      else if (b.rootPort === p.att) role = 'root';
      else role = 'alternate';
      ports.set(`${p.dev}|${p.att}`, { role, edge, cost: p.cost, segment: segIndex.get(seg)! });
    }
  }
  return { bridges, ports };
}
