// Paket yardımcıları: boyut, özet, protokol, OSI katmanları
import type { Frame, IpPacket } from './types';

export function cloneFrame(f: Frame): Frame {
  return structuredClone(f);
}

function ipPayloadSize(p: IpPacket): number {
  const pl = p.payload;
  switch (pl.kind) {
    case 'ICMP': return 8 + pl.dataLen;
    case 'UDP': {
      let app = 0;
      if (pl.app?.kind === 'DHCP') app = 300;
      if (pl.app?.kind === 'DNS') app = 12 + pl.app.name.length + 6 + pl.app.answers.length * 16;
      return 8 + app;
    }
    case 'TCP': return 20 + (pl.app ? Math.max(pl.app.text.length, 40) : 0);
    case 'ESP': return 8 + ipSize(pl.inner) + 2 + 12 + ((16 - ((ipSize(pl.inner) + 2) % 16)) % 16);
  }
}
export function ipSize(p: IpPacket): number {
  return 20 + ipPayloadSize(p);
}

/** Çerçeve boyutu (bayt) — Ethernet 14 (+4 VLAN etiketi) + FCS 4, min 64 */
export function frameSize(f: Frame): number {
  const l3 = f.payload.kind === 'ARP' ? 28 : ipSize(f.payload);
  if (f.l2.type === 'ppp') return l3 + 8; // bayrak + adres + kontrol + protokol + FCS
  const hdr = 14 + (f.l2.vlan !== undefined ? 4 : 0) + 4;
  return Math.max(64, l3 + hdr);
}

/** En üst protokol adı (Wireshark "Protocol" sütunu) */
export function topProtocol(f: Frame): string {
  const p = f.payload;
  if (p.kind === 'ARP') return 'ARP';
  return ipTopProtocol(p);
}
export function ipTopProtocol(p: IpPacket): string {
  const pl = p.payload;
  if (pl.kind === 'ICMP') return 'ICMP';
  if (pl.kind === 'ESP') return 'ESP';
  if (pl.kind === 'UDP') return pl.app ? pl.app.kind : 'UDP';
  if (pl.kind === 'TCP') {
    if (pl.app) return pl.app.kind === 'TLS' ? 'TLS' : pl.app.kind;
    return 'TCP';
  }
  return 'IPv4';
}

export function ports(f: Frame): { src?: number; dst?: number } {
  if (f.payload.kind !== 'IPv4') return {};
  const pl = f.payload.payload;
  if (pl.kind === 'UDP' || pl.kind === 'TCP') return { src: pl.srcPort, dst: pl.dstPort };
  return {};
}

const ICMP_TR: Record<string, string> = {
  'echo-request': 'Echo (ping) isteği',
  'echo-reply': 'Echo (ping) yanıtı',
  'time-exceeded': 'Süre aşıldı (TTL=0)',
  'dest-unreachable': 'Hedefe ulaşılamıyor',
};

export function frameInfo(f: Frame): string {
  const p = f.payload;
  if (p.kind === 'ARP') {
    return p.op === 'request'
      ? `${p.targetIp} kimde? ${p.senderIp} adresine söyle`
      : `${p.senderIp} → ${p.senderMac} adresinde`;
  }
  return ipInfo(p);
}

export function ipInfo(p: IpPacket): string {
  const pl = p.payload;
  switch (pl.kind) {
    case 'ICMP':
      return `${ICMP_TR[pl.type]} id=0x${pl.id.toString(16).padStart(4, '0')}, seq=${pl.seq}, ttl=${p.ttl}`;
    case 'UDP':
      if (pl.app?.kind === 'DHCP') return `DHCP ${pl.app.op} — İşlem kimliği 0x${pl.app.xid.toString(16)}${pl.app.yiaddr !== '0.0.0.0' ? ` (önerilen ${pl.app.yiaddr})` : ''}`;
      if (pl.app?.kind === 'DNS')
        return pl.app.qr === 'query'
          ? `Standart sorgu 0x${pl.app.id.toString(16)} A ${pl.app.name}`
          : `Standart sorgu yanıtı 0x${pl.app.id.toString(16)} ${pl.app.rcode === 'NXDOMAIN' ? 'Böyle bir ad yok' : `A ${pl.app.answers.map((a) => a.ip).join(', ')}`}`;
      return `${pl.srcPort} → ${pl.dstPort}`;
    case 'TCP': {
      const fl = `[${pl.flags.join(', ')}]`;
      if (pl.app) return `${pl.app.encrypted ? '🔒 ' : ''}${pl.app.text}`;
      return `${pl.srcPort} → ${pl.dstPort} ${fl} Seq=${pl.seq} Ack=${pl.ack}`;
    }
    case 'ESP':
      return `ESP (SPI=0x${pl.spi.toString(16)}) şifreli yük, Seq=${pl.seq}`;
  }
}

export const PROTO_COLORS: Record<string, string> = {
  ARP: '#ffb547',
  ICMP: '#35d0a4',
  DHCP: '#7ee081',
  DNS: '#c38cff',
  TCP: '#4ea4ff',
  HTTP: '#4ea4ff',
  TLS: '#5d7bff',
  SSH: '#9bb3ff',
  FTP: '#6ecbff',
  UDP: '#8fd3ff',
  ESP: '#ff5d73',
};

export function protoColor(f: Frame): string {
  return PROTO_COLORS[topProtocol(f)] ?? '#cfd8e3';
}

/** Paketin içerdiği OSI katmanları (1–7) */
export function osiLayers(f: Frame): number[] {
  const layers = [1, 2];
  const p = f.payload;
  if (p.kind === 'ARP') return layers; // ARP 2. katmanda taşınır (L2/L3 arası)
  layers.push(3);
  const pl = p.payload;
  if (pl.kind === 'ICMP' || pl.kind === 'ESP') return layers;
  layers.push(4);
  if (pl.kind === 'UDP' && pl.app) layers.push(5, 6, 7);
  if (pl.kind === 'TCP' && pl.app) layers.push(5, 6, 7);
  return layers;
}

export function l2Src(f: Frame) {
  return f.l2.type === 'ethernet' ? f.l2.src : '—';
}
export function l2Dst(f: Frame) {
  return f.l2.type === 'ethernet' ? f.l2.dst : '—';
}
export function frameTypeName(f: Frame): string {
  if (f.l2.type === 'ppp') return 'PPP (HDLC tabanlı)';
  if (f.l2.vlan !== undefined) return `Ethernet II + 802.1Q (VLAN ${f.l2.vlan})`;
  return `Ethernet II (EtherType 0x${f.payload.kind === 'ARP' ? '0806' : '0800'})`;
}
