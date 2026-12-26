// Wireshark benzeri katman ayrıştırması (yalnızca simülasyonun gerçekten taşıdığı alanlar)
import { frameSize, frameTypeName, ipSize } from './packets';
import type { Frame, IpPacket } from './types';

export interface DissectNode { title: string; layer: number; fields: [string, string][]; children?: DissectNode[] }

const ICMP_TYPE: Record<string, string> = { 'echo-request': '8 (Echo request)', 'echo-reply': '0 (Echo reply)', 'time-exceeded': '11 (Time exceeded)', 'dest-unreachable': '3 (Destination unreachable)' };

function ipNode(p: IpPacket, encryptedNote = false): DissectNode[] {
  const out: DissectNode[] = [];
  out.push({
    title: `Internet Protocol Version 4, Kaynak: ${p.src}, Hedef: ${p.dst}`, layer: 3,
    fields: [
      ['Sürüm (Version)', '4'], ['Başlık uzunluğu', '20 bayt'], ['Toplam uzunluk', `${ipSize(p)}`], ['Kimlik (Identification)', `0x${p.id.toString(16).padStart(4, '0')}`],
      ['Yaşam süresi (TTL)', `${p.ttl}`], ['Protokol', `${p.protocol} (${{ ICMP: 1, TCP: 6, UDP: 17, ESP: 50 }[p.protocol]})`], ['Kaynak adres', p.src], ['Hedef adres', p.dst],
    ],
  });
  const pl = p.payload;
  if (pl.kind === 'ICMP') {
    const f: [string, string][] = [['Tür (Type)', ICMP_TYPE[pl.type]], ['Kod (Code)', `${pl.code}`], ['Tanımlayıcı (Identifier)', `0x${pl.id.toString(16).padStart(4, '0')}`], ['Sıra no (Sequence)', `${pl.seq}`], ['Veri', `${pl.dataLen} bayt`]];
    if (pl.quote) f.push(['Alıntılanan paket', `${pl.quote.src} → ${pl.quote.dst} (${pl.quote.protocol})`]);
    out.push({ title: 'Internet Control Message Protocol', layer: 3, fields: f });
  } else if (pl.kind === 'UDP') {
    out.push({ title: `User Datagram Protocol, Kaynak port: ${pl.srcPort}, Hedef port: ${pl.dstPort}`, layer: 4, fields: [['Kaynak port', `${pl.srcPort}`], ['Hedef port', `${pl.dstPort}`], ['Uzunluk', `${ipSize(p) - 20}`]] });
    const a = pl.app;
    if (a?.kind === 'DHCP') {
      out.push({
        title: `Dynamic Host Configuration Protocol (${a.op})`, layer: 7,
        fields: [['Mesaj türü', `DHCP${a.op}`], ['İşlem kimliği (xid)', `0x${a.xid.toString(16)}`], ['İstemci MAC (chaddr)', a.chaddr], ['İstemci IP (ciaddr)', a.ciaddr], ['Önerilen IP (yiaddr)', a.yiaddr], ['Sunucu (siaddr)', a.siaddr],
          ...(a.mask ? [['Alt ağ maskesi (seçenek 1)', a.mask] as [string, string]] : []), ...(a.router ? [['Yönlendirici (seçenek 3)', a.router] as [string, string]] : []), ...(a.dns ? [['DNS (seçenek 6)', a.dns] as [string, string]] : []), ...(a.lease ? [['Kira süresi (seçenek 51)', `${a.lease} sn`] as [string, string]] : [])],
      });
    } else if (a?.kind === 'DNS') {
      out.push({
        title: `Domain Name System (${a.qr === 'query' ? 'sorgu' : 'yanıt'})`, layer: 7,
        fields: [['İşlem kimliği', `0x${a.id.toString(16)}`], ['Bayraklar', a.qr === 'query' ? 'Standart sorgu' : `Yanıt, ${a.rcode}`], ['Sorgu', `${a.name}: tür A, sınıf IN`], ...a.answers.map((x) => ['Yanıt', `${x.name}: A ${x.ip} (TTL ${x.ttl})`] as [string, string])],
      });
    }
  } else if (pl.kind === 'TCP') {
    out.push({
      title: `Transmission Control Protocol, Kaynak port: ${pl.srcPort}, Hedef port: ${pl.dstPort}`, layer: 4,
      fields: [['Kaynak port', `${pl.srcPort}`], ['Hedef port', `${pl.dstPort}`], ['Sıra numarası (Seq)', `${pl.seq}`], ['Onay numarası (Ack)', `${pl.ack}`], ['Bayraklar', pl.flags.join(', ')], ['Pencere', '64240']],
    });
    if (pl.app) {
      const names = { HTTP: 'Hypertext Transfer Protocol', TLS: 'Transport Layer Security', SSH: 'SSH Protocol', FTP: 'File Transfer Protocol' };
      out.push({ title: names[pl.app.kind], layer: 7, fields: [[pl.app.encrypted ? 'Şifreli uygulama verisi' : 'İçerik', pl.app.text]] });
    }
  } else if (pl.kind === 'ESP') {
    out.push({
      title: 'Encapsulating Security Payload', layer: 3,
      fields: [['SPI', `0x${pl.spi.toString(16).padStart(8, '0')}`], ['Sıra', `${pl.seq}`], ['Şifreli yük', encryptedNote ? `${ipSize(pl.inner)} bayt (aradaki cihazlar içeriği göremez)` : `${ipSize(pl.inner)} bayt`]],
    });
  }
  return out;
}

export function dissect(f: Frame, linkName: string): DissectNode[] {
  const nodes: DissectNode[] = [];
  nodes.push({ title: `Çerçeve: kablo üzerinde ${frameSize(f)} bayt (${linkName})`, layer: 1, fields: [['Fiziksel ortam', linkName], ['Çerçeve boyutu', `${frameSize(f)} bayt`], ...(f.collisions ? [['Çarpışma sonrası deneme', `${f.collisions}`] as [string, string]] : [])] });
  if (f.l2.type === 'ethernet') {
    const fields: [string, string][] = [['Hedef MAC', f.l2.dst + (f.l2.dst === 'ff:ff:ff:ff:ff:ff' ? ' (yayın)' : '')], ['Kaynak MAC', f.l2.src], ['Tür (EtherType)', f.payload.kind === 'ARP' ? 'ARP (0x0806)' : 'IPv4 (0x0800)']];
    nodes.push({ title: `Ethernet II, Kaynak: ${f.l2.src}, Hedef: ${f.l2.dst}`, layer: 2, fields });
    if (f.l2.vlan !== undefined) nodes.push({ title: `802.1Q Sanal LAN, VLAN: ${f.l2.vlan}`, layer: 2, fields: [['Öncelik (PCP)', '0'], ['VLAN kimliği (VID)', `${f.l2.vlan}`], ['TPID', '0x8100']] });
  } else {
    nodes.push({ title: 'Point-to-Point Protocol (seri hat)', layer: 2, fields: [['Adres', '0xff'], ['Kontrol', '0x03'], ['Protokol', 'IPv4 (0x0021)']] });
  }
  const p = f.payload;
  if (p.kind === 'ARP') {
    nodes.push({
      title: `Address Resolution Protocol (${p.op === 'request' ? 'istek' : 'yanıt'})`, layer: 2,
      fields: [['Donanım türü', 'Ethernet (1)'], ['Protokol türü', 'IPv4 (0x0800)'], ['İşlem kodu', p.op === 'request' ? 'istek (1)' : 'yanıt (2)'], ['Gönderen MAC', p.senderMac], ['Gönderen IP', p.senderIp], ['Hedef MAC', p.targetMac], ['Hedef IP', p.targetIp]],
    });
  } else nodes.push(...ipNode(p, true));
  void frameTypeName;
  return nodes;
}
