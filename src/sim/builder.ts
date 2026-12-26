// Programatik topoloji kurucu (hazır senaryolar ve testler için)
import { CABLES, DEVICES, bestCableFor, checkLinkCompat, createDeviceNode, getPort } from './catalog';
import type { CableType, DeviceNode, DeviceType, IfaceConfig, LinkNode, Topology } from './types';

export class TopoBuilder {
  topo: Topology;
  private n = 0;
  constructor(name = 'Yeni Laboratuvar') {
    this.topo = { version: 1, name, devices: [], links: [], groups: [] };
  }
  add(type: DeviceType, name: string, x: number, y: number, patch?: (n: DeviceNode) => void): string {
    const id = `d${++this.n}-${type}`;
    const node = createDeviceNode(type, id, name, x, y);
    patch?.(node);
    this.topo.devices.push(node);
    return id;
  }
  node(id: string): DeviceNode {
    const d = this.topo.devices.find((x) => x.id === id);
    if (!d) throw new Error(`cihaz yok: ${id}`);
    return d;
  }
  link(a: string, ap: string, b: string, bp: string, cable?: CableType, patch?: Partial<LinkNode>): string {
    const na = this.node(a), nb = this.node(b);
    const pa = getPort(na.type, ap), pb = getPort(nb.type, bp);
    if (!pa || !pb) throw new Error(`port yok: ${a}.${ap} / ${b}.${bp}`);
    const c = cable ?? bestCableFor(pa, pb);
    if (!c) throw new Error(`uygun kablo yok: ${ap} ↔ ${bp}`);
    const err = checkLinkCompat(c, { def: pa, type: na.type }, { def: pb, type: nb.type });
    if (err) throw new Error(err);
    const id = `l${++this.n}`;
    if (c === 'wireless') {
      // istemciyi AP'nin SSID/parolasıyla eşle
      const sta = pa.radio === 'sta' ? { n: na, p: ap } : pb.radio === 'sta' ? { n: nb, p: bp } : null;
      const ap2 = pa.radio === 'sta' ? nb : na;
      if (sta && ap2.config.wireless) {
        const w = ap2.config.wireless;
        sta.n.ifaces[sta.p] = { ...sta.n.ifaces[sta.p], ssid: w.ssid, psk: w.psk, security: w.security };
      }
    }
    this.topo.links.push({ id, a: { device: a, port: ap }, b: { device: b, port: bp }, cable: c, lengthM: CABLES[c].defaultLength, lossPct: 0, delayMs: 0, up: true, ...patch });
    return id;
  }
  iface(dev: string, port: string, cfg: Partial<IfaceConfig>) {
    const n = this.node(dev);
    n.ifaces[port] = { ...(n.ifaces[port] ?? { enabled: true }), ...cfg };
    return this;
  }
  ip(dev: string, port: string, ip: string, mask = '255.255.255.0') {
    return this.iface(dev, port, { addressing: 'static', ip, mask });
  }
  host(dev: string, port: string, ip: string, mask: string, gateway?: string, dns?: string) {
    this.ip(dev, port, ip, mask);
    const n = this.node(dev);
    if (gateway) n.config.gateway = gateway;
    if (dns) n.config.dns = dns;
    return this;
  }
  cfg(dev: string, patch: (n: DeviceNode) => void) {
    patch(this.node(dev));
    return this;
  }
  group(name: string, members: string[], color = '#35d0a4') {
    this.topo.groups.push({ id: `g${++this.n}`, name, color, members });
    return this;
  }
  build(): Topology {
    return this.topo;
  }
}

export function deviceLabel(type: DeviceType) {
  return DEVICES[type].tr;
}
