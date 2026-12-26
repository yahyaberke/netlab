// NetLab simülasyon motoru — çekirdek tipler.
// Bu modül arayüzden tamamen bağımsızdır (React/DOM yok).

export type DeviceType =
  | 'router' | 'hub' | 'repeater' | 'brouter' | 'wireless-modem' | 'access-point' | 'modem'
  | 'gateway' | 'bridge' | 'switch' | 'onu' | 'wifi-extender' | 'mesh-node' | 'ont'
  | 'vpn-router' | 'wireless-router' | 'wap'
  | 'olt' | 'dslam' | 'cmts'
  | 'pc' | 'laptop' | 'server' | 'printer' | 'smartphone' | 'tablet' | 'ip-camera' | 'voip-phone' | 'iot';

/** Fiziksel port ortamı */
export type Media = 'copper' | 'fiber' | 'pon' | 'coax' | 'serial' | 'dsl' | 'radio';
export type RadioRole = 'ap' | 'sta' | 'mesh';

export type CableType =
  | 'cat5e' | 'cat6' | 'cat6a' | 'fiber-sm' | 'fiber-mm' | 'coax' | 'serial' | 'phone' | 'wireless';

export interface Topology {
  version: 1;
  name: string;
  devices: DeviceNode[];
  links: LinkNode[];
  groups: GroupNode[];
}

export interface GroupNode {
  id: string;
  name: string;
  color: string;
  members: string[];
}

export interface StaticRoute { network: string; mask: string; nextHop: string }
export interface DhcpPool {
  enabled: boolean;
  start: string;
  end: string;
  mask: string;
  gateway: string;
  dns: string;
  leaseSec: number;
}
export interface FirewallRule {
  id: string;
  action: 'permit' | 'deny';
  proto: 'any' | 'icmp' | 'tcp' | 'udp';
  src: string; // "any" | CIDR
  dst: string;
  dport?: number;
}
export interface DnsRecord { name: string; type: 'A'; value: string }
export interface SubIf { vlan: number; ip: string; mask: string }

export interface IfaceConfig {
  enabled: boolean;
  description?: string;
  // L3
  addressing?: 'static' | 'dhcp';
  ip?: string;
  mask?: string;
  nat?: 'inside' | 'outside' | 'none';
  subifs?: SubIf[];
  dhcpPool?: DhcpPool;
  // L2
  mode?: 'access' | 'trunk';
  vlan?: number;
  allowedVlans?: string; // "all" | "1,10,20-30"
  nativeVlan?: number;
  speed?: 'auto' | '10' | '100' | '1000' | '10000';
  duplex?: 'auto' | 'full' | 'half';
  poe?: boolean;
  stpCost?: number;
  // Kablosuz istemci (sta)
  ssid?: string;
  psk?: string;
  security?: 'open' | 'wpa2' | 'wpa3';
}

export interface WirelessConfig {
  ssid: string;
  security: 'open' | 'wpa2' | 'wpa3';
  psk: string;
  channel: number;
  band: '2.4' | '5';
  rangeM: number;
  vlan?: number; // WAP: SSID → VLAN eşlemesi
  meshId?: string; // Mesh omurga kimliği
}

export interface VpnConfig {
  enabled: boolean;
  peerIp: string;
  localNet: string; // CIDR
  remoteNet: string; // CIDR
  psk: string;
}

export interface DeviceConfig {
  hostname?: string;
  model?: string;
  manufacturer?: string;
  firmware?: string;
  gateway?: string;
  dns?: string;
  routes?: StaticRoute[];
  natEnabled?: boolean;
  firewall?: FirewallRule[];
  firewallDefault?: 'permit' | 'deny';
  wireless?: WirelessConfig;
  vpn?: VpnConfig;
  services?: { http: boolean; https: boolean; ssh: boolean; ftp: boolean; dns: boolean };
  dnsRecords?: DnsRecord[];
  vlans?: { id: number; name: string }[];
  stp?: { enabled: boolean; priority: number };
  hubCollisions?: boolean;
  poeBudgetW?: number;
}

export interface DeviceNode {
  id: string;
  type: DeviceType;
  name: string;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  macBase: string; // ilk 5 oktet "02:4e:4c:xx:xx"; son oktet port indeksinden türetilir
  ifaces: Record<string, IfaceConfig>;
  config: DeviceConfig;
}

export interface LinkEnd { device: string; port: string }
export interface LinkNode {
  id: string;
  a: LinkEnd;
  b: LinkEnd;
  cable: CableType;
  lengthM: number;
  lossPct: number;
  delayMs: number;
  up: boolean;
  auto?: boolean; // otomatik kurulan mesh omurga bağlantısı
}

// ───────────────────────── Paket yapıları ─────────────────────────

export interface ArpPacket {
  kind: 'ARP';
  op: 'request' | 'reply';
  senderMac: string;
  senderIp: string;
  targetMac: string;
  targetIp: string;
}

export interface IcmpMsg {
  kind: 'ICMP';
  type: 'echo-request' | 'echo-reply' | 'time-exceeded' | 'dest-unreachable';
  code: number;
  id: number;
  seq: number;
  dataLen: number;
  /** time-exceeded / unreachable için orijinal paketin özeti */
  quote?: { src: string; dst: string; id: number; seq: number; protocol: string };
}

export interface DhcpMsg {
  kind: 'DHCP';
  op: 'DISCOVER' | 'OFFER' | 'REQUEST' | 'ACK' | 'NAK' | 'RELEASE';
  xid: number;
  chaddr: string;
  ciaddr: string;
  yiaddr: string;
  siaddr: string;
  mask?: string;
  router?: string;
  dns?: string;
  lease?: number;
}

export interface DnsMsg {
  kind: 'DNS';
  qr: 'query' | 'response';
  id: number;
  name: string;
  qtype: 'A';
  answers: { name: string; ip: string; ttl: number }[];
  rcode: 'NOERROR' | 'NXDOMAIN';
}

export interface AppMsg {
  kind: 'HTTP' | 'TLS' | 'SSH' | 'FTP';
  text: string;
  encrypted?: boolean;
}

export interface UdpSeg {
  kind: 'UDP';
  srcPort: number;
  dstPort: number;
  app?: DhcpMsg | DnsMsg;
}

export interface TcpSeg {
  kind: 'TCP';
  srcPort: number;
  dstPort: number;
  flags: ('SYN' | 'ACK' | 'FIN' | 'RST' | 'PSH')[];
  seq: number;
  ack: number;
  app?: AppMsg;
}

export interface EspPayload {
  kind: 'ESP';
  spi: number;
  seq: number;
  inner: IpPacket;
}

export interface IpPacket {
  kind: 'IPv4';
  src: string;
  dst: string;
  ttl: number;
  id: number;
  protocol: 'ICMP' | 'UDP' | 'TCP' | 'ESP';
  payload: IcmpMsg | UdpSeg | TcpSeg | EspPayload;
}

export interface Frame {
  /** Akış kimliği: aynı kullanıcı işleminden doğan tüm çerçeveler */
  flow: number;
  l2: { type: 'ethernet'; src: string; dst: string; vlan?: number } | { type: 'ppp' };
  payload: ArpPacket | IpPacket;
  /** L2 döngü koruması: köprüleme sayacı (gerçek Ethernet'te TTL yoktur; yayın fırtınasını tespit için) */
  l2hops: number;
}

export const BROADCAST_MAC = 'ff:ff:ff:ff:ff:ff';

export type LogLevel = 'info' | 'warn' | 'error';
