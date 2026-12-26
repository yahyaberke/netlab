// Cihaz ve kablo kataloğu: portlar, teknik özellikler, varsayılan yapılandırma.
import type { CableType, DeviceConfig, DeviceNode, DeviceType, IfaceConfig, Media, RadioRole } from './types';

export type DeviceKind =
  | 'host' | 'router' | 'switch' | 'hub' | 'repeater' | 'bridge' | 'brouter'
  | 'ap' | 'extender' | 'mesh' | 'converter';

export type Side = 'top' | 'bottom' | 'left' | 'right';

export interface PortDef {
  id: string;
  name: string;
  media: Media;
  radio?: RadioRole;
  /** Noktadan-çok-noktaya port (radyo AP/mesh, PON, HFC koaks) — birden çok bağlantı alabilir */
  multi?: boolean;
  speed: number; // Mbps
  poe?: 'pse' | 'pd';
  fiberMode?: 'sm' | 'mm' | 'any';
  role?: 'wan' | 'lan' | 'uplink' | 'mgmt';
  x: number;
  y: number;
  side: Side;
  halfDuplex?: boolean;
}

export interface BridgeGroupDef {
  id: string; // L3 arayüz kimliği, ör. "br-lan"
  name: string;
  members: string[];
}

export interface DeviceDef {
  type: DeviceType;
  tr: string;
  en: string;
  category: 'core' | 'wireless' | 'access' | 'isp' | 'end';
  kind: DeviceKind;
  osi: number; // en yüksek çalışma katmanı
  w: number;
  h: number;
  ports: PortDef[];
  bridgeGroups?: BridgeGroupDef[];
  model: string;
  summary: string;
  defaults: () => { config: DeviceConfig; ifaces?: Record<string, Partial<IfaceConfig>> };
  /** STP köprüsü mü (switch, bridge, mesh) */
  stp?: boolean;
  /** Fiziksel katman şeffaf cihaz (STP segment hesabında geçirgen) */
  l1?: boolean;
}

const row = (
  prefix: string,
  idPrefix: string,
  from: number,
  count: number,
  x0: number,
  y: number,
  dx: number,
  media: Media,
  speed: number,
  side: Side,
  extra: Partial<PortDef> = {},
): PortDef[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${idPrefix}${from + i}`,
    name: `${prefix}${from + i}`,
    media,
    speed,
    x: x0 + i * dx,
    y,
    side,
    ...extra,
  }));

const MFR = 'NetLab Systems (kurgusal)';

const wireless = (ssid: string, extra: Partial<DeviceConfig['wireless']> = {}) => ({
  ssid,
  security: 'wpa2' as const,
  psk: 'netlab1234',
  channel: 6,
  band: '2.4' as const,
  rangeM: 35,
  ...extra,
});

function switchPorts(): PortDef[] {
  const ports: PortDef[] = [];
  for (let i = 0; i < 24; i++) {
    const col = Math.floor(i / 2);
    const top = i % 2 === 0;
    ports.push({
      id: `gi1/0/${i + 1}`,
      name: `Gi1/0/${i + 1}`,
      media: 'copper',
      speed: 1000,
      poe: 'pse',
      x: 58 + col * 14 + Math.floor(col / 6) * 6,
      y: top ? 27 : 45,
      side: top ? 'top' : 'bottom',
    });
  }
  ports.push({ id: 'te1/1/1', name: 'Te1/1/1', media: 'fiber', fiberMode: 'any', speed: 10000, x: 248, y: 30, side: 'right', role: 'uplink' });
  ports.push({ id: 'te1/1/2', name: 'Te1/1/2', media: 'fiber', fiberMode: 'any', speed: 10000, x: 248, y: 46, side: 'right', role: 'uplink' });
  return ports;
}

export const DEVICES: Record<DeviceType, DeviceDef> = {
  // ─────────────── Temel ağ cihazları ───────────────
  router: {
    type: 'router', tr: 'Yönlendirici', en: 'Router', category: 'core', kind: 'router', osi: 3,
    w: 210, h: 62, model: 'NL-R4300',
    summary: 'Farklı IP ağları arasında paketleri yönlendirme tablosuna göre iletir.',
    ports: [
      ...row('Gi0/', 'gi0/', 0, 3, 72, 40, 20, 'copper', 1000, 'bottom'),
      { id: 'gi0/3', name: 'Gi0/3', media: 'fiber', fiberMode: 'any', speed: 1000, x: 136, y: 40, side: 'bottom' },
      ...row('Se0/0/', 'se0/0/', 0, 2, 164, 40, 22, 'serial', 2, 'bottom'),
    ],
    defaults: () => ({ config: { routes: [], natEnabled: false, firewall: [], firewallDefault: 'permit', dns: '' } }),
  },
  hub: {
    type: 'hub', tr: 'Dağıtıcı (Hub)', en: 'Hub', category: 'core', kind: 'hub', osi: 1, l1: true,
    w: 170, h: 48, model: 'NL-H8',
    summary: 'Bir porttan gelen sinyali diğer tüm portlara kopyalar; tek çarpışma alanıdır.',
    ports: row('Port ', 'p', 1, 8, 36, 30, 16, 'copper', 100, 'bottom', { halfDuplex: true }),
    defaults: () => ({ config: { hubCollisions: true } }),
  },
  repeater: {
    type: 'repeater', tr: 'Tekrarlayıcı', en: 'Repeater', category: 'core', kind: 'repeater', osi: 1, l1: true,
    w: 96, h: 44, model: 'NL-RP2',
    summary: 'Zayıflayan sinyali yeniden üreterek kablo mesafesini uzatır.',
    ports: [
      { id: 'in', name: 'Port A', media: 'copper', speed: 100, x: 16, y: 26, side: 'left' },
      { id: 'out', name: 'Port B', media: 'copper', speed: 100, x: 80, y: 26, side: 'right' },
    ],
    defaults: () => ({ config: {} }),
  },
  brouter: {
    type: 'brouter', tr: 'Köprü-Yönlendirici', en: 'Brouter', category: 'core', kind: 'brouter', osi: 3,
    w: 150, h: 54, model: 'NL-BR3',
    summary: 'Yönlendirilebilir (IP) trafiği yönlendirir, diğer trafiği köprüler.',
    ports: row('eth', 'eth', 0, 3, 70, 34, 24, 'copper', 1000, 'bottom'),
    defaults: () => ({ config: { routes: [] } }),
  },
  bridge: {
    type: 'bridge', tr: 'Köprü', en: 'Bridge', category: 'core', kind: 'bridge', osi: 2, stp: true,
    w: 120, h: 48, model: 'NL-B2',
    summary: 'İki LAN segmentini MAC adreslerine göre filtreleyerek birleştirir.',
    ports: [
      { id: 'p1', name: 'Segment A', media: 'copper', speed: 100, x: 16, y: 28, side: 'left' },
      { id: 'p2', name: 'Segment B', media: 'copper', speed: 100, x: 104, y: 28, side: 'right' },
    ],
    defaults: () => ({ config: { stp: { enabled: true, priority: 32768 } } }),
  },
  switch: {
    type: 'switch', tr: 'Anahtar', en: 'Switch', category: 'core', kind: 'switch', osi: 2, stp: true,
    w: 264, h: 70, model: 'NL-S2400P',
    summary: 'MAC adresi tablosuyla çerçeveleri yalnızca hedef porta iletir; VLAN ve STP destekler.',
    ports: switchPorts(),
    defaults: () => ({
      config: { vlans: [{ id: 1, name: 'default' }], stp: { enabled: true, priority: 32768 }, poeBudgetW: 370 },
    }),
  },
  gateway: {
    type: 'gateway', tr: 'Ağ Geçidi', en: 'Gateway', category: 'core', kind: 'router', osi: 3,
    w: 170, h: 60, model: 'NL-GW200',
    summary: 'Farklı protokol ve ağ yapıları arasında (ör. Ethernet ↔ seri/PPP) geçiş sağlar.',
    ports: [
      { id: 'eth0', name: 'eth0 (LAN)', media: 'copper', speed: 1000, x: 66, y: 40, side: 'bottom', role: 'lan' },
      { id: 'eth1', name: 'eth1', media: 'copper', speed: 1000, x: 88, y: 40, side: 'bottom' },
      { id: 'fib0', name: 'fib0', media: 'fiber', fiberMode: 'any', speed: 1000, x: 112, y: 40, side: 'bottom' },
      { id: 'ser0', name: 'ser0 (WAN)', media: 'serial', speed: 2, x: 140, y: 40, side: 'bottom', role: 'wan' },
    ],
    defaults: () => ({ config: { routes: [], natEnabled: false, firewall: [], firewallDefault: 'permit' } }),
  },
  'vpn-router': {
    type: 'vpn-router', tr: 'VPN Yönlendirici', en: 'VPN Router', category: 'core', kind: 'router', osi: 3,
    w: 200, h: 60, model: 'NL-VPN500',
    summary: 'Siteler arası IPsec tüneli ile özel ağları internet üzerinden şifreli bağlar.',
    ports: [
      { id: 'wan', name: 'WAN', media: 'copper', speed: 1000, x: 64, y: 40, side: 'bottom', role: 'wan' },
      ...row('LAN', 'lan', 1, 4, 96, 40, 18, 'copper', 1000, 'bottom', { role: 'lan' }),
    ],
    bridgeGroups: [{ id: 'br-lan', name: 'LAN (br0)', members: ['lan1', 'lan2', 'lan3', 'lan4'] }],
    defaults: () => ({
      config: {
        routes: [], natEnabled: true, firewall: [], firewallDefault: 'permit',
        vpn: { enabled: false, peerIp: '', localNet: '', remoteNet: '', psk: 'tunel-anahtari' },
      },
      ifaces: { wan: { nat: 'outside' }, 'br-lan': { nat: 'inside' } },
    }),
  },

  // ─────────────── Kablosuz ───────────────
  'access-point': {
    type: 'access-point', tr: 'Erişim Noktası', en: 'Access Point', category: 'wireless', kind: 'ap', osi: 2,
    w: 96, h: 70, model: 'NL-AP6',
    summary: 'Kablosuz istemcileri kablolu ağa köprüler.',
    ports: [
      { id: 'eth0', name: 'eth0 (PoE)', media: 'copper', speed: 1000, poe: 'pd', x: 48, y: 62, side: 'bottom', role: 'uplink' },
      { id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'ap', multi: true, speed: 600, x: 48, y: 14, side: 'top' },
    ],
    defaults: () => ({ config: { wireless: wireless('NetLab-WiFi') } }),
  },
  wap: {
    type: 'wap', tr: 'Kablosuz Erişim Noktası (Kurumsal)', en: 'Wireless Access Point', category: 'wireless', kind: 'ap', osi: 2,
    w: 92, h: 92, model: 'NL-WAP7E',
    summary: 'Tavan tipi kurumsal AP; SSID’yi bir VLAN’a eşleyebilir, PoE ile beslenir.',
    ports: [
      { id: 'eth0', name: 'eth0 (PoE)', media: 'copper', speed: 2500, poe: 'pd', x: 46, y: 84, side: 'bottom', role: 'uplink' },
      { id: 'radio0', name: 'radio0', media: 'radio', radio: 'ap', multi: true, speed: 1200, x: 46, y: 10, side: 'top' },
    ],
    defaults: () => ({ config: { wireless: wireless('NetLab-Kurumsal', { band: '5', channel: 36, rangeM: 40, security: 'wpa3' }) } }),
  },
  'wireless-router': {
    type: 'wireless-router', tr: 'Kablosuz Yönlendirici', en: 'Wireless Router', category: 'wireless', kind: 'router', osi: 3,
    w: 170, h: 70, model: 'NL-WR1800',
    summary: 'Yönlendirici, anahtar ve erişim noktasını tek kutuda birleştirir; NAT ve DHCP sunar.',
    ports: [
      { id: 'wan', name: 'WAN', media: 'copper', speed: 1000, x: 44, y: 52, side: 'bottom', role: 'wan' },
      ...row('LAN', 'lan', 1, 4, 74, 52, 18, 'copper', 1000, 'bottom', { role: 'lan' }),
      { id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'ap', multi: true, speed: 867, x: 85, y: 8, side: 'top' },
    ],
    bridgeGroups: [{ id: 'br-lan', name: 'LAN (br0)', members: ['lan1', 'lan2', 'lan3', 'lan4', 'wlan0'] }],
    defaults: () => ({
      config: { routes: [], natEnabled: true, firewall: [], firewallDefault: 'permit', wireless: wireless('NetLab-Ev') },
      ifaces: {
        wan: { nat: 'outside', addressing: 'dhcp' },
        'br-lan': {
          ip: '192.168.1.1', mask: '255.255.255.0', nat: 'inside',
          dhcpPool: { enabled: true, start: '192.168.1.100', end: '192.168.1.150', mask: '255.255.255.0', gateway: '192.168.1.1', dns: '192.168.1.1', leaseSec: 86400 },
        },
      },
    }),
  },
  'wireless-modem': {
    type: 'wireless-modem', tr: 'Kablosuz Modem', en: 'Wireless Modem', category: 'wireless', kind: 'router', osi: 3,
    w: 170, h: 74, model: 'NL-WM2200 VDSL',
    summary: 'DSL modem, yönlendirici ve Wi-Fi erişim noktası bir arada (ev tipi modem-router).',
    ports: [
      { id: 'dsl', name: 'DSL', media: 'dsl', speed: 100, x: 40, y: 56, side: 'bottom', role: 'wan' },
      ...row('LAN', 'lan', 1, 4, 72, 56, 18, 'copper', 1000, 'bottom', { role: 'lan' }),
      { id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'ap', multi: true, speed: 867, x: 85, y: 8, side: 'top' },
    ],
    bridgeGroups: [{ id: 'br-lan', name: 'LAN (br0)', members: ['lan1', 'lan2', 'lan3', 'lan4', 'wlan0'] }],
    defaults: () => ({
      config: { routes: [], natEnabled: true, firewall: [], firewallDefault: 'permit', wireless: wireless('NetLab-Modem') },
      ifaces: {
        dsl: { nat: 'outside', addressing: 'dhcp' },
        'br-lan': {
          ip: '192.168.0.1', mask: '255.255.255.0', nat: 'inside',
          dhcpPool: { enabled: true, start: '192.168.0.10', end: '192.168.0.60', mask: '255.255.255.0', gateway: '192.168.0.1', dns: '192.168.0.1', leaseSec: 86400 },
        },
      },
    }),
  },
  'wifi-extender': {
    type: 'wifi-extender', tr: 'Wi-Fi Menzil Genişletici', en: 'Wi-Fi Extender', category: 'wireless', kind: 'extender', osi: 2,
    w: 70, h: 88, model: 'NL-EX300',
    summary: 'Mevcut kablosuz ağa istemci olarak bağlanır ve sinyali yeniden yayınlar.',
    ports: [
      { id: 'uplink', name: 'uplink (istemci)', media: 'radio', radio: 'sta', speed: 300, x: 20, y: 10, side: 'top' },
      { id: 'wlan0', name: 'wlan0 (yayın)', media: 'radio', radio: 'ap', multi: true, speed: 300, x: 50, y: 10, side: 'top' },
      { id: 'eth0', name: 'eth0', media: 'copper', speed: 100, x: 35, y: 80, side: 'bottom' },
    ],
    defaults: () => ({
      config: { wireless: wireless('NetLab-WiFi_EXT', { rangeM: 25 }) },
      ifaces: { uplink: { ssid: '', psk: '', security: 'wpa2' } },
    }),
  },
  'mesh-node': {
    type: 'mesh-node', tr: 'Mesh Wi-Fi Düğümü', en: 'Mesh Wi-Fi Node', category: 'wireless', kind: 'mesh', osi: 2, stp: true,
    w: 70, h: 96, model: 'NL-MESH3',
    summary: 'Diğer düğümlerle kablosuz omurga kurarak tek SSID altında geniş kapsama sağlar.',
    ports: [
      { id: 'mesh0', name: 'mesh0 (omurga)', media: 'radio', radio: 'mesh', multi: true, speed: 1200, x: 22, y: 10, side: 'top' },
      { id: 'wlan0', name: 'wlan0 (istemci)', media: 'radio', radio: 'ap', multi: true, speed: 867, x: 48, y: 10, side: 'top' },
      { id: 'eth0', name: 'eth0', media: 'copper', speed: 1000, x: 24, y: 88, side: 'bottom' },
      { id: 'eth1', name: 'eth1', media: 'copper', speed: 1000, x: 46, y: 88, side: 'bottom' },
    ],
    defaults: () => ({
      config: { wireless: wireless('NetLab-Mesh', { rangeM: 30, meshId: 'MESH-1' }), stp: { enabled: true, priority: 32768 } },
    }),
  },

  // ─────────────── Erişim / WAN ───────────────
  modem: {
    type: 'modem', tr: 'Modem', en: 'Modem', category: 'access', kind: 'converter', osi: 2, l1: true,
    w: 80, h: 100, model: 'NL-MD100 (DSL/Kablo)',
    summary: 'Dijital veriyi DSL veya koaks hatta uygun analog sinyale çevirir (modülasyon).',
    ports: [
      { id: 'dsl', name: 'DSL (RJ-11)', media: 'dsl', speed: 100, x: 22, y: 90, side: 'bottom', role: 'wan' },
      { id: 'coax', name: 'Koaks (F)', media: 'coax', speed: 1000, x: 40, y: 90, side: 'bottom', role: 'wan' },
      { id: 'lan1', name: 'LAN1', media: 'copper', speed: 1000, x: 60, y: 90, side: 'bottom', role: 'lan' },
    ],
    defaults: () => ({ config: {} }),
  },
  ont: {
    type: 'ont', tr: 'Optik Ağ Sonlandırıcı', en: 'ONT', category: 'access', kind: 'converter', osi: 2, l1: true,
    w: 100, h: 66, model: 'NL-ONT-G1',
    summary: 'Ev/abone tarafında fiber (GPON) sinyalini Ethernet’e dönüştürür (FTTH).',
    ports: [
      { id: 'pon', name: 'PON (SC/APC)', media: 'pon', fiberMode: 'sm', speed: 2500, x: 20, y: 54, side: 'bottom', role: 'wan' },
      { id: 'lan1', name: 'LAN1', media: 'copper', speed: 1000, x: 52, y: 54, side: 'bottom', role: 'lan' },
      { id: 'lan2', name: 'LAN2', media: 'copper', speed: 1000, x: 72, y: 54, side: 'bottom', role: 'lan' },
    ],
    defaults: () => ({ config: {} }),
  },
  onu: {
    type: 'onu', tr: 'Optik Ağ Birimi', en: 'ONU', category: 'access', kind: 'converter', osi: 2, l1: true,
    w: 150, h: 60, model: 'NL-ONU-8',
    summary: 'Bina/kabin tipi PON terminali; fiberi birden çok Ethernet hattına dağıtır (FTTB).',
    ports: [
      { id: 'pon', name: 'PON (SC/APC)', media: 'pon', fiberMode: 'sm', speed: 2500, x: 22, y: 44, side: 'bottom', role: 'wan' },
      ...row('LAN', 'lan', 1, 4, 62, 44, 20, 'copper', 1000, 'bottom', { role: 'lan' }),
    ],
    defaults: () => ({ config: {} }),
  },

  // ─────────────── ISS altyapısı ───────────────
  olt: {
    type: 'olt', tr: 'Optik Hat Terminali', en: 'OLT', category: 'isp', kind: 'switch', osi: 2,
    w: 210, h: 64, model: 'NL-OLT16',
    summary: 'ISS santralinde PON ağının merkez ucu; çok sayıda ONT/ONU’yu tek fiberden yönetir.',
    ports: [
      { id: 'uplink', name: 'Uplink (10G)', media: 'fiber', fiberMode: 'any', speed: 10000, x: 50, y: 42, side: 'bottom', role: 'uplink' },
      { id: 'uplink2', name: 'Uplink-Cu', media: 'copper', speed: 1000, x: 74, y: 42, side: 'bottom', role: 'uplink' },
      ...row('PON', 'pon', 1, 4, 110, 42, 24, 'pon', 2500, 'bottom', { multi: true, fiberMode: 'sm' }),
    ],
    defaults: () => ({ config: {} }),
  },
  dslam: {
    type: 'dslam', tr: 'DSL Erişim Çoklayıcı', en: 'DSLAM', category: 'isp', kind: 'switch', osi: 2,
    w: 210, h: 60, model: 'NL-DSLAM24',
    summary: 'Abone DSL hatlarını toplayıp ISS omurgasına bağlar.',
    ports: [
      { id: 'uplink', name: 'Uplink', media: 'copper', speed: 1000, x: 40, y: 40, side: 'bottom', role: 'uplink' },
      ...row('DSL', 'dsl', 1, 6, 80, 40, 20, 'dsl', 100, 'bottom'),
    ],
    defaults: () => ({ config: {} }),
  },
  cmts: {
    type: 'cmts', tr: 'Kablo Modem Sonlandırma Sistemi', en: 'CMTS', category: 'isp', kind: 'switch', osi: 2,
    w: 180, h: 60, model: 'NL-CMTS4',
    summary: 'Kablo TV (HFC) altyapısında koaks hat üzerindeki modemleri omurgaya bağlar.',
    ports: [
      { id: 'uplink', name: 'Uplink', media: 'copper', speed: 1000, x: 40, y: 40, side: 'bottom', role: 'uplink' },
      ...row('RF', 'rf', 1, 4, 80, 40, 24, 'coax', 1000, 'bottom', { multi: true }),
    ],
    defaults: () => ({ config: {} }),
  },

  // ─────────────── Uç cihazlar ───────────────
  pc: {
    type: 'pc', tr: 'Masaüstü Bilgisayar', en: 'Desktop Computer', category: 'end', kind: 'host', osi: 7,
    w: 96, h: 80, model: 'NL-PC Workstation',
    summary: 'Kablolu Ethernet kartına sahip kullanıcı bilgisayarı.',
    ports: [{ id: 'eth0', name: 'eth0', media: 'copper', speed: 1000, x: 84, y: 62, side: 'right' }],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { eth0: { addressing: 'static' } } }),
  },
  laptop: {
    type: 'laptop', tr: 'Dizüstü Bilgisayar', en: 'Laptop', category: 'end', kind: 'host', osi: 7,
    w: 96, h: 70, model: 'NL-Book 14',
    summary: 'Hem Ethernet hem Wi-Fi arayüzü olan taşınabilir bilgisayar.',
    ports: [
      { id: 'eth0', name: 'eth0', media: 'copper', speed: 1000, x: 10, y: 58, side: 'left' },
      { id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'sta', speed: 867, x: 48, y: 8, side: 'top' },
    ],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { eth0: { addressing: 'static' }, wlan0: { addressing: 'dhcp', security: 'wpa2' } } }),
  },
  server: {
    type: 'server', tr: 'Sunucu', en: 'Server', category: 'end', kind: 'host', osi: 7,
    w: 80, h: 96, model: 'NL-SRV R2',
    summary: 'Ağa hizmet (web, DNS, DHCP, dosya) sunan bilgisayar.',
    ports: [
      { id: 'eth0', name: 'eth0', media: 'copper', speed: 1000, x: 24, y: 86, side: 'bottom' },
      { id: 'eth1', name: 'eth1', media: 'fiber', fiberMode: 'any', speed: 10000, x: 54, y: 86, side: 'bottom' },
    ],
    defaults: () => ({
      config: { gateway: '', dns: '', services: { http: true, https: true, ssh: true, ftp: false, dns: false }, dnsRecords: [] },
      ifaces: { eth0: { addressing: 'static' }, eth1: { addressing: 'static' } },
    }),
  },
  printer: {
    type: 'printer', tr: 'Ağ Yazıcısı', en: 'Printer', category: 'end', kind: 'host', osi: 7,
    w: 90, h: 70, model: 'NL-Print 40',
    summary: 'Ağ üzerinden yazdırma işi kabul eden yazıcı.',
    ports: [
      { id: 'eth0', name: 'eth0', media: 'copper', speed: 100, x: 78, y: 54, side: 'right' },
      { id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'sta', speed: 150, x: 14, y: 10, side: 'top' },
    ],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { eth0: { addressing: 'static' }, wlan0: { addressing: 'dhcp', security: 'wpa2' } } }),
  },
  smartphone: {
    type: 'smartphone', tr: 'Akıllı Telefon', en: 'Smartphone', category: 'end', kind: 'host', osi: 7,
    w: 44, h: 80, model: 'NL-Phone X',
    summary: 'Wi-Fi ile ağa bağlanan mobil cihaz.',
    ports: [{ id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'sta', speed: 600, x: 22, y: 6, side: 'top' }],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { wlan0: { addressing: 'dhcp', security: 'wpa2' } } }),
  },
  tablet: {
    type: 'tablet', tr: 'Tablet', en: 'Tablet', category: 'end', kind: 'host', osi: 7,
    w: 72, h: 90, model: 'NL-Tab 11',
    summary: 'Wi-Fi ile ağa bağlanan tablet bilgisayar.',
    ports: [{ id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'sta', speed: 600, x: 36, y: 6, side: 'top' }],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { wlan0: { addressing: 'dhcp', security: 'wpa2' } } }),
  },
  'ip-camera': {
    type: 'ip-camera', tr: 'IP Kamera', en: 'IP Camera', category: 'end', kind: 'host', osi: 7,
    w: 84, h: 64, model: 'NL-Cam 4K',
    summary: 'Görüntüyü IP ağı üzerinden aktaran, genellikle PoE ile beslenen kamera.',
    ports: [{ id: 'eth0', name: 'eth0 (PoE)', media: 'copper', speed: 100, poe: 'pd', x: 70, y: 52, side: 'bottom' }],
    defaults: () => ({ config: { gateway: '', dns: '', services: { http: true, https: false, ssh: false, ftp: false, dns: false } }, ifaces: { eth0: { addressing: 'static' } } }),
  },
  'voip-phone': {
    type: 'voip-phone', tr: 'IP Telefon', en: 'VoIP Phone', category: 'end', kind: 'host', osi: 7,
    w: 84, h: 70, model: 'NL-VoIP 200',
    summary: 'Sesi IP paketleri hâlinde taşıyan masa telefonu (PoE).',
    ports: [{ id: 'eth0', name: 'eth0 (PoE)', media: 'copper', speed: 1000, poe: 'pd', x: 74, y: 60, side: 'right' }],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { eth0: { addressing: 'static' } } }),
  },
  iot: {
    type: 'iot', tr: 'Nesnelerin İnterneti Cihazı', en: 'IoT Device', category: 'end', kind: 'host', osi: 7,
    w: 60, h: 60, model: 'NL-Sense T1',
    summary: 'Algılayıcı/akıllı ev cihazı; genellikle Wi-Fi ile bağlanır.',
    ports: [{ id: 'wlan0', name: 'wlan0', media: 'radio', radio: 'sta', speed: 72, x: 30, y: 6, side: 'top' }],
    defaults: () => ({ config: { gateway: '', dns: '' }, ifaces: { wlan0: { addressing: 'dhcp', security: 'wpa2' } } }),
  },
};

export const DEVICE_ORDER: DeviceType[] = [
  'router', 'switch', 'hub', 'repeater', 'bridge', 'brouter', 'gateway', 'vpn-router',
  'access-point', 'wap', 'wireless-router', 'wireless-modem', 'wifi-extender', 'mesh-node',
  'modem', 'ont', 'onu',
  'olt', 'dslam', 'cmts',
  'pc', 'laptop', 'server', 'printer', 'smartphone', 'tablet', 'ip-camera', 'voip-phone', 'iot',
];

export const CATEGORIES: { id: DeviceDef['category']; tr: string; en: string }[] = [
  { id: 'core', tr: 'Temel Ağ Cihazları', en: 'Core Network' },
  { id: 'wireless', tr: 'Kablosuz', en: 'Wireless' },
  { id: 'access', tr: 'Erişim / WAN', en: 'Access & WAN' },
  { id: 'isp', tr: 'ISS Altyapısı', en: 'ISP Infrastructure' },
  { id: 'end', tr: 'Uç Cihazlar', en: 'End Devices' },
];

// ─────────────── Kablolar ───────────────
export interface CableDef {
  type: CableType;
  tr: string;
  en: string;
  media: Media[];
  maxLengthM: number;
  speedMbps: number;
  color: string;
  dash?: string;
  defaultLength: number;
  note: string;
}

export const CABLES: Record<CableType, CableDef> = {
  cat5e: { type: 'cat5e', tr: 'Ethernet Cat5e', en: 'Ethernet Cat5e (UTP)', media: ['copper'], maxLengthM: 100, speedMbps: 1000, color: '#3f8cff', defaultLength: 10, note: '1000BASE-T, 100 m sınırı' },
  cat6: { type: 'cat6', tr: 'Ethernet Cat6', en: 'Ethernet Cat6', media: ['copper'], maxLengthM: 100, speedMbps: 10000, color: '#9aa7b8', defaultLength: 10, note: '10GBASE-T yalnızca 55 m’ye kadar; 1G için 100 m' },
  cat6a: { type: 'cat6a', tr: 'Ethernet Cat6a', en: 'Ethernet Cat6a (STP)', media: ['copper'], maxLengthM: 100, speedMbps: 10000, color: '#33c27f', defaultLength: 10, note: '10GBASE-T, 100 m' },
  'fiber-sm': { type: 'fiber-sm', tr: 'Fiber Optik Tek Mod', en: 'Fiber Single-Mode (OS2)', media: ['fiber', 'pon'], maxLengthM: 20000, speedMbps: 10000, color: '#f2d43a', defaultLength: 500, note: '1310/1550 nm, 10–20 km' },
  'fiber-mm': { type: 'fiber-mm', tr: 'Fiber Optik Çok Mod', en: 'Fiber Multi-Mode (OM3)', media: ['fiber'], maxLengthM: 300, speedMbps: 10000, color: '#2fd3d8', defaultLength: 50, note: '850 nm, 10G’de ~300 m' },
  coax: { type: 'coax', tr: 'Koaksiyel Kablo', en: 'Coaxial Cable (RG-6)', media: ['coax'], maxLengthM: 500, speedMbps: 1000, color: '#5b5f66', defaultLength: 30, note: 'DOCSIS/HFC abone hattı' },
  serial: { type: 'serial', tr: 'Seri Kablo', en: 'Serial Cable (V.35)', media: ['serial'], maxLengthM: 15, speedMbps: 2, color: '#e5534b', defaultLength: 3, note: 'Noktadan noktaya WAN, PPP kapsülleme' },
  phone: { type: 'phone', tr: 'Telefon Hattı (DSL)', en: 'Phone Line (RJ-11)', media: ['dsl'], maxLengthM: 5000, speedMbps: 100, color: '#c9a878', defaultLength: 800, note: 'Bakır abone hattı; mesafe arttıkça senkron hızı düşer' },
  wireless: { type: 'wireless', tr: 'Kablosuz Bağlantı', en: 'Wireless (802.11)', media: ['radio'], maxLengthM: Infinity, speedMbps: 867, color: '#b48cff', dash: '6 6', defaultLength: 0, note: 'AP ↔ istemci veya mesh omurgası; kapsama alanı içinde olmalı' },
};

export const CABLE_ORDER: CableType[] = ['cat5e', 'cat6', 'cat6a', 'fiber-sm', 'fiber-mm', 'coax', 'serial', 'phone', 'wireless'];

export const PX_PER_M = 12; // kablosuz menzil ölçeği (tuval pikseli / metre)

export function getPort(type: DeviceType, portId: string): PortDef | undefined {
  return DEVICES[type].ports.find((p) => p.id === portId);
}

/** Bir kablonun bir porta takılıp takılamayacağı */
export function cableFitsPort(cable: CableType, port: PortDef): string | null {
  const c = CABLES[cable];
  if (!c.media.includes(port.media)) {
    return `${c.tr} kablosu ${port.name} portuna (${mediaName(port.media)}) takılamaz`;
  }
  if (port.media === 'pon' && cable !== 'fiber-sm') return 'PON portları yalnızca tek mod fiber kabul eder';
  return null;
}

export function mediaName(m: Media): string {
  return {
    copper: 'RJ-45 bakır', fiber: 'SFP fiber', pon: 'GPON SC/APC', coax: 'F-tipi koaks', serial: 'seri', dsl: 'RJ-11 DSL', radio: 'radyo',
  }[m];
}

/** İki port arası uyumluluk denetimi; null = uyumlu */
export function checkLinkCompat(
  cable: CableType,
  a: { def: PortDef; type: DeviceType },
  b: { def: PortDef; type: DeviceType },
): string | null {
  const ea = cableFitsPort(cable, a.def);
  if (ea) return ea;
  const eb = cableFitsPort(cable, b.def);
  if (eb) return eb;
  if (cable === 'wireless') {
    const ra = a.def.radio, rb = b.def.radio;
    const ok = (ra === 'ap' && rb === 'sta') || (ra === 'sta' && rb === 'ap') || (ra === 'mesh' && rb === 'mesh');
    if (!ok) {
      if (ra === 'sta' && rb === 'sta') return 'İki kablosuz istemci doğrudan bağlanamaz; bir erişim noktası gerekir';
      if (ra === 'ap' && rb === 'ap') return 'İki erişim noktası radyosu istemci–AP ilişkisi kuramaz (genişletici veya mesh kullanın)';
      return 'Mesh omurga radyosu yalnızca başka bir mesh düğümüne bağlanır';
    }
  }
  if (a.def.media === 'pon' && b.def.media === 'pon') {
    const aOlt = a.type === 'olt', bOlt = b.type === 'olt';
    if (aOlt === bOlt) return 'PON bağlantısı bir OLT ile bir ONT/ONU arasında olmalıdır';
  }
  if (a.def.media === 'dsl' && b.def.media === 'dsl') {
    const aSide = a.type === 'dslam', bSide = b.type === 'dslam';
    if (aSide === bSide) return 'DSL hattı bir modem ile bir DSLAM arasında olmalıdır';
  }
  if (a.def.media === 'coax' && b.def.media === 'coax') {
    const aSide = a.type === 'cmts', bSide = b.type === 'cmts';
    if (aSide === bSide) return 'Koaks (HFC) hattı bir kablo modem ile CMTS arasında olmalıdır';
  }
  return null;
}

export function bestCableFor(a: PortDef, b: PortDef): CableType | null {
  if (a.media === 'radio' && b.media === 'radio') return 'wireless';
  if (a.media === 'copper' && b.media === 'copper') return Math.max(a.speed, b.speed) > 1000 ? 'cat6a' : 'cat6';
  if (a.media === 'pon' || b.media === 'pon') return 'fiber-sm';
  if (a.media === 'fiber' && b.media === 'fiber') return 'fiber-mm';
  if (a.media === b.media) return ({ coax: 'coax', serial: 'serial', dsl: 'phone' } as Record<string, CableType>)[a.media] ?? null;
  return null;
}

/** Port için L3 arayüz kimlikleri listesi (köprü grupları dahil) */
export function l3IfaceIds(type: DeviceType): string[] {
  const def = DEVICES[type];
  const bridged = new Set(def.bridgeGroups?.flatMap((g) => g.members) ?? []);
  return [...(def.bridgeGroups?.map((g) => g.id) ?? []), ...def.ports.filter((p) => !bridged.has(p.id)).map((p) => p.id)];
}

let macCounter = Math.floor(Math.random() * 0xffff);
export function newMacBase(): string {
  macCounter = (macCounter + 1 + Math.floor(Math.random() * 7)) & 0xffff;
  const r = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return `02:4e:${r()}:${((macCounter >> 8) & 255).toString(16).padStart(2, '0')}:${(macCounter & 255).toString(16).padStart(2, '0')}`;
}

export function macFor(node: DeviceNode, idx: number): string {
  return `${node.macBase}:${(0x10 + idx).toString(16).padStart(2, '0')}`;
}

export function createDeviceNode(type: DeviceType, id: string, name: string, x: number, y: number): DeviceNode {
  const def = DEVICES[type];
  const d = def.defaults();
  const ifaces: Record<string, IfaceConfig> = {};
  for (const p of def.ports) {
    ifaces[p.id] = { enabled: true };
    if (def.kind === 'switch' && p.media !== 'radio') Object.assign(ifaces[p.id], { mode: 'access', vlan: 1, speed: 'auto', duplex: 'auto', poe: p.poe === 'pse' });
  }
  for (const g of def.bridgeGroups ?? []) ifaces[g.id] = { enabled: true };
  for (const [k, v] of Object.entries(d.ifaces ?? {})) ifaces[k] = { ...(ifaces[k] ?? { enabled: true }), ...v };
  return {
    id, type, name, x, y, rotation: 0, macBase: newMacBase(), ifaces,
    config: { model: def.model, manufacturer: MFR, firmware: 'NetLabOS 4.2 (simülasyon)', hostname: name, ...d.config },
  };
}
