// Olay tabanlı ağ simülasyon motoru.
// Zaman birimi: simülasyon milisaniyesi (animasyon için yavaşlatılmış).
// Her çerçeve ayrıca gerçek dünyada alacağı tahmini süreyi (est, ms) taşır.
import { CABLES, DEVICES, PX_PER_M, type PortDef } from './catalog';
import { cloneFrame, frameSize } from './packets';
import type { DeviceNode, Frame, LinkEnd, LinkNode, LogLevel, Topology } from './types';
import { computeStp, type StpResult } from './stp';
import type { SimDevice } from './devices/base';
import { createSimDevice } from './devices/factory';

export interface Transmission {
  id: number;
  frame: Frame;
  linkId: string;
  from: LinkEnd;
  to: LinkEnd;
  start: number;
  end: number;
  status: 'ok' | 'lost' | 'collision' | 'cut';
  lossAt?: number;
  captureNo: number;
  note?: string;
  cancelled?: boolean;
}

export interface CaptureRecord {
  no: number;
  time: number;
  frame: Frame;
  from: LinkEnd;
  to: LinkEnd;
  fromName: string;
  toName: string;
  fromPort: string;
  toPort: string;
  linkId: string;
  cable: string;
  status: Transmission['status'];
  estMs: number;
  serializationUs: number;
  note?: string;
}

export interface TraceEvent {
  id: number;
  time: number;
  flow: number;
  deviceId: string;
  deviceName: string;
  text: string;
  level: LogLevel;
  layer?: number;
}

export interface Alert {
  key: string;
  level: LogLevel;
  text: string;
  deviceIds: string[];
  time: number;
}

export interface LinkStatus {
  up: boolean;
  reason?: string;
  speedMbps: number;
  quality: number; // 0–1 sinyal kalitesi
  lossExtra: number; // zayıflamadan kaynaklı ek kayıp olasılığı
  rssi?: number;
  distanceM?: number;
  halfDuplex: boolean;
}

export type StpPortState = 'forwarding' | 'blocking' | 'listening' | 'learning' | 'disabled';

interface QEvent { time: number; seq: number; fn: () => void; flow: number; est: number }

class EventQueue {
  private h: QEvent[] = [];
  get size() { return this.h.length; }
  peek() { return this.h[0]; }
  push(e: QEvent) {
    const h = this.h;
    h.push(e);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(h[i], h[p])) { [h[i], h[p]] = [h[p], h[i]]; i = p; } else break;
    }
  }
  pop(): QEvent | undefined {
    const h = this.h;
    if (!h.length) return undefined;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < h.length && this.less(h[l], h[m])) m = l;
        if (r < h.length && this.less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
  clear() { this.h = []; }
  private less(a: QEvent, b: QEvent) { return a.time < b.time || (a.time === b.time && a.seq < b.seq); }
}

/** Basit tohumlanabilir rastgele sayı üreteci (mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CABLE_FACTOR: Record<string, number> = { wireless: 1.15, serial: 1.4, phone: 1.25, 'fiber-sm': 0.85, 'fiber-mm': 0.85, coax: 1.1 };

export class Network {
  time = 0;
  hopMs = 650;
  random: () => number;
  devices = new Map<string, SimDevice>();
  links = new Map<string, LinkNode>();
  linkStatus = new Map<string, LinkStatus>();
  portLinks = new Map<string, string[]>();
  inflight: Transmission[] = [];
  capture: CaptureRecord[] = [];
  events: TraceEvent[] = [];
  alerts = new Map<string, Alert>();
  achievements = new Set<string>();
  portActivity = new Map<string, number>();
  stp: StpResult = { bridges: new Map(), ports: new Map() };
  stpStates = new Map<string, { state: StpPortState; gen: number }>();
  /** Her değişiklikte artar (arayüz yenilemesi için) */
  version = 0;
  currentFlow = 0;
  currentEst = 0;
  private queue = new EventQueue();
  private seq = 0;
  private txId = 0;
  private captureNo = 0;
  private eventId = 0;
  private flowCounter = 0;
  private stpGen = 0;
  private listeners = new Set<() => void>();
  captureLimit = 4000;

  constructor(seed = 1) {
    this.random = rng(seed);
  }

  // ───────────── Topoloji uzlaştırma ─────────────
  load(topo: Topology) {
    const seen = new Set<string>();
    for (const node of topo.devices) {
      seen.add(node.id);
      const existing = this.devices.get(node.id);
      if (existing && existing.node.type === node.type) {
        if (existing.node !== node) existing.update(node);
      } else {
        this.devices.set(node.id, createSimDevice(this, node));
      }
    }
    for (const id of [...this.devices.keys()]) if (!seen.has(id)) this.devices.delete(id);

    const oldStatus = this.linkStatus;
    this.links = new Map(topo.links.map((l) => [l.id, l]));
    this.portLinks = new Map();
    for (const l of topo.links) {
      if (!this.devices.has(l.a.device) || !this.devices.has(l.b.device)) continue;
      for (const e of [l.a, l.b]) {
        const k = `${e.device}|${e.port}`;
        const arr = this.portLinks.get(k) ?? [];
        arr.push(l.id);
        this.portLinks.set(k, arr);
      }
    }
    this.linkStatus = new Map();
    for (const l of topo.links) if (this.devices.has(l.a.device) && this.devices.has(l.b.device)) this.linkStatus.set(l.id, this.computeLinkStatus(l));

    // Yayındaki çerçeveler: kablo kaldırıldıysa/koptuysa kesilir
    for (const tx of this.inflight) {
      const st = this.linkStatus.get(tx.linkId);
      if (!st || !st.up) {
        if (tx.status === 'ok') { tx.status = 'cut'; tx.lossAt = Math.min(0.95, Math.max(0.05, (this.time - tx.start) / (tx.end - tx.start))); }
      }
    }

    // Port durum değişikliklerini cihazlara bildir
    const changed: [string, string, boolean][] = [];
    for (const l of topo.links) {
      const now = this.linkStatus.get(l.id)?.up ?? false;
      const before = oldStatus.get(l.id)?.up ?? false;
      if (now !== before) for (const e of [l.a, l.b]) changed.push([e.device, e.port, now]);
    }
    for (const [lid, st] of oldStatus) {
      if (!this.links.has(lid) && st.up) {
        // silinen bağlantı
        const prev = this.removedLinkEnds.get(lid);
        if (prev) for (const e of prev) changed.push([e.device, e.port, false]);
      }
    }
    this.removedLinkEnds = new Map(topo.links.map((l) => [l.id, [l.a, l.b]]));

    this.recomputeStp();
    for (const [dev, port, up] of changed) this.devices.get(dev)?.onLinkChange(port, up);
    this.bump();
  }
  private removedLinkEnds = new Map<string, LinkEnd[]>();

  computeLinkStatus(l: LinkNode): LinkStatus {
    const da = this.devices.get(l.a.device)!, db = this.devices.get(l.b.device)!;
    const pa = da.portDef(l.a.port), pb = db.portDef(l.b.port);
    const cable = CABLES[l.cable];
    const base: LinkStatus = { up: true, speedMbps: 0, quality: 1, lossExtra: 0, halfDuplex: !!(pa?.halfDuplex || pb?.halfDuplex) };
    if (!pa || !pb) return { ...base, up: false, reason: 'Port bulunamadı' };
    base.speedMbps = Math.min(pa.speed, pb.speed, cable.speedMbps);
    for (const [d, p] of [[da, pa], [db, pb]] as const) {
      const sp = d.iface(p.id)?.speed;
      if (sp && sp !== 'auto') base.speedMbps = Math.min(base.speedMbps, Number(sp));
    }
    if (!l.up) return { ...base, up: false, reason: 'Kablo çıkarıldı (bağlantı kopuk)' };
    if (da.iface(l.a.port)?.enabled === false || db.iface(l.b.port)?.enabled === false) return { ...base, up: false, reason: 'Port yönetimsel olarak kapalı (shutdown)' };

    if (l.cable === 'wireless') {
      const dx = da.node.x - db.node.x, dy = da.node.y - db.node.y;
      const distanceM = Math.hypot(dx, dy) / PX_PER_M;
      const ap = pa.radio === 'sta' ? { d: db, p: pb } : { d: da, p: pa };
      const sta = pa.radio === 'sta' ? { d: da, p: pa } : pb.radio === 'sta' ? { d: db, p: pb } : null;
      const wcfg = ap.d.node.config.wireless;
      let range = wcfg?.rangeM ?? 30;
      if (!sta) range = Math.min(da.node.config.wireless?.rangeM ?? 30, db.node.config.wireless?.rangeM ?? 30) * 1.4;
      const rssi = Math.round(-38 - 26 * Math.log10(Math.max(distanceM, 1)));
      const quality = Math.max(0, Math.min(1, (rssi + 90) / 55));
      const st: LinkStatus = { ...base, rssi, distanceM, quality, speedMbps: Math.max(6, Math.round(base.speedMbps * Math.max(0.1, quality))) };
      if (distanceM > range) return { ...st, up: false, reason: `Kapsama alanı dışında (${distanceM.toFixed(0)} m > ${range} m)` };
      if (sta) {
        const sc = sta.d.iface(sta.p.id) ?? { enabled: true };
        if (!wcfg) return { ...st, up: false, reason: 'Erişim noktası kablosuz yapılandırması yok' };
        if ((sc.ssid ?? '') !== wcfg.ssid) return { ...st, up: false, reason: `SSID eşleşmiyor (istemci: "${sc.ssid ?? ''}", AP: "${wcfg.ssid}")` };
        if ((sc.security ?? 'wpa2') !== wcfg.security) return { ...st, up: false, reason: `Güvenlik türü uyuşmuyor (${(sc.security ?? 'wpa2').toUpperCase()} ≠ ${wcfg.security.toUpperCase()})` };
        if (wcfg.security !== 'open' && (sc.psk ?? '') !== wcfg.psk) return { ...st, up: false, reason: 'Kimlik doğrulama başarısız: parola (PSK) yanlış' };
      } else {
        const ma = da.node.config.wireless?.meshId, mb = db.node.config.wireless?.meshId;
        if (ma !== mb) return { ...st, up: false, reason: `Mesh kimliği farklı (${ma} ≠ ${mb})` };
      }
      return st;
    }

    // Kablolu: uzunluk / zayıflama
    const max = cable.maxLengthM;
    if (l.lengthM > max * 3) return { ...base, up: false, quality: 0, reason: `Sinyal alınamıyor: ${l.lengthM} m, ${cable.tr} için sınır ${max} m` };
    if (l.lengthM > max) {
      const over = (l.lengthM - max) / max;
      return { ...base, quality: Math.max(0.05, 1 - over), lossExtra: Math.min(0.9, 0.25 + over * 0.5), reason: `Zayıflama: ${l.lengthM} m > ${max} m sınırı — çerçeve kayıpları` };
    }
    if (l.cable === 'phone') {
      // DSL senkron hızı mesafeyle düşer (VDSL2 yaklaşık eğri)
      const sync = Math.max(4, Math.round(100 * Math.exp(-l.lengthM / 1200)));
      return { ...base, speedMbps: sync, quality: Math.max(0.2, 1 - l.lengthM / max) };
    }
    if (l.cable === 'cat6' && base.speedMbps > 1000 && l.lengthM > 55) base.speedMbps = 1000;
    base.quality = Math.max(0.3, 1 - (l.lengthM / max) * 0.5);
    return base;
  }

  // ───────────── Sorgular ─────────────
  linksOf(dev: string, port: string): LinkNode[] {
    return (this.portLinks.get(`${dev}|${port}`) ?? []).map((id) => this.links.get(id)!).filter(Boolean);
  }
  upLinksOf(dev: string, port: string): LinkNode[] {
    return this.linksOf(dev, port).filter((l) => this.linkStatus.get(l.id)?.up);
  }
  portUp(dev: string, port: string): boolean {
    return this.upLinksOf(dev, port).length > 0;
  }
  peer(link: LinkNode, dev: string, port: string): LinkEnd {
    return link.a.device === dev && link.a.port === port ? link.b : link.a;
  }
  /** Bir cihazın köprüleme "eklentileri": kablolu port veya çok-noktalı portta bağlantı başına bir giriş */
  attachments(dev: SimDevice, ports?: string[]): string[] {
    const out: string[] = [];
    for (const p of dev.def.ports) {
      if (ports && !ports.includes(p.id)) continue;
      const ups = this.upLinksOf(dev.node.id, p.id);
      if (p.multi) for (const l of ups) out.push(`${p.id}@${l.id}`);
      else if (ups.length) out.push(p.id);
    }
    return out;
  }
  stpState(dev: string, att: string): StpPortState {
    const s = this.stpStates.get(`${dev}|${att}`);
    return s ? s.state : 'forwarding';
  }
  deviceName(id: string) {
    return this.devices.get(id)?.node.name ?? id;
  }
  findDeviceByIp(ip: string): SimDevice | undefined {
    for (const d of this.devices.values()) if (d.ownsIp(ip)) return d;
    return undefined;
  }

  // ───────────── Zamanlayıcı ─────────────
  schedule(delay: number, fn: () => void) {
    this.queue.push({ time: this.time + Math.max(0, delay), seq: this.seq++, fn, flow: this.currentFlow, est: this.currentEst });
  }
  newFlow(): number {
    this.currentFlow = ++this.flowCounter;
    this.currentEst = 0;
    return this.currentFlow;
  }
  /** Simülasyonu `dt` ms ilerletir */
  advance(dt: number) {
    const target = this.time + dt;
    let n = 0;
    while (this.queue.size && this.queue.peek()!.time <= target && n < 20000) {
      const ev = this.queue.pop()!;
      this.time = ev.time;
      this.currentFlow = ev.flow;
      this.currentEst = ev.est;
      ev.fn();
      n++;
    }
    this.time = target;
    this.currentFlow = 0;
    this.currentEst = 0;
    // tamamlanmış kayıp animasyonlarını temizle
    if (this.inflight.length) this.inflight = this.inflight.filter((t) => t.end > this.time - 250 || (t.status === 'ok' && !t.cancelled && t.end >= this.time));
    if (n) this.bump();
  }
  nextEventTime(): number | null {
    return this.queue.size ? this.queue.peek()!.time : null;
  }
  /** Testler için: kuyruk boşalana (veya üst sınıra) kadar çalıştır */
  runUntilIdle(maxMs = 600000) {
    const end = this.time + maxMs;
    while (this.queue.size && this.time < end) {
      const nt = this.queue.peek()!.time;
      this.advance(Math.max(0, Math.min(nt, end) - this.time));
    }
  }
  pendingEvents() { return this.queue.size; }

  // ───────────── İletim ─────────────
  /**
   * Cihaz portundan çerçeve gönderir. Çok-noktalı portta `linkId` verilmezse tüm bağlantılara yayınlanır.
   * Dönüş: başlatılan iletim sayısı.
   */
  send(devId: string, port: string, frame: Frame, linkId?: string): number {
    const dev = this.devices.get(devId);
    if (!dev) return 0;
    let links = this.upLinksOf(devId, port);
    if (linkId) links = links.filter((l) => l.id === linkId);
    if (!links.length) {
      this.trace(devId, `${dev.portDef(port)?.name ?? port}: bağlı/aktif kablo yok — çerçeve gönderilemedi`, 'warn');
      return 0;
    }
    for (const l of links) this.transmit(dev, port, l, links.length > 1 ? cloneFrame(frame) : frame);
    return links.length;
  }

  private transmit(dev: SimDevice, port: string, link: LinkNode, frame: Frame) {
    const st = this.linkStatus.get(link.id)!;
    const to = this.peer(link, dev.node.id, port);
    const cable = CABLES[link.cable];
    const size = frameSize(frame);
    const serUs = (size * 8) / Math.max(st.speedMbps, 0.001); // mikro saniye
    const propUs = link.cable === 'wireless' ? (st.distanceM ?? 0) / 300 : link.lengthM / 200; // ışık hızı ~2e8 m/s bakırda
    const hopEst = serUs / 1000 + propUs / 1000 + link.delayMs + 0.02;
    frame.est = (frame.est ?? this.currentEst) + hopEst;
    const dur = this.hopMs * (CABLE_FACTOR[link.cable] ?? 1) + link.delayMs;
    let status: Transmission['status'] = 'ok';
    let lossAt: number | undefined;
    const lossP = link.lossPct / 100 + st.lossExtra;
    if (lossP > 0 && this.random() < lossP) {
      status = 'lost';
      lossAt = 0.35 + this.random() * 0.4;
    }
    const no = ++this.captureNo;
    const tx: Transmission = {
      id: ++this.txId, frame, linkId: link.id, from: { device: dev.node.id, port }, to,
      start: this.time, end: this.time + dur, status, lossAt, captureNo: no,
    };
    this.inflight.push(tx);
    this.capture.push({
      no, time: this.time, frame: cloneFrame(frame), from: tx.from, to, fromName: dev.node.name, toName: this.deviceName(to.device),
      fromPort: dev.portDef(port)?.name ?? port, toPort: this.devices.get(to.device)?.portDef(to.port)?.name ?? to.port,
      linkId: link.id, cable: cable.tr, status, estMs: frame.est, serializationUs: serUs,
      note: status === 'lost' ? (st.lossExtra > 0 ? 'Sinyal zayıflaması nedeniyle kayıp' : 'Bağlantı paket kaybı (benzetim)') : undefined,
    });
    if (this.capture.length > this.captureLimit) this.capture.splice(0, this.capture.length - this.captureLimit);
    this.portActivity.set(`${dev.node.id}|${port}`, this.time);
    dev.countTx(port);
    if (status === 'lost') {
      this.trace(dev.node.id, `Çerçeve ${cable.tr} hattında kayboldu${st.lossExtra > 0 ? ' (zayıflama)' : ''}`, 'warn');
    }
    this.queue.push({
      time: tx.end, seq: this.seq++, flow: frame.flow, est: frame.est,
      fn: () => this.deliver(tx),
    });
  }

  private deliver(tx: Transmission) {
    if (tx.cancelled || tx.status !== 'ok') return;
    const st = this.linkStatus.get(tx.linkId);
    if (!st || !st.up) { tx.status = 'cut'; return; }
    const dev = this.devices.get(tx.to.device);
    this.inflight = this.inflight.filter((t) => t !== tx);
    if (!dev) return;
    this.portActivity.set(`${tx.to.device}|${tx.to.port}`, this.time);
    this.currentFlow = tx.frame.flow;
    this.currentEst = tx.frame.est ?? 0;
    dev.countRx(tx.to.port);
    dev.receive(tx.to.port, tx.frame, tx.linkId);
  }

  /** Hub çarpışması gibi durumlarda yayındaki iletimleri iptal eder */
  cancelTransmissions(pred: (t: Transmission) => boolean, status: Transmission['status']) {
    for (const t of this.inflight) {
      if (pred(t) && t.status === 'ok') {
        t.status = status;
        t.cancelled = true;
        t.lossAt = Math.min(0.9, Math.max(0.1, (this.time - t.start) / (t.end - t.start) + 0.05));
        const rec = this.capture.find((c) => c.no === t.captureNo);
        if (rec) { rec.status = status; rec.note = 'Çarpışma (collision) — çerçeve bozuldu'; }
      }
    }
  }

  // ───────────── Günlük / uyarı ─────────────
  trace(deviceId: string, text: string, level: LogLevel = 'info', layer?: number) {
    const ev: TraceEvent = { id: ++this.eventId, time: this.time, flow: this.currentFlow, deviceId, deviceName: this.deviceName(deviceId), text, level, layer };
    this.events.push(ev);
    if (this.events.length > 6000) this.events.splice(0, this.events.length - 6000);
    this.devices.get(deviceId)?.pushLog(ev);
  }
  alert(key: string, level: LogLevel, text: string, deviceIds: string[]) {
    this.alerts.set(key, { key, level, text, deviceIds, time: this.time });
    this.bump();
  }
  clearAlert(key: string) {
    if (this.alerts.delete(key)) this.bump();
  }
  achieve(key: string) {
    this.achievements.add(key);
  }
  clearCapture() {
    this.capture = [];
    this.events = [];
    this.bump();
  }
  /** Tüm dinamik durumu (tablolar, kuyruk) sıfırlar; topoloji korunur */
  resetState(topo: Topology) {
    this.queue.clear();
    this.inflight = [];
    this.capture = [];
    this.events = [];
    this.alerts.clear();
    this.achievements.clear();
    this.devices.clear();
    this.linkStatus.clear();
    this.stpStates.clear();
    this.time = 0;
    this.load(topo);
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  // ───────────── STP ─────────────
  forwardDelay = 1500; // gerçekte 15 s; eğitim için kısaltılmış
  recomputeStp() {
    const res = computeStp(this);
    const gen = ++this.stpGen;
    const prevRoles = new Map<string, string>();
    for (const [k, v] of this.stp.ports) prevRoles.set(k, v.role);
    let roleChanged = false;
    const nextStates = new Map<string, { state: StpPortState; gen: number }>();
    for (const [key, info] of res.ports) {
      const prev = this.stpStates.get(key);
      if (prevRoles.get(key) !== info.role) roleChanged = true;
      if (info.role === 'alternate') {
        nextStates.set(key, { state: 'blocking', gen });
      } else if (info.edge) {
        nextStates.set(key, { state: 'forwarding', gen });
      } else if (prev && prev.state === 'forwarding' && prevRoles.get(key) === info.role) {
        nextStates.set(key, prev);
      } else if (prev && (prev.state === 'listening' || prev.state === 'learning')) {
        nextStates.set(key, prev); // geçiş sürüyor
      } else {
        nextStates.set(key, { state: 'listening', gen });
        const [dev, att] = key.split('|');
        this.schedule(this.forwardDelay, () => this.stpAdvance(key, gen, 'learning', dev, att));
      }
    }
    this.stpStates = nextStates;
    this.stp = res;
    if (roleChanged) for (const d of this.devices.values()) if (d.def.stp) d.flushL2?.('STP topoloji değişikliği');
  }
  private stpAdvance(key: string, gen: number, to: StpPortState, dev: string, att: string) {
    const s = this.stpStates.get(key);
    if (!s || s.gen !== gen) return;
    s.state = to;
    this.trace(dev, `STP: ${att} portu ${to === 'learning' ? 'öğrenme (learning)' : 'iletim (forwarding)'} durumuna geçti`, 'info', 2);
    if (to === 'learning') this.schedule(this.forwardDelay, () => this.stpAdvance(key, gen, 'forwarding', dev, att));
    this.bump();
  }
}

export function portDefOf(node: DeviceNode, port: string): PortDef | undefined {
  return DEVICES[node.type].ports.find((p) => p.id === port);
}

declare module './types' {
  interface Frame {
    /** Gerçek dünyada tahmini birikmiş gecikme (ms) */
    est?: number;
    /** Hub çarpışmasında yeniden deneme sayısı */
    collisions?: number;
  }
}
