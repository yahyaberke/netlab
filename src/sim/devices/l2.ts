// 2. katman köprüleme motoru (MAC öğrenme, taşırma, VLAN, STP kapısı)
// ve buna dayalı cihazlar: Switch, Bridge, AP, Extender, Mesh, medya dönüştürücüler.
import { BROADCAST_MAC, type Frame } from '../types';
import { cloneFrame } from '../packets';
import { parseVlanList } from '../ip';
import { SimDevice } from './base';

export interface MacEntry { mac: string; vlan: number; att: string; time: number; type: 'dynamic' | 'static' }

export interface VlanPortCfg { mode: 'access' | 'trunk' | 'none'; vlan: number; native: number; allowed: (v: number) => boolean }

export const isGroupMac = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 1) === 1;

export const L2_HOP_LIMIT = 40;
export const MAC_AGING_MS = 300000;

export interface L2Host {
  dev: SimDevice;
  /** Köprülemeye katılan fiziksel portlar (undefined = tümü) */
  ports?: string[];
  vlanAware: boolean;
  /** Dahili L3 arayüzü (BVI) */
  internal?: { mac: () => string; deliver: (frame: Frame) => void };
  portVlan?: (port: string) => VlanPortCfg;
  /** İz mesajı etiketi */
  label?: string;
  describeIngress?: (port: string, frame: Frame) => string | null;
  describeEgress?: (port: string, frame: Frame) => string | null;
}

export class L2Engine {
  table = new Map<string, MacEntry>();
  constructor(private h: L2Host) {}

  private vcfg(port: string): VlanPortCfg {
    if (this.h.portVlan) return this.h.portVlan(port);
    const c = this.h.dev.iface(port);
    if (!this.h.vlanAware || !c) return { mode: 'none', vlan: 0, native: 1, allowed: () => true };
    if (c.mode === 'trunk') return { mode: 'trunk', vlan: 0, native: c.nativeVlan ?? 1, allowed: parseVlanList(c.allowedVlans) };
    return { mode: 'access', vlan: c.vlan ?? 1, native: 1, allowed: () => true };
  }

  attachments(): string[] {
    return this.h.dev.net.attachments(this.h.dev, this.h.ports);
  }

  lookup(mac: string, vlan: number): MacEntry | undefined {
    const e = this.table.get(`${vlan}|${mac}`);
    if (!e) return undefined;
    if (e.type === 'dynamic' && this.h.dev.net.time - e.time > MAC_AGING_MS) {
      this.table.delete(`${vlan}|${mac}`);
      return undefined;
    }
    return e;
  }

  flushAtt(prefix: string) {
    for (const [k, e] of this.table) if (e.att === prefix || e.att.startsWith(prefix + '@')) this.table.delete(k);
  }

  /** Bir eklentiden gelen çerçeveyi işle */
  input(att: string, frame: Frame) {
    const dev = this.h.dev;
    const net = dev.net;
    const port = att.split('@')[0];
    const pname = dev.portName(att);
    if (frame.l2.type !== 'ethernet') { dev.trace(`${pname}: Ethernet olmayan çerçeve köprülenemez, atıldı`, 'warn', 2); return; }

    const stp = net.stpState(dev.node.id, att);
    if (stp === 'blocking' || stp === 'listening') {
      dev.countDrop(port);
      dev.trace(`STP: ${pname} portu ${stp === 'blocking' ? 'engelli (blocking)' : 'dinleme (listening)'} — çerçeve atıldı`, 'warn', 2);
      return;
    }

    // VLAN sınıflandırması
    const vc = this.vcfg(port);
    let vlan = 0;
    if (vc.mode === 'access') {
      if (frame.l2.vlan !== undefined) { dev.countDrop(port); dev.trace(`${pname}: erişim portuna etiketli (802.1Q) çerçeve geldi — atıldı`, 'warn', 2); return; }
      vlan = vc.vlan;
    } else if (vc.mode === 'trunk') {
      vlan = frame.l2.vlan ?? vc.native;
      if (!vc.allowed(vlan)) { dev.countDrop(port); dev.trace(`${pname}: VLAN ${vlan} bu trunk üzerinde izinli değil — atıldı`, 'warn', 2); return; }
    } else {
      vlan = frame.l2.vlan ?? 0;
    }

    const desc = this.h.describeIngress?.(port, frame);
    if (desc) dev.trace(desc, 'info', 1);

    const { src, dst } = frame.l2;
    // Öğren
    if (!isGroupMac(src)) {
      const k = `${vlan}|${src}`;
      const old = this.table.get(k);
      if (!old || old.att !== att) {
        if (old && old.type === 'static') { /* statik kayda dokunma */ }
        else {
          this.table.set(k, { mac: src, vlan, att, time: net.time, type: 'dynamic' });
          dev.trace(
            old ? `MAC tablosu: ${src} ${dev.portName(old.att)} → ${pname} portuna taşındı` : `MAC öğrenildi: ${src} → ${pname}${vlan ? ` (VLAN ${vlan})` : ''}`,
            'info', 2,
          );
        }
      } else old.time = net.time;
    }
    if (stp === 'learning') { dev.trace(`STP: ${pname} öğrenme durumunda — yalnızca MAC öğrenildi, iletilmedi`, 'info', 2); return; }

    frame.l2hops++;
    if (frame.l2hops > L2_HOP_LIMIT) {
      net.alert(`storm`, 'error', `Yayın fırtınası (broadcast storm) tespit edildi: ${dev.name} çevresinde 2. katman döngüsü var. STP’yi etkinleştirin veya döngüyü kaldırın.`, [dev.node.id]);
      dev.countDrop(port);
      return;
    }

    const internalMac = this.h.internal?.mac();
    if (dst === BROADCAST_MAC || isGroupMac(dst)) {
      dev.trace(`Yayın çerçevesi (${dst === BROADCAST_MAC ? 'broadcast' : 'multicast'}) ${vlan ? `VLAN ${vlan} içindeki ` : ''}diğer tüm portlara taşırılıyor`, 'info', 2);
      this.flood(att, frame, vlan);
      if (this.h.internal) this.h.internal.deliver(this.untag(cloneFrame(frame)));
      return;
    }
    if (internalMac && dst === internalMac) {
      this.h.internal!.deliver(this.untag(frame));
      return;
    }
    const e = this.lookup(dst, vlan);
    if (!e) {
      dev.trace(`Bilinmeyen tek-noktaya yayın (unknown unicast): ${dst} tabloda yok — taşırılıyor`, 'info', 2);
      this.flood(att, frame, vlan);
      return;
    }
    if (e.att === att) {
      dev.trace(`Filtreleme: ${dst} aynı segmentte (${pname}) — çerçeve iletilmedi`, 'info', 2);
      return;
    }
    dev.trace(`MAC tablosu eşleşmesi: ${dst} → ${dev.portName(e.att)} — yalnızca o porta iletildi`, 'info', 2);
    this.egress(e.att, frame, vlan);
  }

  /** Dahili arayüzden (BVI) çıkan çerçeve */
  output(frame: Frame) {
    if (frame.l2.type !== 'ethernet') return;
    const dst = frame.l2.dst;
    const vlan = frame.l2.vlan ?? (this.h.vlanAware ? 1 : 0);
    if (dst === BROADCAST_MAC || isGroupMac(dst)) { this.flood(null, frame, vlan); return; }
    const e = this.lookup(dst, vlan);
    if (!e) { this.flood(null, frame, vlan); return; }
    this.egress(e.att, frame, vlan);
  }

  private untag(f: Frame): Frame {
    if (f.l2.type === 'ethernet' && this.h.vlanAware) delete f.l2.vlan;
    return f;
  }

  private flood(ingress: string | null, frame: Frame, vlan: number) {
    for (const a of this.attachments()) {
      if (a === ingress) continue;
      this.egress(a, cloneFrame(frame), vlan, true);
    }
  }

  private egress(att: string, frame: Frame, vlan: number, quiet = false) {
    const dev = this.h.dev;
    const port = att.split('@')[0];
    const stp = dev.net.stpState(dev.node.id, att);
    if (stp !== 'forwarding') return;
    if (frame.l2.type !== 'ethernet') return;
    const vc = this.vcfg(port);
    if (vc.mode === 'access') {
      if (vc.vlan !== vlan) return;
      delete frame.l2.vlan;
    } else if (vc.mode === 'trunk') {
      if (!vc.allowed(vlan)) return;
      if (vlan === vc.native) delete frame.l2.vlan;
      else frame.l2.vlan = vlan;
    }
    const desc = this.h.describeEgress?.(port, frame);
    if (desc && !quiet) dev.trace(desc, 'info', 1);
    dev.sendAtt(att, frame);
  }
}

// ───────────────────────── Cihazlar ─────────────────────────

const MEDIA_IN: Record<string, string> = {
  dsl: 'DSL hat sinyali demodüle edildi → Ethernet çerçevesi',
  coax: 'Koaks RF (DOCSIS) sinyali demodüle edildi → Ethernet çerçevesi',
  pon: 'Optik (GPON) sinyal elektriğe dönüştürüldü → Ethernet çerçevesi',
  radio: '802.11 kablosuz çerçeve alındı → Ethernet çerçevesine dönüştürüldü',
};
const MEDIA_OUT: Record<string, string> = {
  dsl: 'Ethernet çerçevesi DSL (DMT) hat sinyaline modüle edildi',
  coax: 'Ethernet çerçevesi koaks RF (QAM) sinyaline modüle edildi',
  pon: 'Ethernet çerçevesi optik sinyale (lazer) dönüştürüldü',
  radio: 'Çerçeve 802.11 kablosuz çerçeve olarak havaya iletildi',
};

/** Genel 2. katman cihazı: switch, bridge, AP, extender, mesh, ONT/ONU/modem, OLT/DSLAM/CMTS */
export class L2Device extends SimDevice {
  l2: L2Engine;
  constructor(net: SimDevice['net'], node: SimDevice['node']) {
    super(net, node);
    const conv = this.def.kind === 'converter' || this.def.kind === 'ap' || this.def.kind === 'extender' || ['olt', 'dslam', 'cmts'].includes(this.def.type);
    this.l2 = new L2Engine({
      dev: this,
      vlanAware: this.node.type === 'switch' || this.node.type === 'wap',
      portVlan: this.node.type === 'wap' ? (p) => this.wapVlan(p) : undefined,
      describeIngress: conv ? (port) => {
        const m = this.portDef(port)?.media;
        return m && MEDIA_IN[m] ? `${this.portName(port)}: ${MEDIA_IN[m]}` : null;
      } : undefined,
      describeEgress: conv ? (port) => {
        const m = this.portDef(port)?.media;
        return m && MEDIA_OUT[m] ? `${this.portName(port)}: ${MEDIA_OUT[m]}` : null;
      } : undefined,
    });
  }

  private wapVlan(port: string): VlanPortCfg {
    const v = this.node.config.wireless?.vlan;
    if (!v) return { mode: 'none', vlan: 0, native: 1, allowed: () => true };
    if (this.portDef(port)?.media === 'radio') return { mode: 'access', vlan: v, native: 1, allowed: () => true };
    return { mode: 'trunk', vlan: 0, native: 1, allowed: () => true };
  }

  receive(port: string, frame: Frame, linkId: string) {
    const att = this.portDef(port)?.multi ? `${port}@${linkId}` : port;
    this.l2.input(att, frame);
  }
  onLinkChange(port: string, up: boolean) {
    if (!up) this.l2.flushAtt(port);
  }
  flushL2(reason: string) {
    if (this.l2.table.size) {
      this.l2.table.clear();
      this.trace(`MAC tablosu temizlendi (${reason})`, 'info', 2);
    }
  }
  /** PoE güç tüketimi (W) */
  poeDraw(): { port: string; device: string; watts: number }[] {
    const out: { port: string; device: string; watts: number }[] = [];
    for (const p of this.def.ports) {
      if (p.poe !== 'pse' || this.iface(p.id)?.poe === false) continue;
      for (const l of this.net.upLinksOf(this.node.id, p.id)) {
        const peer = this.net.peer(l, this.node.id, p.id);
        const pd = this.net.devices.get(peer.device);
        if (pd?.portDef(peer.port)?.poe === 'pd') {
          const w = { 'access-point': 12.95, wap: 25.5, 'ip-camera': 6.5, 'voip-phone': 6.1 }[pd.node.type as string] ?? 4;
          out.push({ port: p.id, device: pd.name, watts: w });
        }
      }
    }
    return out;
  }
}

/** Hub: fiziksel katman — her bit tüm diğer portlara kopyalanır; tek çarpışma alanı */
export class HubDevice extends SimDevice {
  private busyUntil = 0;
  private busyPort = '';
  private busyFrame: { frame: Frame; from: { device: string; port: string }; linkId: string } | null = null;

  receive(port: string, frame: Frame, linkId: string) {
    const net = this.net;
    const collisions = this.node.config.hubCollisions !== false;
    const others = net.attachments(this).filter((a) => a !== port);
    const link = net.links.get(linkId)!;
    const from = net.peer(link, this.node.id, port);

    if (collisions && net.time < this.busyUntil && this.busyPort !== port && this.busyFrame) {
      // ÇARPIŞMA: iki istasyon aynı anda iletti
      const startedAt = this.busyUntil - net.hopMs * 0.6;
      net.cancelTransmissions((t) => t.from.device === this.node.id && t.start >= startedAt - 1, 'collision');
      net.alert(`collision-${this.node.id}`, 'warn', `${this.name}: çarpışma (collision) gerçekleşti — CSMA/CD geri çekilme (backoff) uygulanıyor`, [this.node.id]);
      this.trace(`ÇARPIŞMA! ${this.portName(this.busyPort)} ve ${this.portName(port)} aynı anda iletti — sinyaller bozuldu, sıkışma (jam) sinyali`, 'error', 1);
      const retry = (rec: { frame: Frame; from: { device: string; port: string }; linkId: string }) => {
        const n = (rec.frame.collisions ?? 0) + 1;
        if (n > 15) { this.trace('Aşırı çarpışma (16 deneme) — çerçeve iptal edildi', 'error', 1); return; }
        const k = Math.min(n, 10);
        const slots = Math.floor(net.random() * (2 ** k));
        const f = cloneFrame(rec.frame);
        f.collisions = n;
        f.l2hops = Math.max(0, f.l2hops);
        const delay = 120 + slots * 180;
        this.trace(`CSMA/CD: ${net.deviceName(rec.from.device)} ${slots} yuva (${delay} ms) bekleyip yeniden deneyecek (deneme ${n})`, 'info', 1);
        // CSMA: yeniden denemeden önce ortamı dinle (taşıyıcı algılama)
        const attempt = () => {
          if (net.time < this.busyUntil) { net.schedule(this.busyUntil - net.time + 30 + net.random() * 120, attempt); return; }
          net.send(rec.from.device, rec.from.port, f, rec.linkId);
        };
        net.schedule(delay, attempt);
      };
      retry(this.busyFrame);
      retry({ frame, from, linkId });
      this.busyFrame = null;
      this.busyUntil = net.time + 60;
      return;
    }

    this.trace(`Sinyal ${this.portName(port)} portundan geldi → ${others.length} porta kopyalandı (hub adres bilmez)`, 'info', 1);
    frame.l2hops++;
    if (frame.l2hops > 40) {
      net.alert('storm', 'error', `Yayın fırtınası: ${this.name} üzerinden geçen döngü var.`, [this.node.id]);
      return;
    }
    for (const a of others) this.sendAtt(a, cloneFrame(frame));
    if (collisions) {
      this.busyUntil = net.time + net.hopMs * 0.6;
      this.busyPort = port;
      this.busyFrame = { frame: cloneFrame(frame), from, linkId };
    }
  }
}

/** Tekrarlayıcı: sinyali yeniden üretip diğer porta aktarır */
export class RepeaterDevice extends SimDevice {
  receive(port: string, frame: Frame) {
    const other = port === 'in' ? 'out' : 'in';
    this.trace(`Zayıflamış sinyal ${this.portName(port)} portundan alındı, yeniden üretilip (regenerate) ${this.portName(other)} portuna aktarıldı`, 'info', 1);
    frame.l2hops++;
    if (frame.l2hops > 40) return;
    this.send(other, frame);
  }
}
