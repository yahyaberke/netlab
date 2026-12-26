import { DEVICES, macFor, type DeviceDef, type PortDef } from '../catalog';
import type { Network, TraceEvent } from '../engine';
import type { DeviceNode, Frame, IfaceConfig, LogLevel } from '../types';

export interface PortStats { rx: number; tx: number; drop: number }

/** Tüm simülasyon cihazlarının temel sınıfı */
export abstract class SimDevice {
  node: DeviceNode;
  def: DeviceDef;
  logs: TraceEvent[] = [];
  stats = new Map<string, PortStats>();

  constructor(public net: Network, node: DeviceNode) {
    this.node = node;
    this.def = DEVICES[node.type];
  }

  update(node: DeviceNode) {
    const prev = this.node;
    this.node = node;
    this.onConfig(prev);
  }

  /** Yapılandırma değişti */
  onConfig(_prev: DeviceNode) {}
  /** Port bağlantı durumu değişti */
  onLinkChange(_port: string, _up: boolean) {}
  /** Çerçeve alındı */
  abstract receive(port: string, frame: Frame, linkId: string): void;
  /** L2 tablosunu temizle (STP topoloji değişimi vb.) */
  flushL2?(reason: string): void;
  ownsIp(_ip: string): boolean { return false; }

  get name() { return this.node.name; }
  portDef(id: string): PortDef | undefined { return this.def.ports.find((p) => p.id === id); }
  portName(id: string): string { return this.portDef(id.split('@')[0])?.name ?? id; }
  iface(id: string): IfaceConfig | undefined { return this.node.ifaces[id]; }

  mac(id: string): string {
    const idx = this.def.ports.findIndex((p) => p.id === id);
    if (idx >= 0) return macFor(this.node, idx);
    const gi = this.def.bridgeGroups?.findIndex((g) => g.id === id) ?? -1;
    if (gi >= 0) return macFor(this.node, this.def.ports.length + gi);
    return macFor(this.node, 200);
  }
  allMacs(): string[] {
    return [...this.def.ports.map((p) => this.mac(p.id)), ...(this.def.bridgeGroups ?? []).map((g) => this.mac(g.id))];
  }

  send(port: string, frame: Frame, linkId?: string): number {
    return this.net.send(this.node.id, port, frame, linkId);
  }
  /** Eklentiye (port veya port@link) gönder */
  sendAtt(att: string, frame: Frame): number {
    const [port, linkId] = att.split('@');
    return this.send(port, frame, linkId);
  }

  trace(text: string, level: LogLevel = 'info', layer?: number) {
    this.net.trace(this.node.id, text, level, layer);
  }
  pushLog(ev: TraceEvent) {
    this.logs.push(ev);
    if (this.logs.length > 400) this.logs.splice(0, this.logs.length - 400);
  }
  private st(port: string) {
    const p = port.split('@')[0];
    let s = this.stats.get(p);
    if (!s) { s = { rx: 0, tx: 0, drop: 0 }; this.stats.set(p, s); }
    return s;
  }
  countTx(port: string) { this.st(port).tx++; }
  countRx(port: string) { this.st(port).rx++; }
  countDrop(port: string) { this.st(port).drop++; }
}
