// 3. katman cihazı: uç cihazlar (host) ve yönlendiriciler ortak IP yığını.
// ARP, IPv4, ICMP, DHCP istemci/sunucu, DNS istemci/sunucu/vekil, basit TCP,
// statik yönlendirme, NAT/PAT, güvenlik duvarı, IPsec benzeri VPN tüneli.
import { BROADCAST_MAC, type AppMsg, type DhcpMsg, type DnsMsg, type Frame, type IcmpMsg, type IfaceConfig, type IpPacket, type TcpSeg, type UdpSeg } from '../types';
import { broadcastOf, inCidr, intToIp, ipToInt, isValidIp, isValidMask, maskToPrefix, networkOf, parseCidr, sameSubnet } from '../ip';
import { cloneFrame } from '../packets';
import { SimDevice } from './base';
import { L2Engine } from './l2';

export interface L3If {
  id: string;
  name: string;
  port?: string;
  bridge?: string;
  vlan?: number;
  mac: string;
  cfg: IfaceConfig;
  ppp: boolean;
}

export interface ArpEntry { ip: string; mac: string; ifId: string; time: number; type: 'dynamic' | 'static' }
export interface RouteEntry {
  network: string;
  mask: string;
  nextHop?: string;
  ifId: string;
  type: 'C' | 'L' | 'S' | 'S*' | 'D*';
  ad: number;
}
export interface NatEntry { proto: string; inIp: string; inPort: number; outIp: string; outPort: number; remote: string; time: number }
export interface DhcpLease { mac: string; ip: string; ifId: string; expires: number; hostname?: string }

export type PingEvent =
  | { type: 'start'; target: string; ip: string; bytes: number }
  | { type: 'reply'; seq: number; from: string; bytes: number; ttl: number; rtt: number }
  | { type: 'timeout'; seq: number }
  | { type: 'unreachable'; seq: number; from: string; text: string }
  | { type: 'ttl-exceeded'; seq: number; from: string }
  | { type: 'error'; text: string }
  | { type: 'done'; sent: number; received: number; min: number; max: number; avg: number };

export type TraceEventCb =
  | { type: 'start'; target: string; ip: string }
  | { type: 'hop'; ttl: number; from: string | null; rtt?: number; reached: boolean }
  | { type: 'error'; text: string }
  | { type: 'done'; reached: boolean };

export type TcpEvent =
  | { type: 'connecting'; ip: string; port: number }
  | { type: 'connected' }
  | { type: 'data'; app: AppMsg }
  | { type: 'refused' }
  | { type: 'timeout' }
  | { type: 'error'; text: string }
  | { type: 'closed' };

const ICMP_ECHO_DATA = 32;
export const SVC_PORTS: Record<string, number> = { http: 80, https: 443, ssh: 22, ftp: 21, dns: 53 };

interface Pending { ifId: string; ip: string; packets: IpPacket[]; tries: number; gen: number; onFail: ((p: IpPacket) => void)[] }
interface DhcpClientState { xid: number; phase: 'discover' | 'request' | 'bound' | 'failed' | 'idle'; offer?: DhcpMsg; gen: number }
interface Dyn { ip: string; mask: string; gw?: string; dns?: string; server?: string; lease?: number; apipa?: boolean }
interface TcpConn {
  key: string; localPort: number; remoteIp: string; remotePort: number;
  state: 'SYN_SENT' | 'SYN_RCVD' | 'ESTABLISHED' | 'FIN_WAIT' | 'LAST_ACK' | 'CLOSED';
  seq: number; ack: number; client: boolean; app?: AppMsg; cb?: (e: TcpEvent) => void; svc?: string; gen: number; srcIp: string;
}

export class L3Device extends SimDevice {
  arp = new Map<string, ArpEntry>(); // anahtar: ip
  pending = new Map<string, Pending>();
  dyn = new Map<string, Dyn>();
  dhcpc = new Map<string, DhcpClientState>();
  leases = new Map<string, DhcpLease>(); // anahtar: mac
  private offers = new Map<string, { ip: string; until: number }>();
  nat: NatEntry[] = [];
  dnsCache = new Map<string, { ip: string; time: number }>();
  tcp = new Map<string, TcpConn>();
  bridges = new Map<string, L2Engine>();
  conflict = new Set<string>();
  private ipId = 1;
  private natPort = 1024;
  private ephemeral = 49152;
  private ephBase = 49152;
  private icmpHandlers = new Map<number, (pkt: IpPacket, msg: IcmpMsg, frame: Frame) => void>();
  private udpHandlers = new Map<number, (pkt: IpPacket, seg: UdpSeg) => void>();
  private gen = 0;
  /** Yönlendirici mi (IP iletimi yapar) */
  forwarding: boolean;

  constructor(net: SimDevice['net'], node: SimDevice['node']) {
    super(net, node);
    this.forwarding = this.def.kind === 'router' || this.def.kind === 'brouter';
    this.ephBase = this.forwarding ? 61000 : 49152;
    this.ephemeral = this.ephBase;
    for (const g of this.def.bridgeGroups ?? []) {
      const gid = g.id;
      this.bridges.set(gid, new L2Engine({
        dev: this,
        ports: g.members,
        vlanAware: false,
        internal: {
          mac: () => this.mac(gid),
          deliver: (frame) => {
            const ifc = this.ifs().find((i) => i.id === gid);
            if (ifc && this.ifUp(ifc)) this.l3Input(ifc, frame);
          },
        },
        describeIngress: (port) => (this.portDef(port)?.media === 'radio' ? `${this.portName(port)}: 802.11 kablosuz çerçeve alındı → köprü (${g.name})` : null),
      }));
    }
    if (this.def.kind === 'brouter') {
      this.bridges.set('__brouter', new L2Engine({ dev: this, vlanAware: false }));
    }
  }

  // ───────────── Arayüzler ─────────────
  ifs(): L3If[] {
    const out: L3If[] = [];
    const bridged = new Set<string>();
    for (const g of this.def.bridgeGroups ?? []) {
      g.members.forEach((m) => bridged.add(m));
      out.push({ id: g.id, name: g.name, bridge: g.id, mac: this.mac(g.id), cfg: this.node.ifaces[g.id] ?? { enabled: true }, ppp: false });
    }
    for (const p of this.def.ports) {
      if (bridged.has(p.id)) continue;
      const cfg = this.node.ifaces[p.id] ?? { enabled: true };
      out.push({ id: p.id, name: p.name, port: p.id, mac: this.mac(p.id), cfg, ppp: p.media === 'serial' });
      for (const s of cfg.subifs ?? []) {
        out.push({
          id: `${p.id}.${s.vlan}`, name: `${p.name}.${s.vlan}`, port: p.id, vlan: s.vlan, mac: this.mac(p.id),
          cfg: { enabled: cfg.enabled, ip: s.ip, mask: s.mask, addressing: 'static', nat: cfg.nat }, ppp: false,
        });
      }
    }
    return out;
  }
  ifById(id: string) { return this.ifs().find((i) => i.id === id); }
  addr(ifc: L3If): { ip?: string; mask?: string } {
    if (ifc.cfg.addressing === 'dhcp') {
      const d = this.dyn.get(ifc.id);
      return d ? { ip: d.ip, mask: d.mask } : {};
    }
    if (isValidIp(ifc.cfg.ip) && isValidMask(ifc.cfg.mask)) return { ip: ifc.cfg.ip, mask: ifc.cfg.mask };
    return {};
  }
  ifUp(ifc: L3If): boolean {
    if (ifc.cfg.enabled === false) return false;
    if (ifc.bridge) {
      const g = this.def.bridgeGroups!.find((x) => x.id === ifc.bridge)!;
      return g.members.some((m) => this.iface(m)?.enabled !== false && this.net.portUp(this.node.id, m)) || true;
    }
    return !!ifc.port && this.iface(ifc.port)?.enabled !== false && this.net.portUp(this.node.id, ifc.port);
  }
  ownsIp(ip: string): boolean {
    return this.ifs().some((i) => this.addr(i).ip === ip);
  }
  myIps(): string[] {
    return this.ifs().map((i) => this.addr(i).ip).filter((x): x is string => !!x);
  }
  primaryIp(): string | undefined {
    for (const i of this.ifs()) { const a = this.addr(i); if (a.ip && this.ifUp(i)) return a.ip; }
    return this.myIps()[0];
  }
  gateway(): string | undefined {
    for (const i of this.ifs()) if (i.cfg.addressing === 'dhcp' && this.dyn.get(i.id)?.gw) return this.dyn.get(i.id)!.gw;
    return isValidIp(this.node.config.gateway) ? this.node.config.gateway : undefined;
  }
  dnsServer(): string | undefined {
    if (isValidIp(this.node.config.dns)) return this.node.config.dns;
    for (const i of this.ifs()) if (this.dyn.get(i.id)?.dns) return this.dyn.get(i.id)!.dns;
    return undefined;
  }

  // ───────────── Yaşam döngüsü ─────────────
  onConfig(prev: SimDevice['node']) {
    for (const ifc of this.ifs()) {
      const before = prev.ifaces[ifc.id];
      if (ifc.cfg.addressing === 'dhcp' && before?.addressing !== 'dhcp') {
        this.dyn.delete(ifc.id);
        if (this.ifUp(ifc)) this.net.schedule(10, () => this.startDhcp(ifc.id));
      }
      if (ifc.cfg.addressing !== 'dhcp' && before?.addressing === 'dhcp') {
        this.dyn.delete(ifc.id);
        this.dhcpc.delete(ifc.id);
      }
      const a = this.addr(ifc);
      if (ifc.cfg.addressing !== 'dhcp' && a.ip && (before?.ip !== ifc.cfg.ip || before?.mask !== ifc.cfg.mask)) {
        this.flushArpFor(ifc.id);
        this.conflict.delete(ifc.id);
        this.net.clearAlert(`ipconf-${this.node.id}`);
        if (this.ifUp(ifc)) this.net.schedule(20, () => this.gratuitousArp(ifc.id));
      }
    }
  }

  onLinkChange(port: string, up: boolean) {
    for (const b of this.bridges.values()) if (!up) b.flushAtt(port);
    for (const ifc of this.ifs()) {
      const related = ifc.port === port || (ifc.bridge && this.def.bridgeGroups!.find((g) => g.id === ifc.bridge)!.members.includes(port));
      if (!related) continue;
      if (!up && ifc.port) {
        this.flushArpFor(ifc.id);
        this.trace(`${ifc.name}: bağlantı kesildi (medya bağlantısı yok)`, 'warn', 1);
      }
      if (up) {
        this.trace(`${ifc.name}: bağlantı kuruldu (link up)`, 'info', 1);
        if (ifc.cfg.addressing === 'dhcp' && this.dhcpc.get(ifc.id)?.phase !== 'bound') this.net.schedule(30, () => this.startDhcp(ifc.id));
        else if (this.addr(ifc).ip) this.net.schedule(40, () => this.gratuitousArp(ifc.id));
      }
    }
  }

  flushArpFor(ifId: string) {
    for (const [k, e] of this.arp) if (e.ifId === ifId && e.type === 'dynamic') this.arp.delete(k);
  }
  flushL2(reason: string) {
    for (const b of this.bridges.values()) b.table.clear();
    void reason;
  }

  // ───────────── Alım yolu ─────────────
  receive(port: string, frame: Frame, linkId: string) {
    // Köprü grubu üyesi mi?
    for (const g of this.def.bridgeGroups ?? []) {
      if (g.members.includes(port)) {
        const att = this.portDef(port)?.multi ? `${port}@${linkId}` : port;
        this.bridges.get(g.id)!.input(att, frame);
        return;
      }
    }
    if (frame.l2.type === 'ppp') {
      const ifc = this.ifs().find((i) => i.port === port && !i.vlan);
      if (ifc && this.ifUp(ifc)) { this.trace(`${ifc.name}: PPP çerçevesi açıldı (decapsulation)`, 'info', 2); this.l3Input(ifc, frame); }
      return;
    }
    const tag = frame.l2.vlan;
    const ifc = this.ifs().find((i) => i.port === port && (tag === undefined ? !i.vlan : i.vlan === tag));
    if (!ifc) {
      this.countDrop(port);
      this.trace(`${this.portName(port)}: VLAN ${tag} için alt arayüz yok — çerçeve atıldı`, 'warn', 2);
      return;
    }
    const dst = frame.l2.dst;
    const mine = dst === ifc.mac;
    const bcast = dst === BROADCAST_MAC;
    if (this.def.kind === 'brouter') {
      const isForMe = mine || (bcast && frame.payload.kind === 'ARP' && this.ownsIp(frame.payload.targetIp));
      if (!mine) this.bridges.get('__brouter')!.input(port, cloneFrame(frame));
      if (isForMe || (bcast && frame.payload.kind === 'IPv4')) this.l3Input(ifc, frame);
      return;
    }
    if (!mine && !bcast) {
      this.countDrop(port);
      this.trace(`NIC filtresi: hedef MAC ${dst} bu cihaza ait değil — çerçeve atıldı`, 'info', 2);
      return;
    }
    if (tag !== undefined) this.trace(`${ifc.name}: 802.1Q etiketi (VLAN ${tag}) çözüldü`, 'info', 2);
    this.l3Input(ifc, frame);
  }

  private l3Input(ifc: L3If, frame: Frame) {
    const p = frame.payload;
    if (p.kind === 'ARP') this.handleArp(ifc, frame);
    else this.handleIp(ifc, p, frame);
  }

  // ───────────── ARP ─────────────
  private handleArp(ifc: L3If, frame: Frame) {
    const a = frame.payload as Extract<Frame['payload'], { kind: 'ARP' }>;
    const { ip: myIp } = this.addr(ifc);
    if (myIp && a.senderIp === myIp && a.senderMac !== ifc.mac) {
      this.conflict.add(ifc.id);
      this.net.alert(`ipconf-${this.node.id}`, 'error', `IP adresi çakışması: ${myIp} adresi hem ${this.name} hem de ${a.senderMac} MAC adresli cihaz tarafından kullanılıyor`, [this.node.id]);
      this.trace(`IP ÇAKIŞMASI: ${myIp} adresini ${a.senderMac} de kullanıyor!`, 'error', 3);
      if (a.op === 'request' && a.targetIp === myIp) this.sendArp(ifc, 'reply', a.senderMac, myIp, myIp, a.senderMac);
      return;
    }
    const known = this.arp.get(a.senderIp);
    if (a.senderIp !== '0.0.0.0' && (known || a.targetIp === myIp) && (!known || known.type === 'dynamic')) {
      if (!known || known.mac !== a.senderMac) this.trace(`ARP tablosuna eklendi: ${a.senderIp} → ${a.senderMac}`, 'info', 2);
      this.arp.set(a.senderIp, { ip: a.senderIp, mac: a.senderMac, ifId: ifc.id, time: this.net.time, type: 'dynamic' });
    }
    if (a.op === 'request') {
      if (myIp && a.targetIp === myIp && a.senderIp !== a.targetIp) {
        this.trace(`ARP isteği bana (${myIp}) — ARP yanıtı gönderiliyor: ${myIp} → ${ifc.mac}`, 'info', 2);
        this.sendArp(ifc, 'reply', a.senderMac, myIp, a.senderIp, a.senderMac);
      } else {
        this.trace(`ARP isteği ${a.targetIp} için — bana ait değil, yok sayıldı`, 'info', 2);
      }
    } else if (a.targetMac === ifc.mac) {
      this.trace(`ARP yanıtı alındı: ${a.senderIp} adresi ${a.senderMac} MAC'inde`, 'info', 2);
      const pk = `${ifc.id}|${a.senderIp}`;
      const pend = this.pending.get(pk);
      if (pend) {
        this.pending.delete(pk);
        for (const pkt of pend.packets) this.sendFrame(ifc, a.senderMac, pkt);
      }
    }
  }

  private sendArp(ifc: L3If, op: 'request' | 'reply', dstMac: string, senderIp: string, targetIp: string, targetMac: string) {
    const f: Frame = {
      flow: this.net.currentFlow,
      l2: { type: 'ethernet', src: ifc.mac, dst: dstMac },
      payload: { kind: 'ARP', op, senderMac: ifc.mac, senderIp, targetIp, targetMac },
      l2hops: 0,
    };
    this.emitFrame(ifc, f);
  }

  gratuitousArp(ifId: string) {
    const ifc = this.ifById(ifId);
    if (!ifc || ifc.ppp || !this.ifUp(ifc)) return;
    const ip = this.addr(ifc).ip;
    if (!ip) return;
    if (this.net.currentFlow === 0) this.net.newFlow();
    this.trace(`Gereksiz ARP (gratuitous ARP) yayınlandı: ${ip} — adres çakışması denetimi`, 'info', 2);
    this.sendArp(ifc, 'request', BROADCAST_MAC, ip, ip, '00:00:00:00:00:00');
  }

  private resolveAndSend(ifc: L3If, nextHop: string, pkt: IpPacket, onFail?: (p: IpPacket) => void) {
    const e = this.arp.get(nextHop);
    if (e && e.ifId === ifc.id) {
      this.sendFrame(ifc, e.mac, pkt);
      return;
    }
    const pk = `${ifc.id}|${nextHop}`;
    const pend = this.pending.get(pk);
    if (pend) {
      pend.packets.push(pkt);
      if (onFail) pend.onFail.push(onFail);
      return;
    }
    const gen = ++this.gen;
    const np: Pending = { ifId: ifc.id, ip: nextHop, packets: [pkt], tries: 0, gen, onFail: onFail ? [onFail] : [] };
    this.pending.set(pk, np);
    this.trace(`${nextHop} için MAC adresi bilinmiyor — ARP isteği yayınlanıyor (paket kuyrukta bekliyor)`, 'info', 2);
    this.arpTry(ifc, nextHop, pk, gen);
  }

  private arpTry(ifc: L3If, ip: string, pk: string, gen: number) {
    const pend = this.pending.get(pk);
    if (!pend || pend.gen !== gen) return;
    if (pend.tries >= 2) {
      this.pending.delete(pk);
      this.trace(`ARP çözümlemesi başarısız: ${ip} yanıt vermedi — ${pend.packets.length} paket atıldı`, 'warn', 2);
      for (const p of pend.packets) for (const f of pend.onFail) f(p);
      return;
    }
    pend.tries++;
    const src = this.addr(ifc).ip ?? '0.0.0.0';
    this.sendArp(ifc, 'request', BROADCAST_MAC, src, ip, '00:00:00:00:00:00');
    this.net.schedule(this.net.hopMs * 14, () => this.arpTry(ifc, ip, pk, gen));
  }

  private sendFrame(ifc: L3If, dstMac: string, pkt: IpPacket) {
    const f: Frame = { flow: this.net.currentFlow, l2: { type: 'ethernet', src: ifc.mac, dst: dstMac }, payload: pkt, l2hops: 0 };
    this.emitFrame(ifc, f);
  }

  private emitFrame(ifc: L3If, f: Frame) {
    if (ifc.ppp) {
      f.l2 = { type: 'ppp' };
      this.trace(`${ifc.name}: IP paketi PPP çerçevesine kapsüllendi (seri hat)`, 'info', 2);
    }
    if (ifc.vlan !== undefined && f.l2.type === 'ethernet') f.l2.vlan = ifc.vlan;
    if (ifc.bridge) this.bridges.get(ifc.bridge)!.output(f);
    else if (ifc.port) this.send(ifc.port, f);
  }

  // ───────────── IP ─────────────
  private isLocalDst(ifc: L3If, dst: string): boolean {
    if (dst === '255.255.255.255') return true;
    if (this.ownsIp(dst)) return true;
    const a = this.addr(ifc);
    return !!(a.ip && a.mask && dst === broadcastOf(a.ip, a.mask));
  }

  private handleIp(ifc: L3If, pkt: IpPacket, frame: Frame) {
    // NAT dönüş trafiği (dış arayüze gelen)
    if (this.forwarding && this.node.config.natEnabled && ifc.cfg.nat === 'outside' && pkt.dst === this.addr(ifc).ip) {
      if (this.natIn(pkt)) { this.forward(ifc, pkt, true); return; }
    }
    if (this.isLocalDst(ifc, pkt.dst)) {
      this.deliverLocal(ifc, pkt, frame);
      return;
    }
    if (this.forwarding) { this.forward(ifc, pkt); return; }
    this.trace(`IP paketi ${pkt.dst} adresine — bu cihaza ait değil ve uç cihaz paket iletmez, atıldı`, 'warn', 3);
  }

  routes(): RouteEntry[] {
    const out: RouteEntry[] = [];
    for (const ifc of this.ifs()) {
      const a = this.addr(ifc);
      if (!a.ip || !a.mask || !this.ifUp(ifc)) continue;
      out.push({ network: networkOf(a.ip, a.mask), mask: a.mask, ifId: ifc.id, type: 'C', ad: 0 });
      if (this.forwarding) out.push({ network: a.ip, mask: '255.255.255.255', ifId: ifc.id, type: 'L', ad: 0 });
    }
    const connected = out.filter((r) => r.type === 'C');
    const viaConnected = (nh: string) => connected.find((r) => sameSubnet(nh, r.network, r.mask));
    for (const r of this.node.config.routes ?? []) {
      if (!isValidIp(r.network) || !isValidMask(r.mask) || !isValidIp(r.nextHop)) continue;
      const c = viaConnected(r.nextHop);
      if (!c) continue;
      out.push({ network: networkOf(r.network, r.mask), mask: r.mask, nextHop: r.nextHop, ifId: c.ifId, type: r.mask === '0.0.0.0' ? 'S*' : 'S', ad: 1 });
    }
    const gw = this.gateway();
    if (gw && !out.some((r) => r.mask === '0.0.0.0')) {
      const c = viaConnected(gw);
      if (c) out.push({ network: '0.0.0.0', mask: '0.0.0.0', nextHop: gw, ifId: c.ifId, type: this.forwarding ? 'D*' : 'S*', ad: this.forwarding ? 254 : 1 });
    }
    return out;
  }

  lookupRoute(dst: string): RouteEntry | null {
    let best: RouteEntry | null = null;
    for (const r of this.routes()) {
      if (!sameSubnet(dst, r.network, r.mask)) continue;
      if (!best || maskToPrefix(r.mask) > maskToPrefix(best.mask) || (maskToPrefix(r.mask) === maskToPrefix(best.mask) && r.ad < best.ad)) best = r;
    }
    return best;
  }

  private firewallCheck(pkt: IpPacket): { ok: boolean; rule?: string } {
    const rules = this.node.config.firewall ?? [];
    const pl = pkt.payload;
    const proto = pl.kind === 'ICMP' ? 'icmp' : pl.kind === 'TCP' ? 'tcp' : pl.kind === 'UDP' ? 'udp' : 'other';
    const dport = pl.kind === 'TCP' || pl.kind === 'UDP' ? pl.dstPort : undefined;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (r.proto !== 'any' && r.proto !== proto) continue;
      if (r.src !== 'any' && !inCidr(pkt.src, r.src)) continue;
      if (r.dst !== 'any' && !inCidr(pkt.dst, r.dst)) continue;
      if (r.dport && r.dport !== dport) continue;
      return { ok: r.action === 'permit', rule: `#${i + 1} (${r.action} ${r.proto} ${r.src} → ${r.dst}${r.dport ? ':' + r.dport : ''})` };
    }
    const def = this.node.config.firewallDefault ?? 'permit';
    return { ok: def === 'permit', rule: def === 'deny' ? 'varsayılan politika (deny)' : undefined };
  }

  private forward(inIf: L3If, pkt0: IpPacket, natted = false) {
    const pkt = structuredClone(pkt0);
    const fw = this.firewallCheck(pkt);
    if (!fw.ok) {
      this.trace(`Güvenlik duvarı: kural ${fw.rule} paketi engelledi (${pkt.src} → ${pkt.dst})`, 'warn', 3);
      return;
    }
    if (pkt.ttl <= 1) {
      this.trace(`TTL süresi doldu (TTL=${pkt.ttl}) — paket atıldı, kaynağa ICMP "Süre aşıldı" gönderiliyor`, 'warn', 3);
      this.sendIcmpError(inIf, pkt, 'time-exceeded', 0);
      return;
    }
    pkt.ttl -= 1;

    // VPN tüneli
    const vpn = this.node.config.vpn;
    if (vpn?.enabled && isValidIp(vpn.peerIp) && inCidr(pkt.src, vpn.localNet) && inCidr(pkt.dst, vpn.remoteNet)) {
      const outer = this.encapsulate(pkt);
      if (outer) { this.originate(outer, { quiet: true }); return; }
    }

    const r = this.lookupRoute(pkt.dst);
    if (!r) {
      this.trace(`Yönlendirme tablosunda ${pkt.dst} için yol yok — paket atıldı, ICMP "Hedef ağa ulaşılamıyor"`, 'warn', 3);
      this.sendIcmpError(inIf, pkt, 'dest-unreachable', 0);
      return;
    }
    const outIf = this.ifById(r.ifId)!;
    this.trace(
      `Yönlendirme: ${pkt.dst} → ${r.network}/${maskToPrefix(r.mask)} [${r.type}] üzerinden ${outIf.name}${r.nextHop ? `, sonraki atlama ${r.nextHop}` : ' (doğrudan bağlı)'}; TTL ${pkt.ttl + 1}→${pkt.ttl}`,
      'info', 3,
    );
    if (!natted && this.node.config.natEnabled && inIf.cfg.nat === 'inside' && outIf.cfg.nat === 'outside') this.natOut(pkt, outIf);
    this.transmitIp(outIf, r.nextHop ?? pkt.dst, pkt);
  }

  private transmitIp(ifc: L3If, nextHop: string, pkt: IpPacket, onFail?: (p: IpPacket) => void) {
    if (!this.ifUp(ifc)) {
      this.trace(`${ifc.name} arayüzü kapalı — paket gönderilemedi`, 'warn', 1);
      onFail?.(pkt);
      return;
    }
    if (ifc.ppp) {
      const f: Frame = { flow: this.net.currentFlow, l2: { type: 'ppp' }, payload: pkt, l2hops: 0 };
      this.emitFrame(ifc, f);
      return;
    }
    const a = this.addr(ifc);
    if (nextHop === '255.255.255.255' || (a.ip && a.mask && nextHop === broadcastOf(a.ip, a.mask))) {
      this.sendFrame(ifc, BROADCAST_MAC, pkt);
      return;
    }
    this.resolveAndSend(ifc, nextHop, pkt, onFail);
  }

  /** Yerel olarak üretilen IP paketini gönder */
  originate(pkt: IpPacket, opts: { quiet?: boolean; onFail?: (p: IpPacket) => void } = {}): boolean {
    const vpn = this.node.config.vpn;
    if (vpn?.enabled && pkt.payload.kind !== 'ESP' && isValidIp(vpn.peerIp) && inCidr(pkt.src || '0.0.0.0', vpn.localNet) && inCidr(pkt.dst, vpn.remoteNet)) {
      const outer = this.encapsulate(pkt);
      if (outer) return this.originate(outer, opts);
    }
    const r = this.lookupRoute(pkt.dst);
    if (!r) {
      this.trace(`${pkt.dst} için yol yok (varsayılan ağ geçidi tanımlı değil veya alt ağ dışında)`, 'warn', 3);
      return false;
    }
    const ifc = this.ifById(r.ifId)!;
    if (!pkt.src) pkt.src = this.addr(ifc).ip!;
    if (!opts.quiet) {
      this.trace(
        r.nextHop
          ? `${pkt.dst} farklı ağda → paket varsayılan ağ geçidine/sonraki atlamaya (${r.nextHop}) gönderiliyor`
          : `${pkt.dst} aynı alt ağda (${r.network}/${maskToPrefix(r.mask)}) → doğrudan gönderiliyor`,
        'info', 3,
      );
    }
    this.transmitIp(ifc, r.nextHop ?? pkt.dst, pkt, opts.onFail);
    return true;
  }

  newIpId() { return this.ipId++ & 0xffff; }
  defaultTtl() { return this.forwarding ? 255 : 128; }

  private sendIcmpError(inIf: L3If, orig: IpPacket, type: 'time-exceeded' | 'dest-unreachable', code: number) {
    const src = this.addr(inIf).ip ?? this.primaryIp();
    if (!src || orig.payload.kind === 'ICMP' && orig.payload.type !== 'echo-request') return;
    const q = orig.payload.kind === 'ICMP' ? orig.payload : null;
    const pkt: IpPacket = {
      kind: 'IPv4', src, dst: orig.src, ttl: this.defaultTtl(), id: this.newIpId(), protocol: 'ICMP',
      payload: {
        kind: 'ICMP', type, code, id: q?.id ?? 0, seq: q?.seq ?? 0, dataLen: 28,
        quote: { src: orig.src, dst: orig.dst, id: q?.id ?? 0, seq: q?.seq ?? 0, protocol: orig.protocol },
      },
    };
    this.originate(pkt, { quiet: true });
  }

  // ───────────── NAT / PAT ─────────────
  private natKeyPort(pkt: IpPacket): number | null {
    const pl = pkt.payload;
    if (pl.kind === 'TCP' || pl.kind === 'UDP') return pl.srcPort;
    if (pl.kind === 'ICMP' && (pl.type === 'echo-request')) return pl.id;
    return null;
  }
  private natOut(pkt: IpPacket, outIf: L3If) {
    const outIp = this.addr(outIf).ip;
    const port = this.natKeyPort(pkt);
    if (!outIp || port === null) return;
    const proto = pkt.payload.kind;
    let e = this.nat.find((n) => n.proto === proto && n.inIp === pkt.src && n.inPort === port);
    if (!e) {
      let outPort = port;
      while (this.nat.some((n) => n.proto === proto && n.outPort === outPort)) outPort = this.natPort++;
      e = { proto, inIp: pkt.src, inPort: port, outIp, outPort, remote: pkt.dst, time: this.net.time };
      this.nat.push(e);
      if (this.nat.length > 200) this.nat.shift();
    }
    e.time = this.net.time;
    const before = `${pkt.src}:${port}`;
    pkt.src = outIp;
    const pl = pkt.payload;
    if (pl.kind === 'TCP' || pl.kind === 'UDP') pl.srcPort = e.outPort;
    else if (pl.kind === 'ICMP') pl.id = e.outPort;
    this.trace(`NAT/PAT: iç yerel ${before} → iç global ${outIp}:${e.outPort}`, 'info', 3);
  }
  private natIn(pkt: IpPacket): boolean {
    const pl = pkt.payload;
    let port: number | null = null;
    if (pl.kind === 'TCP' || pl.kind === 'UDP') port = pl.dstPort;
    else if (pl.kind === 'ICMP') port = pl.type === 'echo-reply' ? pl.id : pl.quote ? pl.quote.id : null;
    if (port === null) return false;
    const proto = pl.kind;
    const e = this.nat.find((n) => n.proto === proto && n.outPort === port);
    if (!e) return false;
    e.time = this.net.time;
    pkt.dst = e.inIp;
    if (pl.kind === 'TCP' || pl.kind === 'UDP') pl.dstPort = e.inPort;
    else if (pl.kind === 'ICMP') {
      if (pl.type === 'echo-reply') pl.id = e.inPort;
      else if (pl.quote) { pl.quote.id = e.inPort; pl.id = e.inPort; pl.quote.src = e.inIp; }
    }
    this.trace(`NAT/PAT dönüşü: ${this.addr(this.ifs().find((i) => i.cfg.nat === 'outside')!).ip}:${port} → iç yerel ${e.inIp}:${e.inPort}`, 'info', 3);
    return true;
  }

  // ───────────── VPN (IPsec ESP benzeri) ─────────────
  private pskHash(s: string) {
    let h = 2166136261;
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
  }
  private espSeq = 1;
  private encapsulate(inner: IpPacket): IpPacket | null {
    const vpn = this.node.config.vpn!;
    const r = this.lookupRoute(vpn.peerIp);
    if (!r) { this.trace(`VPN: tünel karşı ucu ${vpn.peerIp} için yol yok`, 'warn', 3); return null; }
    const src = this.addr(this.ifById(r.ifId)!).ip!;
    this.trace(`VPN: ${inner.src} → ${inner.dst} paketi şifrelenip ESP ile kapsüllendi (dış başlık ${src} → ${vpn.peerIp})`, 'info', 3);
    return {
      kind: 'IPv4', src, dst: vpn.peerIp, ttl: 255, id: this.newIpId(), protocol: 'ESP',
      payload: { kind: 'ESP', spi: this.pskHash(vpn.psk) & 0xffffff, seq: this.espSeq++, inner },
    };
  }
  private decapsulate(ifc: L3If, pkt: IpPacket) {
    const esp = pkt.payload as Extract<IpPacket['payload'], { kind: 'ESP' }>;
    const vpn = this.node.config.vpn;
    if (!vpn?.enabled || vpn.peerIp !== pkt.src) { this.trace(`VPN: ${pkt.src} kaynaklı ESP paketi için tünel tanımı yok — atıldı`, 'warn', 3); return; }
    if ((this.pskHash(vpn.psk) & 0xffffff) !== esp.spi) {
      this.trace('VPN: ESP doğrulaması başarısız (ön paylaşımlı anahtar uyuşmuyor) — paket atıldı', 'error', 3);
      this.net.alert(`vpn-${this.node.id}`, 'error', `${this.name}: VPN anahtarı karşı uçla uyuşmuyor`, [this.node.id]);
      return;
    }
    this.net.clearAlert(`vpn-${this.node.id}`);
    this.net.achieve(`vpn:${this.node.id}`);
    this.trace(`VPN: ESP paketi doğrulandı ve şifresi çözüldü → iç paket ${esp.inner.src} → ${esp.inner.dst}`, 'info', 3);
    const inner = esp.inner;
    if (this.ownsIp(inner.dst)) { this.deliverLocal(ifc, inner, null); return; }
    this.forward({ ...ifc, cfg: { ...ifc.cfg, nat: 'none' } }, inner, true);
  }

  // ───────────── Yerel teslim ─────────────
  private deliverLocal(ifc: L3If, pkt: IpPacket, frame: Frame | null) {
    const pl = pkt.payload;
    if (pl.kind === 'ESP') { this.decapsulate(ifc, pkt); return; }
    if (pl.kind === 'ICMP') {
      if (pl.type === 'echo-request') {
        if (pkt.dst === '255.255.255.255') return;
        this.trace(`ICMP Echo isteği ${pkt.src} kaynağından alındı → Echo yanıtı gönderiliyor`, 'info', 3);
        const myIp = this.ownsIp(pkt.dst) ? pkt.dst : this.addr(ifc).ip!;
        this.originate({
          kind: 'IPv4', src: myIp, dst: pkt.src, ttl: this.defaultTtl(), id: this.newIpId(), protocol: 'ICMP',
          payload: { kind: 'ICMP', type: 'echo-reply', code: 0, id: pl.id, seq: pl.seq, dataLen: pl.dataLen },
        }, { quiet: true });
        return;
      }
      const key = pl.type === 'echo-reply' ? pl.id : pl.quote?.id ?? pl.id;
      const h = this.icmpHandlers.get(key);
      if (h) h(pkt, pl, frame!);
      else this.trace(`ICMP ${pl.type} alındı (eşleşen oturum yok)`, 'info', 3);
      return;
    }
    if (pl.kind === 'UDP') {
      if (pl.dstPort === 67 && pl.app?.kind === 'DHCP') { this.dhcpServer(ifc, pkt, pl.app); return; }
      if (pl.dstPort === 68 && pl.app?.kind === 'DHCP') { this.dhcpClient(ifc, pl.app); return; }
      if (pl.dstPort === 53 && pl.app?.kind === 'DNS') { this.dnsServe(ifc, pkt, pl, pl.app); return; }
      const h = this.udpHandlers.get(pl.dstPort);
      if (h) { h(pkt, pl); return; }
      if (pkt.dst !== '255.255.255.255') {
        this.trace(`UDP ${pl.dstPort} portunda dinleyen servis yok — ICMP port ulaşılamaz`, 'warn', 4);
        this.sendIcmpError(ifc, pkt, 'dest-unreachable', 3);
      }
      return;
    }
    if (pl.kind === 'TCP') this.tcpInput(pkt, pl);
  }

  // ───────────── DHCP ─────────────
  startDhcp(ifId: string) {
    const ifc = this.ifById(ifId);
    if (!ifc || ifc.cfg.addressing !== 'dhcp' || !this.ifUp(ifc)) return;
    this.net.newFlow();
    const gen = ++this.gen;
    const xid = Math.floor(this.net.random() * 0xffffffff) >>> 0;
    this.dhcpc.set(ifId, { xid, phase: 'discover', gen });
    this.trace(`DHCP: ${ifc.name} için adres aranıyor — DHCPDISCOVER yayınlanıyor`, 'info', 7);
    this.sendDhcp(ifc, { kind: 'DHCP', op: 'DISCOVER', xid, chaddr: ifc.mac, ciaddr: '0.0.0.0', yiaddr: '0.0.0.0', siaddr: '0.0.0.0' });
    const tries = { n: 0 };
    const check = () => {
      const st = this.dhcpc.get(ifId);
      if (!st || st.gen !== gen || st.phase === 'bound') return;
      tries.n++;
      if (tries.n < 2) {
        this.trace('DHCP: yanıt yok, DHCPDISCOVER yeniden gönderiliyor', 'warn', 7);
        st.phase = 'discover';
        this.sendDhcp(ifc, { kind: 'DHCP', op: 'DISCOVER', xid, chaddr: ifc.mac, ciaddr: '0.0.0.0', yiaddr: '0.0.0.0', siaddr: '0.0.0.0' });
        this.net.schedule(this.net.hopMs * 18, check);
        return;
      }
      st.phase = 'failed';
      const apipa = `169.254.${(parseInt(ifc.mac.slice(-5, -3), 16) % 254) + 1}.${(parseInt(ifc.mac.slice(-2), 16) % 254) + 1}`;
      this.dyn.set(ifId, { ip: apipa, mask: '255.255.0.0', apipa: true });
      this.trace(`DHCP sunucusu bulunamadı — otomatik özel IP (APIPA) atandı: ${apipa}`, 'warn', 7);
      this.net.alert(`dhcpfail-${this.node.id}`, 'warn', `${this.name}: DHCP sunucusuna ulaşılamadı, APIPA adresi (${apipa}) kullanılıyor`, [this.node.id]);
      this.net.bump();
    };
    this.net.schedule(this.net.hopMs * 18, check);
  }

  releaseDhcp(ifId: string) {
    const ifc = this.ifById(ifId);
    const d = this.dyn.get(ifId);
    if (!ifc || !d) return;
    if (d.server && !d.apipa) {
      this.net.newFlow();
      const pkt: IpPacket = {
        kind: 'IPv4', src: d.ip, dst: d.server, ttl: 64, id: this.newIpId(), protocol: 'UDP',
        payload: { kind: 'UDP', srcPort: 68, dstPort: 67, app: { kind: 'DHCP', op: 'RELEASE', xid: 1, chaddr: ifc.mac, ciaddr: d.ip, yiaddr: '0.0.0.0', siaddr: d.server } },
      };
      this.originate(pkt, { quiet: true });
    }
    this.dyn.delete(ifId);
    this.dhcpc.set(ifId, { xid: 0, phase: 'idle', gen: ++this.gen });
    this.trace(`DHCP: ${ifc.name} adresi bırakıldı (release)`, 'info', 7);
    this.net.bump();
  }

  private sendDhcp(ifc: L3If, msg: DhcpMsg) {
    const pkt: IpPacket = {
      kind: 'IPv4', src: '0.0.0.0', dst: '255.255.255.255', ttl: 64, id: this.newIpId(), protocol: 'UDP',
      payload: { kind: 'UDP', srcPort: 68, dstPort: 67, app: msg },
    };
    this.sendFrame(ifc, BROADCAST_MAC, pkt);
  }

  private dhcpClient(ifc: L3If, m: DhcpMsg) {
    const st = this.dhcpc.get(ifc.id);
    if (!st || st.xid !== m.xid || m.chaddr !== ifc.mac) return;
    if (m.op === 'OFFER' && st.phase === 'discover') {
      st.phase = 'request';
      st.offer = m;
      this.trace(`DHCPOFFER alındı: ${m.yiaddr} önerildi (sunucu ${m.siaddr}) → DHCPREQUEST yayınlanıyor`, 'info', 7);
      this.sendDhcp(ifc, { ...m, op: 'REQUEST', ciaddr: '0.0.0.0' });
    } else if (m.op === 'ACK' && st.phase === 'request') {
      st.phase = 'bound';
      this.dyn.set(ifc.id, { ip: m.yiaddr, mask: m.mask!, gw: m.router, dns: m.dns, server: m.siaddr, lease: m.lease });
      this.net.clearAlert(`dhcpfail-${this.node.id}`);
      this.trace(`DHCPACK: ${ifc.name} = ${m.yiaddr}/${maskToPrefix(m.mask!)}, ağ geçidi ${m.router ?? '-'}, DNS ${m.dns ?? '-'}`, 'info', 7);
      this.net.achieve(`dhcp:${this.node.id}`);
      this.net.bump();
      this.net.schedule(30, () => this.gratuitousArp(ifc.id));
    } else if (m.op === 'NAK') {
      st.phase = 'failed';
      this.trace('DHCPNAK alındı — adres reddedildi, keşif yeniden başlatılacak', 'warn', 7);
      this.net.schedule(this.net.hopMs * 2, () => this.startDhcp(ifc.id));
    }
  }

  private dhcpServer(ifc: L3If, pkt: IpPacket, m: DhcpMsg) {
    const pool = ifc.cfg.dhcpPool;
    const myIp = this.addr(ifc).ip;
    if (!pool?.enabled || !myIp) return;
    if (m.op === 'RELEASE') {
      this.leases.delete(m.chaddr);
      this.trace(`DHCP sunucusu: ${m.ciaddr} kiralaması bırakıldı`, 'info', 7);
      return;
    }
    const s = ipToInt(pool.start), e = ipToInt(pool.end);
    const now = this.net.time;
    for (const [mac, o] of this.offers) if (o.until < now) this.offers.delete(mac);
    const used = new Set([
      ...[...this.leases.values()].filter((l) => l.mac !== m.chaddr).map((l) => l.ip),
      ...[...this.offers.entries()].filter(([mac]) => mac !== m.chaddr).map(([, o]) => o.ip),
    ]);
    const pickIp = () => {
      const ex = this.leases.get(m.chaddr) ?? this.offers.get(m.chaddr);
      if (ex) return ex.ip;
      for (let n = s; n <= e; n++) {
        const ip = intToIp(n);
        if (!used.has(ip) && ip !== myIp && !this.net.findDeviceByIp(ip)) return ip;
      }
      return null;
    };
    const reply = (op: DhcpMsg['op'], yiaddr: string) => {
      const out: DhcpMsg = {
        kind: 'DHCP', op, xid: m.xid, chaddr: m.chaddr, ciaddr: '0.0.0.0', yiaddr, siaddr: myIp,
        mask: pool.mask, router: pool.gateway || undefined, dns: pool.dns || undefined, lease: pool.leaseSec,
      };
      const p: IpPacket = {
        kind: 'IPv4', src: myIp, dst: '255.255.255.255', ttl: 64, id: this.newIpId(), protocol: 'UDP',
        payload: { kind: 'UDP', srcPort: 67, dstPort: 68, app: out },
      };
      this.sendFrame(ifc, m.chaddr, p);
    };
    if (m.op === 'DISCOVER') {
      const ip = pickIp();
      if (!ip) { this.trace('DHCP sunucusu: havuzda boş adres kalmadı!', 'error', 7); return; }
      this.offers.set(m.chaddr, { ip, until: now + this.net.hopMs * 60 });
      this.trace(`DHCP sunucusu: DISCOVER alındı (${m.chaddr}) → ${ip} öneriliyor (DHCPOFFER)`, 'info', 7);
      reply('OFFER', ip);
    } else if (m.op === 'REQUEST') {
      if (m.siaddr && m.siaddr !== myIp) return;
      const ip = m.yiaddr;
      if (ipToInt(ip) < s || ipToInt(ip) > e || used.has(ip)) { reply('NAK', '0.0.0.0'); return; }
      this.offers.delete(m.chaddr);
      this.leases.set(m.chaddr, { mac: m.chaddr, ip, ifId: ifc.id, expires: this.net.time + pool.leaseSec * 1000 });
      this.trace(`DHCP sunucusu: ${ip} adresi ${m.chaddr} için kiralandı (DHCPACK)`, 'info', 7);
      reply('ACK', ip);
    }
    void pkt;
  }

  // ───────────── DNS ─────────────
  private dnsPending = new Map<number, { cb: (ip: string | null, err?: string) => void; name: string; proxyFor?: { ip: string; port: number; id: number; ifId: string } }>();
  private dnsId = 0x1a00;

  resolve(name: string, cb: (ip: string | null, err?: string) => void) {
    if (isValidIp(name)) { cb(name); return; }
    const n = (name as string).toLowerCase().replace(/\.$/, '');
    const c = this.dnsCache.get(n);
    if (c) { cb(c.ip); return; }
    const server = this.dnsServer();
    if (!server) { cb(null, 'DNS sunucusu yapılandırılmamış'); return; }
    if (this.node.config.services?.dns && this.ownsIp(server)) {
      const rec = (this.node.config.dnsRecords ?? []).find((r) => r.name.toLowerCase() === n);
      cb(rec ? rec.value : null, rec ? undefined : 'Ad bulunamadı (NXDOMAIN)');
      return;
    }
    this.dnsQuery(server, n, cb);
  }

  private dnsQuery(server: string, name: string, cb: (ip: string | null, err?: string) => void, proxyFor?: { ip: string; port: number; id: number; ifId: string }) {
    const id = ++this.dnsId & 0xffff;
    const sport = this.ephemeral++;
    if (this.ephemeral > (this.forwarding ? 65000 : 60999)) this.ephemeral = this.ephBase;
    let done = false;
    this.dnsPending.set(id, { cb: (ip, err) => { if (!done) { done = true; cb(ip, err); } }, name, proxyFor });
    this.udpHandlers.set(sport, (_pkt, seg) => {
      const m = seg.app as DnsMsg | undefined;
      if (!m || m.kind !== 'DNS' || m.qr !== 'response') return;
      const p = this.dnsPending.get(m.id);
      if (!p) return;
      this.dnsPending.delete(m.id);
      this.udpHandlers.delete(sport);
      const ans = m.answers[0];
      if (ans) {
        this.dnsCache.set(name, { ip: ans.ip, time: this.net.time });
        this.trace(`DNS yanıtı: ${name} = ${ans.ip}`, 'info', 7);
        this.net.achieve(`dns:${this.node.id}:${name}`);
      } else this.trace(`DNS yanıtı: ${name} bulunamadı (NXDOMAIN)`, 'warn', 7);
      p.cb(ans ? ans.ip : null, ans ? undefined : 'Ad bulunamadı (NXDOMAIN)');
    });
    this.trace(`DNS sorgusu: ${name} için ${server} sunucusuna soruluyor (UDP 53)`, 'info', 7);
    const ok = this.originate({
      kind: 'IPv4', src: '', dst: server, ttl: this.defaultTtl(), id: this.newIpId(), protocol: 'UDP',
      payload: { kind: 'UDP', srcPort: sport, dstPort: 53, app: { kind: 'DNS', qr: 'query', id, name, qtype: 'A', answers: [], rcode: 'NOERROR' } },
    }, { quiet: true, onFail: () => { this.dnsPending.get(id)?.cb(null, 'DNS sunucusuna ulaşılamadı'); this.dnsPending.delete(id); } });
    if (!ok) { this.dnsPending.delete(id); cb(null, 'DNS sunucusuna yol yok'); return; }
    this.net.schedule(this.net.hopMs * 40, () => {
      const p = this.dnsPending.get(id);
      if (p) { this.dnsPending.delete(id); this.udpHandlers.delete(sport); p.cb(null, 'DNS isteği zaman aşımına uğradı'); }
    });
  }

  private dnsServe(ifc: L3If, pkt: IpPacket, seg: UdpSeg, m: DnsMsg) {
    if (m.qr !== 'query') return;
    const respond = (answers: DnsMsg['answers'], rcode: DnsMsg['rcode']) => {
      const myIp = this.ownsIp(pkt.dst) ? pkt.dst : this.addr(ifc).ip!;
      this.originate({
        kind: 'IPv4', src: myIp, dst: pkt.src, ttl: this.defaultTtl(), id: this.newIpId(), protocol: 'UDP',
        payload: { kind: 'UDP', srcPort: 53, dstPort: seg.srcPort, app: { ...m, qr: 'response', answers, rcode } },
      }, { quiet: true });
    };
    if (this.node.config.services?.dns) {
      const rec = (this.node.config.dnsRecords ?? []).find((r) => r.name.toLowerCase() === m.name.toLowerCase());
      this.trace(rec ? `DNS sunucusu: ${m.name} → ${rec.value} (A kaydı)` : `DNS sunucusu: ${m.name} için kayıt yok (NXDOMAIN)`, rec ? 'info' : 'warn', 7);
      respond(rec ? [{ name: m.name, ip: rec.value, ttl: 3600 }] : [], rec ? 'NOERROR' : 'NXDOMAIN');
      return;
    }
    if (this.forwarding) {
      // DNS vekili (ev yönlendiricisi davranışı)
      const up = this.dnsServer();
      if (!up || this.ownsIp(up)) { this.trace('DNS vekili: üst DNS sunucusu bilinmiyor — yanıt verilemedi', 'warn', 7); respond([], 'NXDOMAIN'); return; }
      this.trace(`DNS vekili: ${m.name} sorgusu üst sunucuya (${up}) iletiliyor`, 'info', 7);
      this.dnsQuery(up, m.name, (ip) => respond(ip ? [{ name: m.name, ip, ttl: 300 }] : [], ip ? 'NOERROR' : 'NXDOMAIN'));
      return;
    }
    this.trace('UDP 53: DNS servisi kapalı — ICMP port ulaşılamaz', 'warn', 4);
    this.sendIcmpError(ifc, pkt, 'dest-unreachable', 3);
  }

  // ───────────── ICMP: ping / traceroute ─────────────
  private icmpSession = 0x100;

  ping(target: string, count: number, cb: (e: PingEvent) => void, opts: { ttl?: number; size?: number } = {}) {
    this.net.newFlow();
    this.resolve(target, (ip, err) => {
      if (!ip) { cb({ type: 'error', text: `Ping isteği ${target} ana bilgisayarını bulamadı. ${err ?? ''}`.trim() }); cb({ type: 'done', sent: 0, received: 0, min: 0, max: 0, avg: 0 }); return; }
      const id = (++this.icmpSession) & 0xffff;
      const size = opts.size ?? ICMP_ECHO_DATA;
      cb({ type: 'start', target, ip, bytes: size });
      const rtts: number[] = [];
      let seq = 0;
      let sent = 0;
      let waiting: { seq: number; est: number; gen: number } | null = null;
      const finish = () => {
        this.icmpHandlers.delete(id);
        const mn = rtts.length ? Math.min(...rtts) : 0, mx = rtts.length ? Math.max(...rtts) : 0;
        const avg = rtts.length ? rtts.reduce((a, b) => a + b, 0) / rtts.length : 0;
        cb({ type: 'done', sent, received: rtts.length, min: mn, max: mx, avg });
      };
      const next = () => {
        if (sent >= count) { finish(); return; }
        seq++;
        sent++;
        const gen = ++this.gen;
        waiting = { seq, est: this.net.currentEst, gen };
        const mySeq = seq;
        const ok = this.originate({
          kind: 'IPv4', src: '', dst: ip, ttl: opts.ttl ?? this.defaultTtl(), id: this.newIpId(), protocol: 'ICMP',
          payload: { kind: 'ICMP', type: 'echo-request', code: 0, id, seq, dataLen: size },
        }, {
          quiet: false,
          onFail: () => {
            if (waiting?.seq !== mySeq) return;
            waiting = null;
            cb({ type: 'unreachable', seq: mySeq, from: this.primaryIp() ?? '?', text: 'Hedef ana bilgisayara ulaşılamıyor.' });
            this.net.schedule(this.net.hopMs * 2, next);
          },
        });
        if (!ok) { waiting = null; cb({ type: 'error', text: 'Genel hata: hedefe yol yok (ağ geçidi/IP ayarlarını kontrol edin).' }); this.net.schedule(this.net.hopMs, next); return; }
        this.net.schedule(this.net.hopMs * 40, () => {
          if (waiting && waiting.gen === gen) { waiting = null; cb({ type: 'timeout', seq: mySeq }); next(); }
        });
      };
      this.icmpHandlers.set(id, (pkt, msg) => {
        if (!waiting || msg.seq !== waiting.seq) return;
        const w = waiting;
        waiting = null;
        if (msg.type === 'echo-reply') {
          const rtt = Math.max(0.01, this.net.currentEst - w.est);
          rtts.push(rtt);
          this.trace(`Ping yanıtı ${pkt.src} kaynağından alındı (seq=${msg.seq})`, 'info', 3);
          this.net.achieve(`ping:${this.node.id}->${pkt.src}`);
          cb({ type: 'reply', seq: msg.seq, from: pkt.src, bytes: msg.dataLen, ttl: pkt.ttl, rtt });
        } else if (msg.type === 'time-exceeded') cb({ type: 'ttl-exceeded', seq: msg.seq, from: pkt.src });
        else cb({ type: 'unreachable', seq: msg.seq, from: pkt.src, text: msg.code === 3 ? 'Hedef bağlantı noktasına ulaşılamıyor.' : 'Hedef ağa ulaşılamıyor.' });
        this.net.schedule(this.net.hopMs * 1.5, next);
      });
      next();
    });
  }

  traceroute(target: string, cb: (e: TraceEventCb) => void, maxHops = 15) {
    this.net.newFlow();
    this.resolve(target, (ip, err) => {
      if (!ip) { cb({ type: 'error', text: `${target} çözümlenemedi. ${err ?? ''}` }); cb({ type: 'done', reached: false }); return; }
      cb({ type: 'start', target, ip });
      const id = (++this.icmpSession) & 0xffff;
      let ttl = 0;
      let waiting: { ttl: number; est: number; gen: number } | null = null;
      const done = (reached: boolean) => { this.icmpHandlers.delete(id); cb({ type: 'done', reached }); };
      const next = () => {
        ttl++;
        if (ttl > maxHops) { done(false); return; }
        const gen = ++this.gen;
        waiting = { ttl, est: this.net.currentEst, gen };
        const t = ttl;
        const ok = this.originate({
          kind: 'IPv4', src: '', dst: ip, ttl: t, id: this.newIpId(), protocol: 'ICMP',
          payload: { kind: 'ICMP', type: 'echo-request', code: 0, id, seq: t, dataLen: ICMP_ECHO_DATA },
        }, { quiet: true, onFail: () => { if (waiting?.ttl === t) { waiting = null; cb({ type: 'hop', ttl: t, from: null, reached: false }); next(); } } });
        if (!ok) { cb({ type: 'error', text: 'Hedefe yol yok.' }); done(false); return; }
        this.net.schedule(this.net.hopMs * 40, () => { if (waiting && waiting.gen === gen) { waiting = null; cb({ type: 'hop', ttl: t, from: null, reached: false }); next(); } });
      };
      this.icmpHandlers.set(id, (pkt, msg) => {
        if (!waiting || msg.seq !== waiting.ttl) return;
        const w = waiting;
        waiting = null;
        const rtt = Math.max(0.01, this.net.currentEst - w.est);
        const reached = msg.type === 'echo-reply';
        cb({ type: 'hop', ttl: w.ttl, from: pkt.src, rtt, reached });
        if (reached) { this.net.achieve(`trace:${this.node.id}->${ip}`); done(true); }
        else if (msg.type === 'dest-unreachable') done(false);
        else this.net.schedule(this.net.hopMs, next);
      });
      next();
    });
  }

  // ───────────── TCP ─────────────
  listening(port: number): string | null {
    const s = this.node.config.services;
    if (!s) return null;
    for (const [k, p] of Object.entries(SVC_PORTS)) if (p === port && k !== 'dns' && (s as Record<string, boolean>)[k]) return k;
    return null;
  }

  private sendTcp(c: TcpConn, flags: TcpSeg['flags'], app?: AppMsg) {
    const pkt: IpPacket = {
      kind: 'IPv4', src: c.srcIp, dst: c.remoteIp, ttl: this.defaultTtl(), id: this.newIpId(), protocol: 'TCP',
      payload: { kind: 'TCP', srcPort: c.localPort, dstPort: c.remotePort, flags, seq: c.seq, ack: c.ack, app },
    };
    this.originate(pkt, { quiet: true, onFail: () => { if (c.client) { c.cb?.({ type: 'error', text: 'Hedefe ulaşılamıyor (ARP başarısız)' }); this.tcp.delete(c.key); } } });
  }

  tcpRequest(target: string, port: number, app: AppMsg, cb: (e: TcpEvent) => void) {
    this.net.newFlow();
    this.resolve(target, (ip, err) => {
      if (!ip) { cb({ type: 'error', text: `Ad çözümlenemedi: ${target} (${err})` }); return; }
      const r = this.lookupRoute(ip);
      if (!r) { cb({ type: 'error', text: 'Hedefe yol yok (ağ geçidi?)' }); return; }
      const srcIp = this.addr(this.ifById(r.ifId)!).ip!;
      const lp = this.ephemeral++;
      if (this.ephemeral > (this.forwarding ? 65000 : 60999)) this.ephemeral = this.ephBase;
      const gen = ++this.gen;
      const c: TcpConn = {
        key: `${ip}:${port}:${lp}`, localPort: lp, remoteIp: ip, remotePort: port, state: 'SYN_SENT',
        seq: Math.floor(this.net.random() * 100000), ack: 0, client: true, app, cb, gen, srcIp,
      };
      this.tcp.set(c.key, c);
      cb({ type: 'connecting', ip, port });
      this.trace(`TCP: ${ip}:${port} ile üçlü el sıkışma başlatıldı (SYN)`, 'info', 4);
      this.sendTcp(c, ['SYN']);
      this.net.schedule(this.net.hopMs * 45, () => {
        const cc = this.tcp.get(c.key);
        if (cc && cc.gen === gen && cc.state === 'SYN_SENT') { this.tcp.delete(c.key); cb({ type: 'timeout' }); }
      });
    });
  }

  private tcpInput(pkt: IpPacket, seg: TcpSeg) {
    const has = (f: TcpSeg['flags'][number]) => seg.flags.includes(f);
    // İstemci bağlantısı mı?
    const ck = `${pkt.src}:${seg.srcPort}:${seg.dstPort}`;
    const c = this.tcp.get(ck);
    if (c && c.client) {
      if (has('RST')) { this.tcp.delete(ck); this.trace(`TCP: ${pkt.src}:${seg.srcPort} bağlantıyı reddetti (RST)`, 'warn', 4); c.cb?.({ type: 'refused' }); return; }
      if (c.state === 'SYN_SENT' && has('SYN') && has('ACK')) {
        c.state = 'ESTABLISHED';
        c.seq += 1;
        c.ack = seg.seq + 1;
        this.trace('TCP: SYN-ACK alındı → ACK gönderildi, bağlantı kuruldu (ESTABLISHED)', 'info', 4);
        this.sendTcp(c, ['ACK']);
        c.cb?.({ type: 'connected' });
        if (c.app) {
          const app = c.app;
          this.net.schedule(this.net.hopMs * 0.3, () => {
            this.trace(`${app.kind}: istek gönderiliyor — ${app.text}`, 'info', 7);
            this.sendTcp(c, ['PSH', 'ACK'], app);
            c.seq += Math.max(1, app.text.length);
          });
        }
        return;
      }
      if (c.state === 'ESTABLISHED' && seg.app) {
        c.ack = seg.seq + Math.max(1, seg.app.text.length);
        c.cb?.({ type: 'data', app: seg.app });
        this.net.achieve(`tcp:${this.node.id}->${pkt.src}:${seg.srcPort}`);
        c.state = 'FIN_WAIT';
        this.sendTcp(c, ['FIN', 'ACK']);
        c.seq += 1;
        return;
      }
      if (c.state === 'FIN_WAIT' && has('FIN')) {
        c.ack = seg.seq + 1;
        this.sendTcp(c, ['ACK']);
        this.tcp.delete(ck);
        this.trace('TCP: bağlantı düzgün kapatıldı (FIN/ACK)', 'info', 4);
        c.cb?.({ type: 'closed' });
      }
      return;
    }
    // Sunucu tarafı
    const sk = `${pkt.src}:${seg.srcPort}:${seg.dstPort}`;
    let s = this.tcp.get(sk);
    if (!s && has('SYN') && !has('ACK')) {
      const svc = this.listening(seg.dstPort);
      if (!svc) {
        this.trace(`TCP ${seg.dstPort}: dinleyen servis yok — RST gönderildi`, 'warn', 4);
        const tmp: TcpConn = { key: '', localPort: seg.dstPort, remoteIp: pkt.src, remotePort: seg.srcPort, state: 'CLOSED', seq: 0, ack: seg.seq + 1, client: false, gen: 0, srcIp: pkt.dst };
        this.sendTcp(tmp, ['RST', 'ACK']);
        return;
      }
      s = { key: sk, localPort: seg.dstPort, remoteIp: pkt.src, remotePort: seg.srcPort, state: 'SYN_RCVD', seq: Math.floor(this.net.random() * 100000), ack: seg.seq + 1, client: false, svc, gen: 0, srcIp: pkt.dst };
      this.tcp.set(sk, s);
      this.trace(`TCP ${seg.dstPort} (${svc.toUpperCase()}): SYN alındı → SYN-ACK gönderildi`, 'info', 4);
      this.sendTcp(s, ['SYN', 'ACK']);
      s.seq += 1;
      return;
    }
    if (!s) return;
    if (s.state === 'SYN_RCVD' && has('ACK') && !seg.app) { s.state = 'ESTABLISHED'; this.trace('TCP: bağlantı kuruldu (ESTABLISHED)', 'info', 4); return; }
    if (seg.app) {
      if (s.state === 'SYN_RCVD') s.state = 'ESTABLISHED';
      s.ack = seg.seq + Math.max(1, seg.app.text.length);
      const resp = this.appResponse(s.svc!, seg.app);
      this.trace(`${resp.kind} sunucusu: istek işlendi → yanıt gönderiliyor`, 'info', 7);
      this.sendTcp(s, ['PSH', 'ACK'], resp);
      s.seq += Math.max(1, resp.text.length);
      return;
    }
    if (has('FIN')) {
      s.ack = seg.seq + 1;
      this.sendTcp(s, ['FIN', 'ACK']);
      s.seq += 1;
      s.state = 'LAST_ACK';
      return;
    }
    if (s.state === 'LAST_ACK' && has('ACK')) this.tcp.delete(sk);
  }

  private appResponse(svc: string, req: AppMsg): AppMsg {
    const host = this.node.config.hostname || this.name;
    switch (svc) {
      case 'http': return { kind: 'HTTP', text: `HTTP/1.1 200 OK — <title>${host} web sayfası</title>` };
      case 'https': return { kind: 'TLS', text: 'ServerHello, Sertifika, Application Data (şifreli HTTP yanıtı)', encrypted: true };
      case 'ssh': return { kind: 'SSH', text: 'SSH-2.0-NetLab_SSH_8.9 (anahtar değişimi modellenmedi)' };
      case 'ftp': return { kind: 'FTP', text: `220 ${host} FTP hizmeti hazır` };
      default: void req; return { kind: 'HTTP', text: 'HTTP/1.1 400 Bad Request' };
    }
  }

  // ───────────── Bilgi ─────────────
  arpTable(): ArpEntry[] { return [...this.arp.values()]; }
  ipSummary() {
    return this.ifs().map((i) => ({ ifc: i, ...this.addr(i), up: this.ifUp(i), dhcp: i.cfg.addressing === 'dhcp', dyn: this.dyn.get(i.id), phase: this.dhcpc.get(i.id)?.phase }));
  }
  networks(): string[] {
    return this.ifs().map((i) => this.addr(i)).filter((a) => a.ip && a.mask).map((a) => `${networkOf(a.ip!, a.mask!)}/${maskToPrefix(a.mask!)}`);
  }
}

export function vpnPeerNetwork(cidr: string) { return parseCidr(cidr); }
