// Hazır laboratuvar senaryoları: topoloji + adımlar + otomatik denetlenen hedefler
import { TopoBuilder } from './builder';
import type { Network } from './engine';
import { L3Device } from './devices/l3';
import type { DeviceType, Topology } from './types';

export interface Goal {
  text: string;
  check: (net: Network, topo: Topology) => boolean;
}
export interface DemoAction {
  from: string; // cihaz adı
  kind: 'ping' | 'http' | 'dhcp' | 'tracert' | 'nslookup';
  target?: string;
  delay?: number;
}
export interface Scenario {
  id: string;
  title: string;
  en: string;
  level: 'Başlangıç' | 'Orta' | 'İleri';
  summary: string;
  build: () => Topology;
  steps: string[];
  goals: Goal[];
  demo?: DemoAction[];
}

const byName = (topo: Topology, name: string) => topo.devices.find((d) => d.name === name)?.id ?? '';
const pinged = (fromName: string, ip: string): Goal['check'] => (net, topo) => net.achievements.has(`ping:${byName(topo, fromName)}->${ip}`);
const anyPingTo = (ip: string): Goal['check'] => (net) => [...net.achievements].some((a) => a.startsWith('ping:') && a.endsWith(`->${ip}`));
const gotDhcp = (name: string): Goal['check'] => (net, topo) => net.achievements.has(`dhcp:${byName(topo, name)}`);
const resolved = (fromName: string, host: string): Goal['check'] => (net, topo) => net.achievements.has(`dns:${byName(topo, fromName)}:${host}`) || [...net.achievements].some((a) => a.startsWith(`dns:`) && a.endsWith(`:${host}`) && a.includes(byName(topo, fromName)));
const tcpTo = (ip: string, port: number): Goal['check'] => (net) => [...net.achievements].some((a) => a.startsWith('tcp:') && a.endsWith(`->${ip}:${port}`));
const ipOf = (net: Network, topo: Topology, name: string) => {
  const d = net.devices.get(byName(topo, name));
  return d instanceof L3Device ? d.primaryIp() : undefined;
};

// ─────────────────────────────────────────────────────────────

const s1: Scenario = {
  id: 'iki-pc', title: 'İki bilgisayar arasında bağlantı', en: 'Point-to-point Ethernet', level: 'Başlangıç',
  summary: 'İki bilgisayarı tek bir Ethernet kablosuyla bağlayın, IP verin ve ping atın. ARP ve ICMP sürecini izleyin.',
  build: () => {
    const b = new TopoBuilder('İki bilgisayar');
    const a = b.add('pc', 'PC1', 300, 300);
    const c = b.add('pc', 'PC2', 700, 300);
    b.link(a, 'eth0', c, 'eth0', 'cat6');
    b.host(a, 'eth0', '192.168.1.10', '255.255.255.0');
    return b.build();
  },
  steps: [
    'PC2’ye çift tıklayın → "Arayüzler" sekmesinde IP: 192.168.1.20, maske: 255.255.255.0 girin.',
    'PC1’i seçip Terminal açın ve "ping 192.168.1.20" yazın.',
    'Kablo üzerinde önce sarı ARP paketini (MAC adresi sorgusu), sonra yeşil ICMP paketlerini izleyin.',
    'Paket Analizörü’nde bir ARP satırına tıklayıp Ethernet hedef adresinin ff:ff:ff:ff:ff:ff (yayın) olduğunu görün.',
    'Modern NIC’ler Auto-MDIX desteklediği için çapraz kablo gerekmez.',
  ],
  goals: [
    { text: 'PC2’ye 192.168.1.20 adresi atandı', check: (net, t) => ipOf(net, t, 'PC2') === '192.168.1.20' },
    { text: 'PC1 → PC2 ping başarılı', check: pinged('PC1', '192.168.1.20') },
  ],
  demo: [{ from: 'PC1', kind: 'ping', target: '192.168.1.20' }],
};

const s2: Scenario = {
  id: 'hub-switch', title: 'Hub ve Switch karşılaştırması', en: 'Hub vs Switch', level: 'Başlangıç',
  summary: 'Aynı trafik bir hub’da tüm portlara kopyalanır, bir switch’te yalnızca hedef porta gider. Çarpışmaları da gözlemleyin.',
  build: () => {
    const b = new TopoBuilder('Hub ve Switch');
    const h = b.add('hub', 'HUB', 300, 180);
    const s = b.add('switch', 'SWITCH', 900, 180);
    const hp = ['H-A', 'H-B', 'H-C'].map((n, i) => b.add('pc', n, 140 + i * 160, 420));
    const sp = ['S-A', 'S-B', 'S-C'].map((n, i) => b.add('pc', n, 740 + i * 160, 420));
    hp.forEach((p, i) => { b.link(p, 'eth0', h, `p${i + 2}`, 'cat5e'); b.host(p, 'eth0', `10.0.1.${i + 1}`, '255.255.255.0'); });
    sp.forEach((p, i) => { b.link(p, 'eth0', s, `gi1/0/${i + 3}`, 'cat6'); b.host(p, 'eth0', `10.0.2.${i + 1}`, '255.255.255.0'); });
    b.group('Hub segmenti (tek çarpışma alanı)', [h, ...hp], '#ffb547');
    b.group('Switch segmenti (port başına çarpışma alanı)', [s, ...sp], '#35d0a4');
    return b.build();
  },
  steps: [
    'H-A terminalinden "ping 10.0.1.3" çalıştırın: paketin H-B’ye de gittiğini (ve H-B’nin onu attığını) görün.',
    'S-A terminalinden "ping 10.0.2.3" çalıştırın: ARP yayını sonrası switch MAC öğrenir ve paketler yalnızca S-C’ye gider.',
    'SWITCH’e çift tıklayıp MAC tablosunu inceleyin. Terminalde "show mac address-table" komutunu deneyin.',
    'H-A ve H-B’den aynı anda ping başlatın: hub’da çarpışma (collision) ve CSMA/CD geri çekilmesini görün.',
  ],
  goals: [
    { text: 'Hub tarafında ping başarılı', check: anyPingTo('10.0.1.3') },
    { text: 'Switch tarafında ping başarılı', check: anyPingTo('10.0.2.3') },
    { text: 'Hub’da bir çarpışma gözlemlendi', check: (net) => net.capture.some((c) => c.status === 'collision') },
  ],
  demo: [{ from: 'H-A', kind: 'ping', target: '10.0.1.3' }, { from: 'S-A', kind: 'ping', target: '10.0.2.3', delay: 400 }],
};

const s3: Scenario = {
  id: 'router-iki-ag', title: 'Router ile iki farklı ağın birleştirilmesi', en: 'Inter-network routing', level: 'Başlangıç',
  summary: 'İki ayrı alt ağı bir yönlendirici ile bağlayın; varsayılan ağ geçidinin rolünü ve TTL azalmasını görün.',
  build: () => {
    const b = new TopoBuilder('İki ağ, bir yönlendirici');
    const r = b.add('router', 'R1', 600, 120);
    const s1 = b.add('switch', 'SW-A', 300, 300), s2 = b.add('switch', 'SW-B', 900, 300);
    b.link(r, 'gi0/0', s1, 'gi1/0/24', 'cat6');
    b.link(r, 'gi0/1', s2, 'gi1/0/24', 'cat6');
    b.ip(r, 'gi0/0', '192.168.10.1');
    const a1 = b.add('pc', 'A1', 200, 500), a2 = b.add('laptop', 'A2', 400, 500);
    const b1 = b.add('pc', 'B1', 800, 500), b2 = b.add('server', 'B-SRV', 1000, 500);
    b.link(a1, 'eth0', s1, 'gi1/0/1'); b.link(a2, 'eth0', s1, 'gi1/0/2');
    b.link(b1, 'eth0', s2, 'gi1/0/1'); b.link(b2, 'eth0', s2, 'gi1/0/2');
    b.host(a1, 'eth0', '192.168.10.11', '255.255.255.0', '192.168.10.1');
    b.host(a2, 'eth0', '192.168.10.12', '255.255.255.0', '192.168.10.1');
    b.host(b1, 'eth0', '192.168.20.11', '255.255.255.0', '192.168.20.1');
    b.host(b2, 'eth0', '192.168.20.100', '255.255.255.0', '192.168.20.1');
    return b.build();
  },
  steps: [
    'R1 terminalini açın: "enable" → "configure terminal" → "interface g0/1" → "ip address 192.168.20.1 255.255.255.0" → "no shutdown" → "end".',
    '"show ip route" ile iki doğrudan bağlı (C) ağı görün.',
    'A1’den "ping 192.168.20.100" yapın. Yanıttaki TTL’nin 127 olduğuna dikkat edin (yönlendirici 1 azaltır).',
    'A1’den "tracert 192.168.20.100" ile iki atlamayı görün.',
  ],
  goals: [
    { text: 'R1 Gi0/1 = 192.168.20.1', check: (net, t) => (net.devices.get(byName(t, 'R1')) as L3Device | undefined)?.ownsIp('192.168.20.1') ?? false },
    { text: 'A ağından B sunucusuna ping başarılı', check: anyPingTo('192.168.20.100') },
  ],
  demo: [{ from: 'A1', kind: 'ping', target: '192.168.10.1' }],
};

const s4: Scenario = {
  id: 'ap-kablosuz', title: 'Access Point ile kablosuz ağ kurulumu', en: 'Wireless LAN with AP', level: 'Başlangıç',
  summary: 'Erişim noktasını kablolu ağa bağlayın; telefon ve tableti SSID/parola ile ilişkilendirip DHCP ile adres alın.',
  build: () => {
    const b = new TopoBuilder('Kablosuz ağ');
    const r = b.add('router', 'R1', 300, 120);
    const s = b.add('switch', 'SW1', 600, 120);
    const ap = b.add('access-point', 'AP-Salon', 650, 360);
    b.link(r, 'gi0/0', s, 'gi1/0/1');
    b.link(ap, 'eth0', s, 'gi1/0/5');
    b.iface(r, 'gi0/0', { ip: '10.50.0.1', mask: '255.255.255.0', dhcpPool: { enabled: true, start: '10.50.0.100', end: '10.50.0.199', mask: '255.255.255.0', gateway: '10.50.0.1', dns: '', leaseSec: 86400 } });
    const ph = b.add('smartphone', 'Telefon', 820, 520);
    const tb = b.add('tablet', 'Tablet', 500, 560);
    const lp = b.add('laptop', 'Laptop', 880, 340);
    b.link(lp, 'wlan0', ap, 'wlan0');
    void ph; void tb;
    return b.build();
  },
  steps: [
    'Sol panelden "Kablosuz Bağlantı" aracını seçin; Telefon’dan AP-Salon’a tıklayın.',
    'Bağlantı otomatik olarak AP’nin SSID ve parolasıyla yapılır. Telefon DHCP ile 10.50.0.x adresi alır.',
    'Tablet’e çift tıklayın, wlan0 parolasını bilerek yanlış yazın, ardından bağlayın: "Kimlik doğrulama başarısız" uyarısını görün.',
    'Tableti AP’den uzağa sürükleyin: kapsama dışına çıkınca bağlantı düşer.',
    'Telefon terminalinden "ping 10.50.0.1".',
  ],
  goals: [
    { text: 'Telefon DHCP ile adres aldı', check: gotDhcp('Telefon') },
    { text: 'Telefon yönlendiriciye ping attı', check: pinged('Telefon', '10.50.0.1') },
  ],
  demo: [{ from: 'Laptop', kind: 'ping', target: '10.50.0.1', delay: 2500 }],
};

function ispCore(b: TopoBuilder, x: number, y: number) {
  const core = b.add('router', 'ISS-Çekirdek', x, y);
  const web = b.add('server', 'web.netlab.tr', x + 360, y - 40);
  b.link(web, 'eth0', core, 'gi0/2', 'cat6');
  b.ip(core, 'gi0/2', '203.0.113.1');
  b.host(web, 'eth0', '203.0.113.80', '255.255.255.0', '203.0.113.1');
  b.cfg(web, (n) => { n.config.services = { http: true, https: true, ssh: false, ftp: false, dns: true }; n.config.dnsRecords = [{ name: 'web.netlab.tr', type: 'A', value: '203.0.113.80' }, { name: 'www.netlab.tr', type: 'A', value: '203.0.113.80' }]; n.config.hostname = 'web.netlab.tr'; });
  return { core, web };
}

const s5: Scenario = {
  id: 'modem-internet', title: 'Modem üzerinden internete erişim', en: 'DSL Internet access', level: 'Orta',
  summary: 'Ev ağı kablosuz modem → telefon hattı → DSLAM → ISS üzerinden internete çıkar. DHCP, NAT ve DNS vekilini izleyin.',
  build: () => {
    const b = new TopoBuilder('DSL ile internet');
    const { core } = ispCore(b, 720, 100);
    const dslam = b.add('dslam', 'DSLAM', 720, 280);
    b.link(dslam, 'uplink', core, 'gi0/0', 'cat6');
    b.iface(core, 'gi0/0', { ip: '100.70.0.1', mask: '255.255.255.0', dhcpPool: { enabled: true, start: '100.70.0.20', end: '100.70.0.200', mask: '255.255.255.0', gateway: '100.70.0.1', dns: '203.0.113.80', leaseSec: 86400 } });
    const wm = b.add('wireless-modem', 'Ev Modemi', 400, 420);
    b.link(wm, 'dsl', dslam, 'dsl1', 'phone', { lengthM: 900 });
    const pc = b.add('pc', 'Ev-PC', 220, 600);
    const ph = b.add('smartphone', 'Ev-Telefon', 520, 600);
    b.link(pc, 'eth0', wm, 'lan1');
    b.iface(pc, 'eth0', { addressing: 'dhcp' });
    b.link(ph, 'wlan0', wm, 'wlan0');
    b.group('Ev ağı', [wm, pc, ph], '#4ea4ff');
    b.group('İnternet servis sağlayıcı', [dslam, core, byName(b.topo, 'web.netlab.tr')], '#c38cff');
    return b.build();
  },
  steps: [
    'Ev Modemi’ne çift tıklayın: DSL WAN arayüzü ISS’ten DHCP ile 100.70.0.x adresi alır; LAN 192.168.0.1’dir.',
    'Ev-PC terminalinde "ipconfig /all": DNS sunucusu modemin kendisidir (DNS vekili).',
    '"nslookup web.netlab.tr" ve "curl http://web.netlab.tr" çalıştırın.',
    'Analizörde web sunucusuna ulaşan paketlerin kaynak adresinin modemin WAN adresi olduğunu görün (NAT/PAT).',
    'Telefon hattı uzunluğunu bağlantı panelinden 3000 m yapın: DSL senkron hızı düşer.',
  ],
  goals: [
    { text: 'Ev-PC adını çözdü (DNS)', check: resolved('Ev-PC', 'web.netlab.tr') },
    { text: 'Ev-PC web sunucusuna HTTP isteği yaptı', check: tcpTo('203.0.113.80', 80) },
  ],
  demo: [{ from: 'Ev-PC', kind: 'http', target: 'web.netlab.tr', delay: 6000 }],
};

const s6: Scenario = {
  id: 'fiber-ont', title: 'Fiber ONT ve Router bağlantısı', en: 'FTTH with GPON', level: 'Orta',
  summary: 'OLT → tek mod fiber → ONT → kablosuz yönlendirici zinciriyle FTTH bağlantısı kurun.',
  build: () => {
    const b = new TopoBuilder('Fiber (FTTH)');
    const { core } = ispCore(b, 720, 100);
    const olt = b.add('olt', 'OLT-Santral', 720, 270);
    b.link(olt, 'uplink', core, 'gi0/3', 'fiber-sm');
    b.iface(core, 'gi0/3', { ip: '100.80.0.1', mask: '255.255.255.0', dhcpPool: { enabled: true, start: '100.80.0.10', end: '100.80.0.250', mask: '255.255.255.0', gateway: '100.80.0.1', dns: '203.0.113.80', leaseSec: 86400 } });
    const ont = b.add('ont', 'ONT-Ev', 420, 400);
    b.link(olt, 'pon1', ont, 'pon', 'fiber-sm', { lengthM: 3500 });
    const wr = b.add('wireless-router', 'Ev Router', 420, 560);
    const lp = b.add('laptop', 'Laptop', 640, 640);
    b.link(lp, 'wlan0', wr, 'wlan0');
    void wr;
    return b.build();
  },
  steps: [
    'Cat6 aracını seçip ONT-Ev LAN1 portundan Ev Router WAN portuna kablo çekin.',
    'Ev Router WAN arayüzü ISS’ten DHCP ile adres alır (LED’ler yeşil olur).',
    'Laptop’tan "ping web.netlab.tr" yapın; ONT’de optik ↔ elektrik dönüşümünü olay günlüğünde görün.',
    'Fiber bağlantıya tıklayıp uzunluğu 25 km yapın: tek mod fiber sınırını aşınca kayıp başlar.',
  ],
  goals: [
    { text: 'Ev Router ISS’ten adres aldı', check: gotDhcp('Ev Router') },
    { text: 'Laptop web sunucusuna ping attı', check: pinged('Laptop', '203.0.113.80') },
  ],
};

const s7: Scenario = {
  id: 'mesh', title: 'Mesh Wi-Fi ağı oluşturma', en: 'Mesh Wi-Fi', level: 'Orta',
  summary: 'Üç mesh düğümü kablosuz omurga kurar; tek SSID ile evin her yerinde kapsama sağlanır.',
  build: () => {
    const b = new TopoBuilder('Mesh Wi-Fi');
    const wr = b.add('wireless-router', 'Ana Router', 200, 300, (n) => { n.config.wireless!.rangeM = 18; });
    const m1 = b.add('mesh-node', 'Mesh-Salon', 420, 300);
    const m2 = b.add('mesh-node', 'Mesh-Koridor', 700, 200);
    const m3 = b.add('mesh-node', 'Mesh-Yatak', 980, 330);
    b.link(m1, 'eth0', wr, 'lan1');
    b.link(m1, 'mesh0', m2, 'mesh0', 'wireless', { auto: true });
    b.link(m2, 'mesh0', m3, 'mesh0', 'wireless', { auto: true });
    const ph = b.add('smartphone', 'Telefon', 1080, 470);
    const tv = b.add('iot', 'Akıllı Priz', 760, 360);
    b.link(ph, 'wlan0', m3, 'wlan0');
    b.link(tv, 'wlan0', m2, 'wlan0');
    return b.build();
  },
  steps: [
    'Düğümlerin kapsama halkalarını görün (Görünüm → Kapsama alanları).',
    'Yeni bir Mesh düğümü ekleyin: menzildeki düğümlerle omurga bağlantıları otomatik kurulur.',
    'Telefon’dan "ping 192.168.1.1": paket Mesh-Yatak → Mesh-Koridor → Mesh-Salon → Ana Router yolunu izler.',
    'Döngü oluşursa omurgadaki yayılan ağaç bir bağlantıyı yedekte bekletir.',
  ],
  goals: [
    { text: 'Telefon DHCP ile adres aldı', check: gotDhcp('Telefon') },
    { text: 'Telefon ana yönlendiriciye ulaştı', check: pinged('Telefon', '192.168.1.1') },
  ],
  demo: [{ from: 'Telefon', kind: 'ping', target: '192.168.1.1', delay: 5000 }],
};

const s8: Scenario = {
  id: 'vpn', title: 'VPN bağlantısı (siteler arası)', en: 'Site-to-site IPsec VPN', level: 'İleri',
  summary: 'İki ofisin özel ağlarını internet üzerinden şifreli tünelle bağlayın.',
  build: () => {
    const b = new TopoBuilder('Siteler arası VPN');
    const isp = b.add('router', 'İnternet', 600, 100);
    const va = b.add('vpn-router', 'VPN-İstanbul', 260, 280), vb = b.add('vpn-router', 'VPN-Ankara', 940, 280);
    b.link(va, 'wan', isp, 'gi0/0'); b.link(vb, 'wan', isp, 'gi0/1');
    b.ip(isp, 'gi0/0', '198.51.100.1').ip(isp, 'gi0/1', '192.0.2.1');
    b.iface(va, 'wan', { addressing: 'static', ip: '198.51.100.2', mask: '255.255.255.0' });
    b.iface(vb, 'wan', { addressing: 'static', ip: '192.0.2.2', mask: '255.255.255.0' });
    b.iface(va, 'br-lan', { ip: '10.1.0.1', mask: '255.255.255.0' });
    b.iface(vb, 'br-lan', { ip: '10.2.0.1', mask: '255.255.255.0' });
    b.cfg(va, (n) => { n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '198.51.100.1' }]; n.config.vpn = { enabled: true, peerIp: '192.0.2.2', localNet: '10.1.0.0/24', remoteNet: '10.2.0.0/24', psk: 'NetLab-Tunel-2026' }; });
    b.cfg(vb, (n) => { n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.0.2.1' }]; n.config.vpn = { enabled: false, peerIp: '198.51.100.2', localNet: '10.2.0.0/24', remoteNet: '10.1.0.0/24', psk: '' }; });
    const a = b.add('pc', 'İST-PC', 160, 480), c = b.add('server', 'ANK-Sunucu', 1040, 480);
    b.link(a, 'eth0', va, 'lan1'); b.link(c, 'eth0', vb, 'lan1');
    b.host(a, 'eth0', '10.1.0.10', '255.255.255.0', '10.1.0.1');
    b.host(c, 'eth0', '10.2.0.20', '255.255.255.0', '10.2.0.1');
    return b.build();
  },
  steps: [
    'VPN-Ankara → Yapılandır → VPN sekmesinde tüneli etkinleştirin ve ön paylaşımlı anahtarı "NetLab-Tunel-2026" girin.',
    'İST-PC’den "ping 10.2.0.20" yapın: İnternet yönlendiricisi yalnızca kırmızı ESP paketlerini görür (iç başlık gizli).',
    'Analizörde İnternet cihazına giden bir paketi seçin: protokol ESP, iç yük şifreli.',
    'Anahtarı bir tarafta değiştirin: doğrulama hatası ve paket düşmesi oluşur.',
  ],
  goals: [
    { text: 'Tünel karşı uçta doğrulandı', check: (net, t) => net.achievements.has(`vpn:${byName(t, 'VPN-Ankara')}`) },
    { text: 'İstanbul → Ankara sunucusuna ping', check: pinged('İST-PC', '10.2.0.20') },
  ],
};

const s9: Scenario = {
  id: 'vlan', title: 'VLAN yapılandırması', en: 'VLANs & trunking', level: 'Orta',
  summary: 'Tek switch üzerinde iki mantıksal ağ oluşturun; trunk ve router-on-a-stick ile VLAN’lar arası yönlendirme yapın.',
  build: () => {
    const b = new TopoBuilder('VLAN');
    const s = b.add('switch', 'SW-Kat1', 600, 260);
    const r = b.add('router', 'R-Çekirdek', 600, 80);
    b.link(r, 'gi0/0', s, 'gi1/0/24');
    b.iface(s, 'gi1/0/24', { mode: 'trunk' });
    b.cfg(s, (n) => { n.config.vlans = [{ id: 1, name: 'default' }, { id: 10, name: 'SATIS' }, { id: 20, name: 'MUHASEBE' }]; });
    b.iface(r, 'gi0/0', { subifs: [{ vlan: 10, ip: '10.10.0.1', mask: '255.255.255.0' }, { vlan: 20, ip: '10.20.0.1', mask: '255.255.255.0' }] });
    const names = ['Satış-1', 'Satış-2', 'Muh-1', 'Muh-2'];
    names.forEach((n, i) => {
      const p = b.add('pc', n, 300 + i * 200, 460);
      b.link(p, 'eth0', s, `gi1/0/${i + 1}`);
      const v = i < 2 ? 10 : 20;
      if (i !== 3) b.iface(s, `gi1/0/${i + 1}`, { vlan: v });
      b.host(p, 'eth0', `10.${v}.0.${11 + (i % 2)}`, '255.255.255.0', `10.${v}.0.1`);
    });
    return b.build();
  },
  steps: [
    'Muh-2 VLAN 1’de kaldı. SW-Kat1 terminali: "enable", "conf t", "interface gi1/0/4", "switchport access vlan 20", "end".',
    '"show vlan brief" ile portları doğrulayın.',
    'Satış-1’den Satış-2’ye ping (aynı VLAN) yapın.',
    'Satış-1’den Muh-2’ye (10.20.0.12) ping yapın: trafik trunk üzerinden 802.1Q etiketiyle yönlendiriciye gider ve geri döner.',
  ],
  goals: [
    { text: 'Muh-2 portu VLAN 20’de', check: (_n, t) => t.devices.find((d) => d.name === 'SW-Kat1')?.ifaces['gi1/0/4']?.vlan === 20 },
    { text: 'Aynı VLAN içinde ping', check: anyPingTo('10.10.0.12') },
    { text: 'VLAN’lar arası ping (10.20.0.12)', check: anyPingTo('10.20.0.12') },
  ],
};

const s10: Scenario = {
  id: 'dhcp', title: 'DHCP sunucusu oluşturma', en: 'DHCP server', level: 'Başlangıç',
  summary: 'Bir yönlendiricide DHCP havuzu tanımlayın; istemcilerin DORA (Discover-Offer-Request-Ack) sürecini izleyin.',
  build: () => {
    const b = new TopoBuilder('DHCP');
    const r = b.add('router', 'R-DHCP', 600, 100);
    const s = b.add('switch', 'SW1', 600, 260);
    b.link(r, 'gi0/0', s, 'gi1/0/24');
    b.ip(r, 'gi0/0', '172.16.0.1', '255.255.255.0');
    ['PC-1', 'PC-2', 'Yazıcı'].forEach((n, i) => {
      const p = b.add(i === 2 ? 'printer' : 'pc', n, 380 + i * 220, 460);
      b.link(p, 'eth0', s, `gi1/0/${i + 1}`);
      b.iface(p, 'eth0', { addressing: 'dhcp' });
    });
    return b.build();
  },
  steps: [
    'Başlangıçta sunucu yok: PC’ler APIPA (169.254.x.x) adresi alır.',
    'R-DHCP → Yapılandır → DHCP sekmesinde Gi0/0 için havuzu etkinleştirin (172.16.0.100–172.16.0.150, ağ geçidi 172.16.0.1).',
    'Ya da terminalde: "ip dhcp pool LAN", "network 172.16.0.0 255.255.255.0", "default-router 172.16.0.1".',
    'PC-1 terminalinde "ipconfig /renew" çalıştırın ve DISCOVER → OFFER → REQUEST → ACK akışını izleyin.',
  ],
  goals: [
    { text: 'PC-1 DHCP ile adres aldı', check: gotDhcp('PC-1') },
    { text: 'PC-2 DHCP ile adres aldı', check: gotDhcp('PC-2') },
  ],
};

const s11: Scenario = {
  id: 'dns', title: 'DNS çözümleme', en: 'DNS resolution', level: 'Başlangıç',
  summary: 'Bir DNS sunucusuna A kayıtları ekleyin ve istemcinin adları IP adresine çevirmesini izleyin.',
  build: () => {
    const b = new TopoBuilder('DNS');
    const s = b.add('switch', 'SW1', 600, 200);
    const dns = b.add('server', 'DNS-Sunucu', 300, 380), web = b.add('server', 'Intranet', 900, 380);
    const pc = b.add('pc', 'İstemci', 600, 480);
    b.link(dns, 'eth0', s, 'gi1/0/1'); b.link(web, 'eth0', s, 'gi1/0/2'); b.link(pc, 'eth0', s, 'gi1/0/3');
    b.host(dns, 'eth0', '10.0.0.53', '255.255.255.0');
    b.host(web, 'eth0', '10.0.0.80', '255.255.255.0');
    b.host(pc, 'eth0', '10.0.0.10', '255.255.255.0');
    b.cfg(dns, (n) => { n.config.services = { http: false, https: false, ssh: false, ftp: false, dns: true }; n.config.dnsRecords = [{ name: 'dns.okul.local', type: 'A', value: '10.0.0.53' }]; });
    b.cfg(web, (n) => { n.config.hostname = 'intranet.okul.local'; });
    return b.build();
  },
  steps: [
    'DNS-Sunucu → Yapılandır → Servisler: "intranet.okul.local → 10.0.0.80" A kaydını ekleyin.',
    'İstemci’nin DNS sunucusunu 10.0.0.53 yapın (Arayüzler sekmesi).',
    'İstemci terminalinde "nslookup intranet.okul.local" ve "curl http://intranet.okul.local".',
    'Analizörde UDP 53 sorgu/yanıt paketlerini inceleyin.',
  ],
  goals: [
    { text: 'İstemci intranet.okul.local adını çözdü', check: resolved('İstemci', 'intranet.okul.local') },
    { text: 'İstemci web sayfasını aldı', check: tcpTo('10.0.0.80', 80) },
  ],
};

const s12: Scenario = {
  id: 'nat', title: 'NAT yapılandırması', en: 'NAT / PAT overload', level: 'Orta',
  summary: 'Özel adresli iç ağı, yönlendiricinin tek genel adresi arkasında (PAT) internete çıkarın.',
  build: () => {
    const b = new TopoBuilder('NAT/PAT');
    const r = b.add('router', 'R-Sınır', 600, 220);
    const s = b.add('switch', 'SW-İç', 300, 360);
    const out = b.add('server', 'Dış-Sunucu', 950, 360);
    b.link(r, 'gi0/0', s, 'gi1/0/24'); b.link(r, 'gi0/1', out, 'eth0');
    b.iface(r, 'gi0/0', { ip: '192.168.100.1', mask: '255.255.255.0', nat: 'inside' });
    b.iface(r, 'gi0/1', { ip: '203.0.113.2', mask: '255.255.255.0', nat: 'outside' });
    b.host(out, 'eth0', '203.0.113.50', '255.255.255.0');
    ['İç-1', 'İç-2'].forEach((n, i) => {
      const p = b.add('pc', n, 180 + i * 240, 540);
      b.link(p, 'eth0', s, `gi1/0/${i + 1}`);
      b.host(p, 'eth0', `192.168.100.${10 + i}`, '255.255.255.0', '192.168.100.1');
    });
    return b.build();
  },
  steps: [
    'Dış-Sunucu’nun varsayılan ağ geçidi yok ve 192.168.100.0/24’ü bilmiyor: İç-1’den ping başarısız olur.',
    'R-Sınır terminali: "enable", "conf t", "ip nat inside source list 1 interface g0/1 overload".',
    'Tekrar ping: sunucu artık 203.0.113.2 adresinden gelen paketleri görür ve yanıtlar.',
    '"show ip nat translations" ile iç yerel ↔ iç global eşlemelerini görün.',
  ],
  goals: [
    { text: 'NAT etkin', check: (_n, t) => !!t.devices.find((d) => d.name === 'R-Sınır')?.config.natEnabled },
    { text: 'İç ağdan dış sunucuya ping', check: anyPingTo('203.0.113.50') },
  ],
};

const s13: Scenario = {
  id: 'kucuk-ofis', title: 'Küçük ofis ağı', en: 'Small office network', level: 'Orta',
  summary: 'Yönlendirici, PoE switch, erişim noktası, sunucu, yazıcı, IP telefon ve kamera içeren tipik ofis.',
  build: () => {
    const b = new TopoBuilder('Küçük ofis');
    const { core } = ispCore(b, 1000, 80);
    const r = b.add('router', 'Ofis-Router', 600, 80, (n) => { n.config.natEnabled = true; n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '198.18.0.1' }]; });
    b.link(r, 'gi0/1', core, 'gi0/0');
    b.ip(core, 'gi0/0', '198.18.0.1');
    b.iface(r, 'gi0/1', { ip: '198.18.0.2', mask: '255.255.255.0', nat: 'outside' });
    b.iface(r, 'gi0/0', { ip: '192.168.50.1', mask: '255.255.255.0', nat: 'inside', dhcpPool: { enabled: true, start: '192.168.50.100', end: '192.168.50.199', mask: '255.255.255.0', gateway: '192.168.50.1', dns: '203.0.113.80', leaseSec: 86400 } });
    const s = b.add('switch', 'SW-Ofis', 600, 240);
    b.link(r, 'gi0/0', s, 'gi1/0/24');
    const ap = b.add('access-point', 'AP-Ofis', 960, 380);
    b.link(ap, 'eth0', s, 'gi1/0/20');
    const srv = b.add('server', 'Dosya-Sunucu', 260, 400);
    b.link(srv, 'eth0', s, 'gi1/0/1');
    b.host(srv, 'eth0', '192.168.50.10', '255.255.255.0', '192.168.50.1', '203.0.113.80');
    b.cfg(srv, (n) => { n.config.services = { http: true, https: true, ssh: true, ftp: true, dns: false }; });
    const pr = b.add('printer', 'Yazıcı', 420, 420);
    b.link(pr, 'eth0', s, 'gi1/0/2');
    b.host(pr, 'eth0', '192.168.50.20', '255.255.255.0', '192.168.50.1');
    const pcs = ['Muhasebe-PC', 'Satış-PC'].map((n, i) => b.add('pc', n, 560 + i * 140, 470));
    pcs.forEach((p, i) => { b.link(p, 'eth0', s, `gi1/0/${3 + i}`); b.iface(p, 'eth0', { addressing: 'dhcp' }); });
    const voip = b.add('voip-phone', 'IP-Telefon', 840, 520);
    b.link(voip, 'eth0', s, 'gi1/0/10'); b.iface(voip, 'eth0', { addressing: 'dhcp' });
    const cam = b.add('ip-camera', 'Kamera', 960, 230);
    b.link(cam, 'eth0', s, 'gi1/0/11'); b.iface(cam, 'eth0', { addressing: 'dhcp' });
    const lp = b.add('laptop', 'Misafir-Laptop', 1100, 480);
    b.link(lp, 'wlan0', ap, 'wlan0');
    return b.build();
  },
  steps: [
    'SW-Ofis’i açıp PoE sekmesinde AP, telefon ve kameranın çektiği gücü görün ("show power inline").',
    'Muhasebe-PC’den "ping 192.168.50.20" (yazıcı) ve "curl http://web.netlab.tr".',
    'Misafir-Laptop kablosuz bağlanır ve DHCP alır; dosya sunucusuna "ftp 192.168.50.10" deneyin.',
    'Ofis-Router’da güvenlik duvarına kural ekleyip misafirlerin sunucuya erişimini engellemeyi deneyin.',
  ],
  goals: [
    { text: 'Yazıcıya ping', check: anyPingTo('192.168.50.20') },
    { text: 'İnternetteki web sitesine erişim', check: tcpTo('203.0.113.80', 80) },
  ],
};

const s14: Scenario = {
  id: 'okul-lab', title: 'Okul bilgisayar laboratuvarı', en: 'School computer lab', level: 'Orta',
  summary: '12 öğrenci bilgisayarı, öğretmen bilgisayarı, sunucu ve yazıcıdan oluşan laboratuvar ağı.',
  build: () => {
    const b = new TopoBuilder('Okul laboratuvarı');
    const r = b.add('router', 'Okul-Router', 640, 60);
    const s = b.add('switch', 'Lab-Switch', 640, 210);
    b.link(r, 'gi0/3', s, 'te1/1/1', 'fiber-mm');
    b.iface(r, 'gi0/3', { ip: '10.20.30.1', mask: '255.255.255.0', dhcpPool: { enabled: true, start: '10.20.30.100', end: '10.20.30.199', mask: '255.255.255.0', gateway: '10.20.30.1', dns: '10.20.30.5', leaseSec: 3600 } });
    const srv = b.add('server', 'Okul-Sunucu', 1000, 210);
    b.link(srv, 'eth0', s, 'gi1/0/24');
    b.host(srv, 'eth0', '10.20.30.5', '255.255.255.0', '10.20.30.1');
    b.cfg(srv, (n) => { n.config.services = { http: true, https: false, ssh: false, ftp: true, dns: true }; n.config.dnsRecords = [{ name: 'eokul.lab', type: 'A', value: '10.20.30.5' }]; });
    const t = b.add('laptop', 'Öğretmen', 280, 210);
    b.link(t, 'eth0', s, 'gi1/0/23'); b.host(t, 'eth0', '10.20.30.10', '255.255.255.0', '10.20.30.1', '10.20.30.5');
    const pr = b.add('printer', 'Lab-Yazıcı', 1000, 360);
    b.link(pr, 'eth0', s, 'gi1/0/22'); b.host(pr, 'eth0', '10.20.30.20', '255.255.255.0', '10.20.30.1');
    for (let i = 0; i < 12; i++) {
      const p = b.add('pc', `Öğrenci-${String(i + 1).padStart(2, '0')}`, 140 + (i % 6) * 190, 400 + Math.floor(i / 6) * 160);
      b.link(p, 'eth0', s, `gi1/0/${i + 1}`);
      b.iface(p, 'eth0', { addressing: 'dhcp' });
    }
    return b.build();
  },
  steps: [
    'Tüm öğrenci bilgisayarları açılışta DHCP ile adres alır — Olaylar sekmesinde DHCP akışlarını izleyin.',
    'Öğrenci-01’den "curl http://eokul.lab".',
    'Lab-Switch’te "show mac address-table" ile 15 MAC adresini görün.',
    'Bir öğrenci kablosunu çıkarın (bağlantı paneli → Kabloyu çek) ve öğretmen bilgisayarından ping atın.',
  ],
  goals: [
    { text: 'Öğrenci-01 DHCP aldı', check: gotDhcp('Öğrenci-01') },
    { text: 'Okul sunucusuna HTTP erişimi', check: tcpTo('10.20.30.5', 80) },
  ],
};

const s15: Scenario = {
  id: 'kurumsal', title: 'Kurumsal ağ altyapısı', en: 'Enterprise campus', level: 'İleri',
  summary: 'Çekirdek + erişim katmanı, yedekli bağlantılarda STP, VLAN’lar, router-on-a-stick, kurumsal WAP ve güvenlik duvarı.',
  build: () => {
    const b = new TopoBuilder('Kurumsal kampüs');
    const r = b.add('router', 'Kenar-Router', 640, 40, (n) => { n.config.firewall = [{ id: 'f1', action: 'deny', proto: 'tcp', src: '10.20.0.0/24', dst: '10.10.0.0/24', dport: 22 }]; });
    const core = b.add('switch', 'Çekirdek-SW', 640, 180, (n) => { n.config.stp!.priority = 4096; n.config.vlans = [{ id: 1, name: 'default' }, { id: 10, name: 'PERSONEL' }, { id: 20, name: 'MISAFIR' }]; });
    const a1 = b.add('switch', 'Erişim-SW1', 340, 340, (n) => { n.config.vlans = [{ id: 1, name: 'default' }, { id: 10, name: 'PERSONEL' }, { id: 20, name: 'MISAFIR' }]; });
    const a2 = b.add('switch', 'Erişim-SW2', 940, 340, (n) => { n.config.vlans = [{ id: 1, name: 'default' }, { id: 10, name: 'PERSONEL' }, { id: 20, name: 'MISAFIR' }]; });
    b.link(r, 'gi0/3', core, 'te1/1/1', 'fiber-mm');
    b.iface(core, 'te1/1/1', { mode: 'trunk' });
    b.iface(r, 'gi0/3', { subifs: [{ vlan: 10, ip: '10.10.0.1', mask: '255.255.255.0' }, { vlan: 20, ip: '10.20.0.1', mask: '255.255.255.0' }] });
    for (const [a, port] of [[a1, 'gi1/0/23'], [a2, 'gi1/0/24']] as const) {
      b.link(core, port, a, 'gi1/0/24', 'cat6a');
      b.iface(core, port, { mode: 'trunk' }); b.iface(a, 'gi1/0/24', { mode: 'trunk' });
    }
    b.link(a1, 'te1/1/2', a2, 'te1/1/2', 'fiber-mm');
    b.iface(a1, 'te1/1/2', { mode: 'trunk' }); b.iface(a2, 'te1/1/2', { mode: 'trunk' });
    const srv = b.add('server', 'Uygulama-Sunucu', 640, 330);
    b.link(srv, 'eth1', core, 'te1/1/2', 'fiber-mm');
    b.iface(core, 'te1/1/2', { mode: 'access', vlan: 10 });
    b.host(srv, 'eth1', '10.10.0.10', '255.255.255.0', '10.10.0.1');
    const p1 = b.add('pc', 'Personel-1', 220, 520), p2 = b.add('pc', 'Personel-2', 420, 520);
    b.link(p1, 'eth0', a1, 'gi1/0/1'); b.iface(a1, 'gi1/0/1', { vlan: 10 }); b.host(p1, 'eth0', '10.10.0.21', '255.255.255.0', '10.10.0.1');
    b.link(p2, 'eth0', a1, 'gi1/0/2'); b.iface(a1, 'gi1/0/2', { vlan: 10 }); b.host(p2, 'eth0', '10.10.0.22', '255.255.255.0', '10.10.0.1');
    const wap = b.add('wap', 'WAP-Misafir', 1040, 520, (n) => { n.config.wireless!.vlan = 20; n.config.wireless!.ssid = 'Kurum-Misafir'; });
    b.link(wap, 'eth0', a2, 'gi1/0/1'); b.iface(a2, 'gi1/0/1', { mode: 'trunk' });
    const g = b.add('laptop', 'Misafir', 1180, 620);
    b.link(g, 'wlan0', wap, 'radio0');
    b.host(g, 'wlan0', '10.20.0.50', '255.255.255.0', '10.20.0.1');
    const p3 = b.add('pc', 'Personel-3', 860, 540);
    b.link(p3, 'eth0', a2, 'gi1/0/5'); b.iface(a2, 'gi1/0/5', { vlan: 10 }); b.host(p3, 'eth0', '10.10.0.23', '255.255.255.0', '10.10.0.1');
    return b.build();
  },
  steps: [
    'Çekirdek-SW STP kök köprüsüdür (öncelik 4096). Erişim switch’leri arasındaki yedek bağlantıda bir port engellenir (turuncu LED).',
    'Erişim-SW1 → Çekirdek bağlantısındaki kabloyu çekin: STP engelli portu açar ve trafik yedek yoldan akar.',
    'Misafir (VLAN 20) → Uygulama-Sunucu (VLAN 10) ping çalışır, fakat "ssh 10.10.0.10" güvenlik duvarınca engellenir.',
    'WAP-Misafir SSID’yi VLAN 20’ye eşler; uplink trunk’tır.',
  ],
  goals: [
    { text: 'STP bir portu engelledi', check: (net) => [...net.stpStates.values()].some((s) => s.state === 'blocking') },
    { text: 'Personel-3 → Uygulama-Sunucu ping', check: pinged('Personel-3', '10.10.0.10') },
    { text: 'Misafir → Uygulama-Sunucu ping (VLAN’lar arası)', check: pinged('Misafir', '10.10.0.10') },
  ],
};

const s16: Scenario = {
  id: 'iss', title: 'İSS altyapısı', en: 'ISP access infrastructure', level: 'İleri',
  summary: 'Fiber (OLT/ONT), DSL (DSLAM/modem) ve kablo (CMTS/koaks modem) aboneleri aynı ISS çekirdeğine bağlanır.',
  build: () => {
    const b = new TopoBuilder('İSS altyapısı');
    const { core } = ispCore(b, 640, 60);
    const agg = b.add('switch', 'Toplama-SW', 640, 200);
    b.link(agg, 'te1/1/1', core, 'gi0/3', 'fiber-sm');
    b.iface(core, 'gi0/3', { ip: '100.64.0.1', mask: '255.255.0.0', dhcpPool: { enabled: true, start: '100.64.1.1', end: '100.64.1.250', mask: '255.255.0.0', gateway: '100.64.0.1', dns: '203.0.113.80', leaseSec: 86400 } });
    const olt = b.add('olt', 'OLT', 240, 340), dslam = b.add('dslam', 'DSLAM', 640, 360), cmts = b.add('cmts', 'CMTS', 1040, 340);
    b.link(olt, 'uplink2', agg, 'gi1/0/1'); b.link(dslam, 'uplink', agg, 'gi1/0/2'); b.link(cmts, 'uplink', agg, 'gi1/0/3');
    const ont1 = b.add('ont', 'ONT-Abone1', 120, 500), ont2 = b.add('ont', 'ONT-Abone2', 330, 500);
    b.link(olt, 'pon1', ont1, 'pon', 'fiber-sm', { lengthM: 2200 }); b.link(olt, 'pon1', ont2, 'pon', 'fiber-sm', { lengthM: 4100 });
    const md = b.add('modem', 'DSL-Modem', 640, 520);
    b.link(md, 'dsl', dslam, 'dsl1', 'phone', { lengthM: 1200 });
    const cm = b.add('modem', 'Kablo-Modem', 1040, 520);
    b.link(cm, 'coax', cmts, 'rf1', 'coax', { lengthM: 120 });
    const r1 = b.add('wireless-router', 'Router-Abone1', 120, 660);
    const r2 = b.add('wireless-router', 'Router-Abone2', 330, 660);
    const r3 = b.add('wireless-router', 'Router-DSL', 640, 680);
    const r4 = b.add('wireless-router', 'Router-Kablo', 1040, 680);
    b.link(ont1, 'lan1', r1, 'wan'); b.link(ont2, 'lan1', r2, 'wan'); b.link(md, 'lan1', r3, 'wan'); b.link(cm, 'lan1', r4, 'wan');
    const pc = b.add('pc', 'Abone-PC', 1240, 700);
    b.link(pc, 'eth0', r4, 'lan1'); b.iface(pc, 'eth0', { addressing: 'dhcp' });
    b.group('Fiber (GPON)', [olt, ont1, ont2, r1, r2], '#f2d43a');
    b.group('DSL', [dslam, md, r3], '#c9a878');
    b.group('Kablo (HFC)', [cmts, cm, r4, pc], '#8fd3ff');
    return b.build();
  },
  steps: [
    'Dört abone yönlendiricisi çekirdekten (CGNAT aralığı 100.64.0.0/10) DHCP ile WAN adresi alır.',
    'Abone-PC’den "curl http://www.netlab.tr": paket koaks → CMTS → toplama → çekirdek yolunu izler.',
    'OLT PON1 portu iki ONT’yi tek fiber üzerinden (noktadan çok noktaya) besler.',
    'DSL hattı uzunluğunu artırıp senkron hızın düştüğünü görün.',
  ],
  goals: [
    { text: 'Router-Abone1 adres aldı', check: gotDhcp('Router-Abone1') },
    { text: 'Router-DSL adres aldı', check: gotDhcp('Router-DSL') },
    { text: 'Abone-PC web sunucusuna HTTP isteği yaptı', check: tcpTo('203.0.113.80', 80) },
  ],
};

export const SCENARIOS: Scenario[] = [s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13, s14, s15, s16];

/** Eğitim modundaki "canlı göster" için cihaz → senaryo eşlemesi */
export const DEVICE_DEMO: Partial<Record<DeviceType, string>> = {
  hub: 'hub-switch', switch: 'hub-switch', router: 'router-iki-ag', bridge: 'hub-switch', repeater: 'iki-pc',
  'access-point': 'ap-kablosuz', wap: 'kurumsal', 'wireless-router': 'mesh', 'wireless-modem': 'modem-internet',
  modem: 'iss', ont: 'fiber-ont', onu: 'iss', olt: 'fiber-ont', dslam: 'modem-internet', cmts: 'iss',
  'mesh-node': 'mesh', 'vpn-router': 'vpn', gateway: 'router-iki-ag', brouter: 'router-iki-ag', 'wifi-extender': 'ap-kablosuz',
  pc: 'iki-pc', laptop: 'ap-kablosuz', server: 'dns', printer: 'dhcp', smartphone: 'ap-kablosuz', tablet: 'ap-kablosuz',
  'ip-camera': 'kucuk-ofis', 'voip-phone': 'kucuk-ofis', iot: 'mesh',
};
