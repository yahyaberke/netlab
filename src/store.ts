import { create } from 'zustand';
import { CABLES, DEVICES, PX_PER_M, bestCableFor, checkLinkCompat, createDeviceNode, getPort, newMacBase } from './sim/catalog';
import { Network } from './sim/engine';
import { L3Device } from './sim/devices/l3';
import { SCENARIOS } from './sim/scenarios';
import type { CableType, DeviceNode, DeviceType, LinkEnd, LinkNode, Topology } from './sim/types';
import { persist } from './persist';

export const net = new Network((Date.now() & 0xffff) + 1);

export type Tool = { kind: 'select' } | { kind: 'cable'; cable: CableType | 'auto' } | { kind: 'pdu' };
export interface Win { id: string; kind: 'config' | 'terminal'; deviceId: string; x: number; y: number; z: number }
export type DockTab = 'analyzer' | 'journey' | 'osi' | 'events' | 'issues' | 'traffic' | 'protocols';

interface State {
  topo: Topology;
  past: Topology[];
  future: Topology[];
  sel: { devices: string[]; links: string[] };
  tool: Tool;
  pending: LinkEnd | null;
  pduSrc: string | null;
  view: { x: number; y: number; k: number };
  running: boolean;
  speed: number;
  stepTarget: number | null;
  selectedCap: number | null;
  windows: Win[];
  edu: DeviceType | null;
  modal: null | 'scenarios' | 'projects' | 'help';
  dockTab: DockTab;
  dockOpen: boolean;
  dockH: number;
  scenarioId: string | null;
  showCoverage: boolean;
  showIps: boolean;
  projectId: string | null;
  toast: { id: number; text: string; level: 'info' | 'warn' | 'error' } | null;
  fitRequest: number;
  portPicker: { device: string; x: number; y: number } | null;

  commit: (fn: (d: Topology) => void, history?: boolean) => void;
  beginGesture: () => void;
  undo: () => void;
  redo: () => void;
  loadTopology: (t: Topology, opts?: { keepHistory?: boolean; projectId?: string | null }) => void;
  addDevice: (type: DeviceType, x: number, y: number) => string;
  connect: (a: LinkEnd, b: LinkEnd, cable: CableType | 'auto') => string | null;
  deleteSelection: () => void;
  duplicateSelection: () => void;
  rotateSelection: () => void;
  groupSelection: () => void;
  ungroup: (id: string) => void;
  select: (devices: string[], links?: string[], additive?: boolean) => void;
  setTool: (t: Tool) => void;
  openWindow: (kind: Win['kind'], deviceId: string) => void;
  closeWindow: (id: string) => void;
  focusWindow: (id: string) => void;
  moveWindow: (id: string, x: number, y: number) => void;
  notify: (text: string, level?: 'info' | 'warn' | 'error') => void;
  loadScenario: (id: string) => void;
  resetSim: () => void;
  set: (p: Partial<State>) => void;
}

const PREFIX: Record<DeviceType, string> = {
  router: 'Router', hub: 'Hub', repeater: 'Repeater', brouter: 'Brouter', 'wireless-modem': 'Modem-WiFi', 'access-point': 'AP',
  modem: 'Modem', gateway: 'Gateway', bridge: 'Bridge', switch: 'Switch', onu: 'ONU', 'wifi-extender': 'Extender', 'mesh-node': 'Mesh',
  ont: 'ONT', 'vpn-router': 'VPN', 'wireless-router': 'WiFi-Router', wap: 'WAP', olt: 'OLT', dslam: 'DSLAM', cmts: 'CMTS',
  pc: 'PC', laptop: 'Laptop', server: 'Sunucu', printer: 'Yazıcı', smartphone: 'Telefon', tablet: 'Tablet', 'ip-camera': 'Kamera', 'voip-phone': 'IP-Tel', iot: 'IoT',
};

const emptyTopo = (): Topology => ({ version: 1, name: 'Adsız laboratuvar', devices: [], links: [], groups: [] });
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function uniqueName(t: Topology, type: DeviceType) {
  const p = PREFIX[type];
  let n = 1;
  const names = new Set(t.devices.map((d) => d.name));
  while (names.has(`${p}${n}`)) n++;
  return `${p}${n}`;
}

/** Wi-Fi istemcisini AP'nin SSID/parola/güvenlik ayarıyla eşler */
function syncWireless(d: Topology, l: LinkNode) {
  if (l.cable !== 'wireless') return;
  const na = d.devices.find((x) => x.id === l.a.device)!, nb = d.devices.find((x) => x.id === l.b.device)!;
  const pa = getPort(na.type, l.a.port)!, pb = getPort(nb.type, l.b.port)!;
  const sta = pa.radio === 'sta' ? { n: na, p: l.a.port } : pb.radio === 'sta' ? { n: nb, p: l.b.port } : null;
  const ap = pa.radio === 'sta' ? nb : na;
  if (sta && ap.config.wireless) {
    const w = ap.config.wireless;
    sta.n.ifaces[sta.p] = { ...sta.n.ifaces[sta.p], ssid: w.ssid, psk: w.psk, security: w.security };
  }
}

/** Menzildeki mesh düğümleri arasında omurga bağlantılarını kurar */
export function autoMesh(d: Topology): number {
  const mesh = d.devices.filter((x) => x.type === 'mesh-node');
  let added = 0;
  for (let i = 0; i < mesh.length; i++) for (let j = i + 1; j < mesh.length; j++) {
    const a = mesh[i], b = mesh[j];
    if (a.config.wireless?.meshId !== b.config.wireless?.meshId) continue;
    const range = Math.min(a.config.wireless?.rangeM ?? 30, b.config.wireless?.rangeM ?? 30) * 1.4;
    if (Math.hypot(a.x - b.x, a.y - b.y) / PX_PER_M > range) continue;
    const exists = d.links.some((l) => l.cable === 'wireless' && ((l.a.device === a.id && l.b.device === b.id) || (l.a.device === b.id && l.b.device === a.id)) && l.a.port === 'mesh0');
    if (exists) continue;
    d.links.push({ id: uid('l'), a: { device: a.id, port: 'mesh0' }, b: { device: b.id, port: 'mesh0' }, cable: 'wireless', lengthM: 0, lossPct: 0, delayMs: 0, up: true, auto: true });
    added++;
  }
  return added;
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleAutosave() {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const s = useStore.getState();
    persist.saveAuto(s.topo, s.projectId).catch(() => {});
  }, 700);
}

export const useStore = create<State>((set, get) => ({
  topo: emptyTopo(),
  past: [],
  future: [],
  sel: { devices: [], links: [] },
  tool: { kind: 'select' },
  pending: null,
  pduSrc: null,
  view: { x: 0, y: 0, k: 1 },
  running: true,
  speed: 1,
  stepTarget: null,
  selectedCap: null,
  windows: [],
  edu: null,
  modal: null,
  dockTab: 'analyzer',
  dockOpen: true,
  dockH: 270,
  scenarioId: null,
  showCoverage: true,
  showIps: true,
  projectId: null,
  toast: null,
  fitRequest: 0,
  portPicker: null,

  set: (p) => set(p),

  commit: (fn, history = true) => {
    const s = get();
    const draft = structuredClone(s.topo);
    fn(draft);
    if (history) set({ past: [...s.past.slice(-99), s.topo], future: [] });
    set({ topo: draft });
    net.load(draft);
    scheduleAutosave();
  },
  beginGesture: () => {
    const s = get();
    set({ past: [...s.past.slice(-99), s.topo], future: [] });
  },
  undo: () => {
    const s = get();
    const prev = s.past[s.past.length - 1];
    if (!prev) return;
    set({ topo: prev, past: s.past.slice(0, -1), future: [s.topo, ...s.future].slice(0, 100) });
    net.load(prev);
    get().select(get().sel.devices.filter((id) => prev.devices.some((d) => d.id === id)));
    scheduleAutosave();
  },
  redo: () => {
    const s = get();
    const next = s.future[0];
    if (!next) return;
    set({ topo: next, future: s.future.slice(1), past: [...s.past, s.topo] });
    net.load(next);
    scheduleAutosave();
  },
  loadTopology: (t, opts = {}) => {
    const s = get();
    const topo = structuredClone(t);
    set({
      topo, past: opts.keepHistory ? [...s.past, s.topo] : [], future: [],
      sel: { devices: [], links: [] }, windows: [], selectedCap: null, pending: null,
      projectId: opts.projectId === undefined ? s.projectId : opts.projectId,
      fitRequest: s.fitRequest + 1,
    });
    net.resetState(topo);
    scheduleAutosave();
  },

  addDevice: (type, x, y) => {
    const id = uid('d');
    get().commit((d) => {
      const node = createDeviceNode(type, id, uniqueName(d, type), Math.round(x), Math.round(y));
      d.devices.push(node);
      if (type === 'mesh-node') {
        const n = autoMesh(d);
        if (n) setTimeout(() => get().notify(`${n} mesh omurga bağlantısı otomatik kuruldu`), 0);
      }
    });
    set({ sel: { devices: [id], links: [] } });
    return id;
  },

  connect: (a, b, cable) => {
    const t = get().topo;
    if (a.device === b.device) return 'Bir cihaz kendisine bağlanamaz';
    const na = t.devices.find((x) => x.id === a.device), nb = t.devices.find((x) => x.id === b.device);
    if (!na || !nb) return 'Cihaz bulunamadı';
    const pa = getPort(na.type, a.port), pb = getPort(nb.type, b.port);
    if (!pa || !pb) return 'Port bulunamadı';
    const c = cable === 'auto' ? bestCableFor(pa, pb) : cable;
    if (!c) return `${pa.name} ile ${pb.name} arasında uygun kablo türü yok (ortamlar farklı)`;
    const err = checkLinkCompat(c, { def: pa, type: na.type }, { def: pb, type: nb.type });
    if (err) return err;
    for (const [n, p] of [[na, pa], [nb, pb]] as const) {
      if (!p.multi && t.links.some((l) => (l.a.device === n.id && l.a.port === p.id) || (l.b.device === n.id && l.b.port === p.id))) return `${n.name} ${p.name} portu zaten kullanımda`;
    }
    if (t.links.some((l) => (l.a.device === a.device && l.a.port === a.port && l.b.device === b.device && l.b.port === b.port) || (l.b.device === a.device && l.b.port === a.port && l.a.device === b.device && l.a.port === b.port))) return 'Bu bağlantı zaten var';
    const id = uid('l');
    get().commit((d) => {
      const link: LinkNode = { id, a, b, cable: c, lengthM: CABLES[c].defaultLength, lossPct: 0, delayMs: 0, up: true };
      d.links.push(link);
      syncWireless(d, link);
    });
    set({ sel: { devices: [], links: [id] } });
    return null;
  },

  deleteSelection: () => {
    const { sel } = get();
    if (!sel.devices.length && !sel.links.length) return;
    get().commit((d) => {
      const ds = new Set(sel.devices), ls = new Set(sel.links);
      d.devices = d.devices.filter((x) => !ds.has(x.id));
      d.links = d.links.filter((l) => !ls.has(l.id) && !ds.has(l.a.device) && !ds.has(l.b.device));
      d.groups = d.groups.map((g) => ({ ...g, members: g.members.filter((m) => !ds.has(m)) })).filter((g) => g.members.length > 0);
    });
    set({ sel: { devices: [], links: [] }, windows: get().windows.filter((w) => !sel.devices.includes(w.deviceId)) });
  },

  duplicateSelection: () => {
    const { sel, topo } = get();
    if (!sel.devices.length) return;
    const map = new Map<string, string>();
    get().commit((d) => {
      for (const id of sel.devices) {
        const src = topo.devices.find((x) => x.id === id);
        if (!src) continue;
        const nid = uid('d');
        map.set(id, nid);
        const copy: DeviceNode = { ...structuredClone(src), id: nid, name: uniqueName(d, src.type), x: src.x + 60, y: src.y + 60, macBase: newMacBase() };
        // IP çakışmasını önlemek için statik IP'leri temizle
        for (const k of Object.keys(copy.ifaces)) if (copy.ifaces[k].addressing !== 'dhcp' && DEVICES[copy.type].kind === 'host') { copy.ifaces[k].ip = undefined; }
        copy.config.hostname = copy.name;
        d.devices.push(copy);
      }
      for (const l of topo.links) {
        const na = map.get(l.a.device), nb = map.get(l.b.device);
        if (na && nb) d.links.push({ ...structuredClone(l), id: uid('l'), a: { ...l.a, device: na }, b: { ...l.b, device: nb } });
      }
    });
    set({ sel: { devices: [...map.values()], links: [] } });
    get().notify(`${map.size} cihaz çoğaltıldı (uç cihazların statik IP’leri temizlendi)`);
  },

  rotateSelection: () => {
    const { sel } = get();
    if (!sel.devices.length) return;
    get().commit((d) => {
      for (const n of d.devices) if (sel.devices.includes(n.id)) n.rotation = ((n.rotation + 90) % 360) as DeviceNode['rotation'];
    });
  },

  groupSelection: () => {
    const { sel } = get();
    if (sel.devices.length < 2) { get().notify('Gruplamak için en az iki cihaz seçin', 'warn'); return; }
    const colors = ['#35d0a4', '#4ea4ff', '#ffb547', '#c38cff', '#ff7a90'];
    get().commit((d) => {
      d.groups = d.groups.map((g) => ({ ...g, members: g.members.filter((m) => !sel.devices.includes(m)) })).filter((g) => g.members.length > 0);
      d.groups.push({ id: uid('g'), name: `Grup ${d.groups.length + 1}`, color: colors[d.groups.length % colors.length], members: [...sel.devices] });
    });
  },
  ungroup: (id) => get().commit((d) => { d.groups = d.groups.filter((g) => g.id !== id); }),

  select: (devices, links = [], additive = false) => {
    const s = get().sel;
    if (additive) {
      const dv = new Set(s.devices), lk = new Set(s.links);
      devices.forEach((x) => (dv.has(x) ? dv.delete(x) : dv.add(x)));
      links.forEach((x) => (lk.has(x) ? lk.delete(x) : lk.add(x)));
      set({ sel: { devices: [...dv], links: [...lk] } });
    } else set({ sel: { devices, links } });
  },
  setTool: (t) => set({ tool: t, pending: null, pduSrc: null, portPicker: null }),

  openWindow: (kind, deviceId) => {
    const ws = get().windows;
    const z = Math.max(10, ...ws.map((w) => w.z)) + 1;
    const ex = ws.find((w) => w.kind === kind && w.deviceId === deviceId);
    if (ex) { set({ windows: ws.map((w) => (w === ex ? { ...w, z } : w)) }); return; }
    const off = ws.length * 26;
    const id = uid('w');
    set({ windows: [...ws, { id, kind, deviceId, x: (kind === 'terminal' ? 380 : 330) + off, y: 90 + off, z }] });
  },
  closeWindow: (id) => set({ windows: get().windows.filter((w) => w.id !== id) }),
  focusWindow: (id) => {
    const ws = get().windows;
    const z = Math.max(10, ...ws.map((w) => w.z)) + 1;
    set({ windows: ws.map((w) => (w.id === id ? { ...w, z } : w)) });
  },
  moveWindow: (id, x, y) => set({ windows: get().windows.map((w) => (w.id === id ? { ...w, x, y } : w)) }),

  notify: (text, level = 'info') => set({ toast: { id: Date.now(), text, level } }),

  loadScenario: (id) => {
    const sc = SCENARIOS.find((s) => s.id === id);
    if (!sc) return;
    const t = sc.build();
    t.name = sc.title;
    get().loadTopology(t, { keepHistory: true, projectId: null });
    set({ scenarioId: id, modal: null, edu: null, running: true });
    get().notify(`Senaryo yüklendi: ${sc.title} (Ctrl+Z ile önceki laboratuvara dönebilirsiniz)`);
  },

  resetSim: () => {
    net.resetState(get().topo);
    set({ selectedCap: null });
    get().notify('Simülasyon durumu sıfırlandı (ARP/MAC tabloları, kayıtlar temizlendi)');
  },
}));

/** Bir cihazdan gösterilecek birincil IP */
export function deviceIp(id: string): string | undefined {
  const d = net.devices.get(id);
  return d instanceof L3Device ? d.primaryIp() : undefined;
}

export function runDemo(actions: { from: string; kind: string; target?: string; delay?: number }[]) {
  const t = useStore.getState().topo;
  for (const a of actions) {
    const dev = t.devices.find((d) => d.name === a.from);
    if (!dev) continue;
    setTimeout(() => {
      const sim = net.devices.get(dev.id);
      if (!(sim instanceof L3Device)) return;
      if (a.kind === 'ping' && a.target) sim.ping(a.target, 2, () => {});
      if (a.kind === 'http' && a.target) sim.tcpRequest(a.target, 80, { kind: 'HTTP', text: `GET / HTTP/1.1  Host: ${a.target}` }, () => {});
      if (a.kind === 'tracert' && a.target) sim.traceroute(a.target, () => {});
    }, (a.delay ?? 0) + 600);
  }
}

export { emptyTopo, uid };
