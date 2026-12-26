import { describe, expect, it } from 'vitest';
import { TopoBuilder } from '../src/sim/builder';
import { L2Device } from '../src/sim/devices/l2';
import { boot, l3, ping, tcp, trace } from './helpers';

function twoPcSwitch() {
  const b = new TopoBuilder();
  const sw = b.add('switch', 'SW1', 400, 200);
  const p1 = b.add('pc', 'PC1', 200, 400);
  const p2 = b.add('pc', 'PC2', 600, 400);
  b.link(p1, 'eth0', sw, 'gi1/0/1');
  b.link(p2, 'eth0', sw, 'gi1/0/2');
  b.host(p1, 'eth0', '192.168.1.10', '255.255.255.0');
  b.host(p2, 'eth0', '192.168.1.20', '255.255.255.0');
  return { b, sw, p1, p2 };
}

describe('Switch', () => {
  it('ARP + ICMP ile ping başarılı ve MAC tablosu öğrenilir', () => {
    const { b, sw, p1, p2 } = twoPcSwitch();
    const net = boot(b.build());
    const r = ping(net, p1, '192.168.1.20', 2);
    expect(r.received).toBe(2);
    const s = net.devices.get(sw) as L2Device;
    const macs = [...s.l2.table.values()].map((e) => e.mac);
    expect(macs).toContain(net.devices.get(p1)!.mac('eth0'));
    expect(macs).toContain(net.devices.get(p2)!.mac('eth0'));
    expect(l3(net, p1).arp.get('192.168.1.20')?.mac).toBe(net.devices.get(p2)!.mac('eth0'));
  });

  it('öğrenilmiş unicast yalnızca hedef porta gider (taşırma yok)', () => {
    const b = new TopoBuilder();
    const sw = b.add('switch', 'SW1', 400, 200);
    const pcs = ['A', 'B', 'C'].map((n, i) => b.add('pc', n, 200 + i * 200, 400));
    pcs.forEach((p, i) => { b.link(p, 'eth0', sw, `gi1/0/${i + 1}`); b.host(p, 'eth0', `10.0.0.${i + 1}`, '255.255.255.0'); });
    const net = boot(b.build());
    ping(net, pcs[0], '10.0.0.2', 1);
    net.clearCapture();
    ping(net, pcs[0], '10.0.0.2', 1);
    // C cihazına hiç çerçeve gitmemeli
    expect(net.capture.filter((c) => c.to.device === pcs[2]).length).toBe(0);
  });

  it('VLAN izolasyonu: farklı VLAN’daki cihazlar ulaşamaz', () => {
    const { b, sw, p1 } = twoPcSwitch();
    b.iface(sw, 'gi1/0/2', { vlan: 20 });
    b.cfg(sw, (n) => n.config.vlans!.push({ id: 20, name: 'MUHASEBE' }));
    const net = boot(b.build());
    expect(ping(net, p1, '192.168.1.20', 1).received).toBe(0);
  });

  it('trunk üzerinden aynı VLAN iki switch arasında taşınır (802.1Q etiketi)', () => {
    const b = new TopoBuilder();
    const s1 = b.add('switch', 'SW1', 200, 200);
    const s2 = b.add('switch', 'SW2', 600, 200);
    const a = b.add('pc', 'A', 200, 400);
    const c = b.add('pc', 'C', 600, 400);
    b.link(s1, 'gi1/0/24', s2, 'gi1/0/24');
    b.iface(s1, 'gi1/0/24', { mode: 'trunk' }).iface(s2, 'gi1/0/24', { mode: 'trunk' });
    b.link(a, 'eth0', s1, 'gi1/0/1');
    b.link(c, 'eth0', s2, 'gi1/0/1');
    b.iface(s1, 'gi1/0/1', { vlan: 10 }).iface(s2, 'gi1/0/1', { vlan: 10 });
    b.host(a, 'eth0', '10.10.0.1', '255.255.255.0');
    b.host(c, 'eth0', '10.10.0.2', '255.255.255.0');
    const net = boot(b.build());
    expect(ping(net, a, '10.10.0.2', 1).received).toBe(1);
    const tagged = net.capture.filter((x) => x.linkId === b.topo.links[0].id && x.frame.l2.type === 'ethernet' && x.frame.l2.vlan === 10);
    expect(tagged.length).toBeGreaterThan(0);
  });

  it('STP döngüde bir portu engeller ve ping yine çalışır (yayın fırtınası yok)', () => {
    const b = new TopoBuilder();
    const s1 = b.add('switch', 'SW1', 200, 200);
    const s2 = b.add('switch', 'SW2', 600, 200);
    const s3 = b.add('switch', 'SW3', 400, 400);
    b.link(s1, 'gi1/0/23', s2, 'gi1/0/23');
    b.link(s2, 'gi1/0/24', s3, 'gi1/0/24');
    b.link(s3, 'gi1/0/23', s1, 'gi1/0/24');
    const a = b.add('pc', 'A', 100, 300), c = b.add('pc', 'C', 700, 300);
    b.link(a, 'eth0', s1, 'gi1/0/1');
    b.link(c, 'eth0', s2, 'gi1/0/1');
    b.host(a, 'eth0', '10.0.0.1', '255.0.0.0');
    b.host(c, 'eth0', '10.0.0.2', '255.0.0.0');
    const net = boot(b.build());
    const blocked = [...net.stpStates.values()].filter((s) => s.state === 'blocking');
    expect(blocked.length).toBe(1);
    expect([...net.stp.bridges.values()].filter((x) => x.isRoot).length).toBe(1);
    expect(ping(net, a, '10.0.0.2', 1).received).toBe(1);
    expect(net.alerts.has('storm')).toBe(false);
  });

  it('STP kapalıyken döngü yayın fırtınası uyarısı üretir', () => {
    const b = new TopoBuilder();
    const s1 = b.add('switch', 'SW1', 200, 200, (n) => (n.config.stp!.enabled = false));
    const s2 = b.add('switch', 'SW2', 600, 200, (n) => (n.config.stp!.enabled = false));
    b.link(s1, 'gi1/0/23', s2, 'gi1/0/23');
    b.link(s1, 'gi1/0/24', s2, 'gi1/0/24');
    const a = b.add('pc', 'A', 100, 300), c = b.add('pc', 'C', 700, 300);
    b.link(a, 'eth0', s1, 'gi1/0/1');
    b.link(c, 'eth0', s2, 'gi1/0/1');
    b.host(a, 'eth0', '10.0.0.1', '255.0.0.0');
    b.host(c, 'eth0', '10.0.0.2', '255.0.0.0');
    const net = boot(b.build());
    ping(net, a, '10.0.0.2', 1);
    expect(net.alerts.has('storm')).toBe(true);
  });
});

describe('Hub', () => {
  it('çerçeveyi tüm portlara kopyalar; hedef olmayan NIC atar', () => {
    const b = new TopoBuilder();
    const h = b.add('hub', 'HUB', 400, 200);
    const pcs = ['A', 'B', 'C'].map((n, i) => b.add('pc', n, 200 + i * 200, 400));
    pcs.forEach((p, i) => { b.link(p, 'eth0', h, `p${i + 1}`); b.host(p, 'eth0', `10.0.0.${i + 1}`, '255.255.255.0'); });
    const t = b.build();
    t.devices.find((d) => d.id === h)!.config.hubCollisions = false;
    const net = boot(t);
    ping(net, pcs[0], '10.0.0.2', 1);
    net.clearCapture();
    ping(net, pcs[0], '10.0.0.2', 1);
    // unicast da C'ye ulaşır (hub adres bilmez)
    expect(net.capture.filter((c) => c.to.device === pcs[2]).length).toBeGreaterThan(0);
    expect(net.events.some((e) => e.deviceId === pcs[2] && e.text.includes('NIC filtresi'))).toBe(true);
  });

  it('eşzamanlı iletimde çarpışma olur ve CSMA/CD ile sonunda iletilir', () => {
    const b = new TopoBuilder();
    const h = b.add('hub', 'HUB', 400, 200);
    const pcs = ['A', 'B', 'C', 'D'].map((n, i) => b.add('pc', n, 200 + i * 150, 400));
    pcs.forEach((p, i) => { b.link(p, 'eth0', h, `p${i + 1}`); b.host(p, 'eth0', `10.0.0.${i + 1}`, '255.255.255.0'); });
    const net = boot(b.build());
    const res: number[] = [];
    l3(net, pcs[0]).ping('10.0.0.2', 1, (e) => e.type === 'done' && res.push(e.received));
    l3(net, pcs[2]).ping('10.0.0.4', 1, (e) => e.type === 'done' && res.push(e.received));
    net.runUntilIdle(600000);
    expect(net.capture.some((c) => c.status === 'collision')).toBe(true);
    expect(res).toEqual([1, 1]);
  });
});

describe('Bridge ve Repeater', () => {
  it('köprü aynı segmentteki trafiği filtreler', () => {
    const b = new TopoBuilder();
    const br = b.add('bridge', 'BR', 400, 200);
    const h1 = b.add('hub', 'H1', 200, 200, (n) => (n.config.hubCollisions = false));
    const h2 = b.add('hub', 'H2', 600, 200, (n) => (n.config.hubCollisions = false));
    b.link(h1, 'p8', br, 'p1');
    b.link(h2, 'p8', br, 'p2');
    const a = b.add('pc', 'A', 100, 400), a2 = b.add('pc', 'A2', 250, 400), c = b.add('pc', 'C', 600, 400);
    b.link(a, 'eth0', h1, 'p1'); b.link(a2, 'eth0', h1, 'p2'); b.link(c, 'eth0', h2, 'p1');
    b.host(a, 'eth0', '10.0.0.1', '255.255.255.0'); b.host(a2, 'eth0', '10.0.0.2', '255.255.255.0'); b.host(c, 'eth0', '10.0.0.3', '255.255.255.0');
    const net = boot(b.build());
    expect(ping(net, a, '10.0.0.3', 1).received).toBe(1);
    ping(net, a, '10.0.0.2', 1);
    net.clearCapture();
    ping(net, a, '10.0.0.2', 1);
    expect(net.capture.filter((x) => x.from.device === br).length).toBe(0);
    expect(net.events.some((e) => e.deviceId === br && e.text.includes('Filtreleme'))).toBe(true);
  });

  it('100 m’yi aşan kablo zayıflama kaybı yaratır, tekrarlayıcı ile düzelir', () => {
    const b = new TopoBuilder();
    const a = b.add('pc', 'A', 100, 300), c = b.add('pc', 'C', 700, 300);
    b.link(a, 'eth0', c, 'eth0', 'cat5e', { lengthM: 180 });
    b.host(a, 'eth0', '10.0.0.1', '255.255.255.0'); b.host(c, 'eth0', '10.0.0.2', '255.255.255.0');
    const net = boot(b.build());
    expect(net.linkStatus.get(b.topo.links[0].id)!.lossExtra).toBeGreaterThan(0.3);

    const b2 = new TopoBuilder();
    const x = b2.add('pc', 'A', 100, 300), r = b2.add('repeater', 'R', 400, 300), y = b2.add('pc', 'C', 700, 300);
    b2.link(x, 'eth0', r, 'in', 'cat5e', { lengthM: 90 });
    b2.link(r, 'out', y, 'eth0', 'cat5e', { lengthM: 90 });
    b2.host(x, 'eth0', '10.0.0.1', '255.255.255.0'); b2.host(y, 'eth0', '10.0.0.2', '255.255.255.0');
    const net2 = boot(b2.build());
    expect(ping(net2, x, '10.0.0.2', 3).received).toBe(3);
  });
});

function routed() {
  const b = new TopoBuilder();
  const r = b.add('router', 'R1', 400, 200);
  const a = b.add('pc', 'A', 200, 400), c = b.add('pc', 'C', 600, 400);
  b.link(a, 'eth0', r, 'gi0/0');
  b.link(c, 'eth0', r, 'gi0/1');
  b.ip(r, 'gi0/0', '192.168.1.1').ip(r, 'gi0/1', '192.168.2.1');
  b.host(a, 'eth0', '192.168.1.10', '255.255.255.0', '192.168.1.1');
  b.host(c, 'eth0', '192.168.2.10', '255.255.255.0', '192.168.2.1');
  return { b, r, a, c };
}

describe('Router', () => {
  it('iki farklı ağ arasında yönlendirir ve TTL düşürür', () => {
    const { b, a } = routed();
    const net = boot(b.build());
    const res = ping(net, a, '192.168.2.10', 2);
    expect(res.received).toBe(2);
    const reply = res.events.find((e) => e.type === 'reply') as any;
    expect(reply.ttl).toBe(127);
  });

  it('ağ geçidi yoksa farklı ağa ping başarısız', () => {
    const { b, a } = routed();
    b.node(a).config.gateway = '';
    const net = boot(b.build());
    const res = ping(net, a, '192.168.2.10', 1);
    expect(res.received).toBe(0);
    expect(res.events.some((e) => e.type === 'error')).toBe(true);
  });

  it('statik yönlendirme ve traceroute iki yönlendirici üzerinden', () => {
    const b = new TopoBuilder();
    const r1 = b.add('router', 'R1', 200, 200), r2 = b.add('router', 'R2', 600, 200);
    const a = b.add('pc', 'A', 100, 400), c = b.add('pc', 'C', 700, 400);
    b.link(r1, 'se0/0/0', r2, 'se0/0/0');
    b.ip(r1, 'se0/0/0', '10.0.0.1', '255.255.255.252').ip(r2, 'se0/0/0', '10.0.0.2', '255.255.255.252');
    b.link(a, 'eth0', r1, 'gi0/0'); b.ip(r1, 'gi0/0', '192.168.1.1');
    b.link(c, 'eth0', r2, 'gi0/0'); b.ip(r2, 'gi0/0', '192.168.2.1');
    b.host(a, 'eth0', '192.168.1.10', '255.255.255.0', '192.168.1.1');
    b.host(c, 'eth0', '192.168.2.10', '255.255.255.0', '192.168.2.1');
    const net0 = boot(b.build());
    expect(ping(net0, a, '192.168.2.10', 1).received).toBe(0); // yol yok
    b.node(r1).config.routes = [{ network: '192.168.2.0', mask: '255.255.255.0', nextHop: '10.0.0.2' }];
    b.node(r2).config.routes = [{ network: '192.168.1.0', mask: '255.255.255.0', nextHop: '10.0.0.1' }];
    const net = boot(b.build());
    expect(ping(net, a, '192.168.2.10', 1).received).toBe(1);
    expect(net.capture.some((x) => x.frame.l2.type === 'ppp')).toBe(true);
    const tr = trace(net, a, '192.168.2.10');
    const hops = tr.filter((e) => e.type === 'hop') as any[];
    expect(hops.map((h) => h.from)).toEqual(['192.168.1.1', '10.0.0.2', '192.168.2.10']);
  });

  it('DHCP sunucusu adres dağıtır', () => {
    const { b, r, a } = routed();
    b.iface(r, 'gi0/0', { dhcpPool: { enabled: true, start: '192.168.1.100', end: '192.168.1.110', mask: '255.255.255.0', gateway: '192.168.1.1', dns: '8.8.8.8', leaseSec: 3600 } });
    b.iface(a, 'eth0', { addressing: 'dhcp', ip: undefined });
    const net = boot(b.build());
    const s = l3(net, a).ipSummary()[0];
    expect(s.ip).toBe('192.168.1.100');
    expect(l3(net, a).gateway()).toBe('192.168.1.1');
    expect(ping(net, a, '192.168.2.10', 1).received).toBe(1);
  });

  it('DHCP sunucusu yoksa APIPA atanır', () => {
    const { b, a } = routed();
    b.iface(a, 'eth0', { addressing: 'dhcp' });
    const net = boot(b.build());
    expect(l3(net, a).ipSummary()[0].ip?.startsWith('169.254.')).toBe(true);
  });

  it('NAT/PAT iç adresleri dış arayüz adresine çevirir', () => {
    const b = new TopoBuilder();
    const r = b.add('router', 'R1', 400, 200, (n) => (n.config.natEnabled = true));
    const a = b.add('pc', 'A', 200, 400), srv = b.add('server', 'WEB', 600, 400);
    b.link(a, 'eth0', r, 'gi0/0'); b.link(srv, 'eth0', r, 'gi0/1');
    b.iface(r, 'gi0/0', { ip: '192.168.1.1', mask: '255.255.255.0', nat: 'inside' });
    b.iface(r, 'gi0/1', { ip: '203.0.113.1', mask: '255.255.255.0', nat: 'outside' });
    b.host(a, 'eth0', '192.168.1.10', '255.255.255.0', '192.168.1.1');
    b.host(srv, 'eth0', '203.0.113.80', '255.255.255.0', '203.0.113.1');
    const net = boot(b.build());
    expect(ping(net, a, '203.0.113.80', 1).received).toBe(1);
    const seenAtServer = net.capture.filter((c) => c.to.device === srv && c.frame.payload.kind === 'IPv4');
    expect(seenAtServer.every((c) => (c.frame.payload as any).src === '203.0.113.1')).toBe(true);
    expect(l3(net, r).nat.length).toBeGreaterThan(0);
    const ev = tcp(net, a, '203.0.113.80', 80);
    expect(ev.some((e) => e.type === 'data')).toBe(true);
  });

  it('güvenlik duvarı ICMP’yi engeller', () => {
    const { b, r, a } = routed();
    b.node(r).config.firewall = [{ id: 'f1', action: 'deny', proto: 'icmp', src: 'any', dst: '192.168.2.0/24' }];
    const net = boot(b.build());
    expect(ping(net, a, '192.168.2.10', 1).received).toBe(0);
  });

  it('router-on-a-stick: alt arayüzlerle VLAN’lar arası yönlendirme', () => {
    const b = new TopoBuilder();
    const sw = b.add('switch', 'SW', 400, 300);
    const r = b.add('router', 'R', 400, 100);
    const a = b.add('pc', 'A', 200, 500), c = b.add('pc', 'C', 600, 500);
    b.link(r, 'gi0/0', sw, 'gi1/0/24');
    b.iface(sw, 'gi1/0/24', { mode: 'trunk' });
    b.link(a, 'eth0', sw, 'gi1/0/1'); b.iface(sw, 'gi1/0/1', { vlan: 10 });
    b.link(c, 'eth0', sw, 'gi1/0/2'); b.iface(sw, 'gi1/0/2', { vlan: 20 });
    b.iface(r, 'gi0/0', { subifs: [{ vlan: 10, ip: '10.10.0.1', mask: '255.255.255.0' }, { vlan: 20, ip: '10.20.0.1', mask: '255.255.255.0' }] });
    b.host(a, 'eth0', '10.10.0.5', '255.255.255.0', '10.10.0.1');
    b.host(c, 'eth0', '10.20.0.5', '255.255.255.0', '10.20.0.1');
    const net = boot(b.build());
    expect(ping(net, a, '10.20.0.5', 1).received).toBe(1);
  });
});

describe('Sunucu servisleri', () => {
  it('DNS çözümleme + HTTP + kapalı port RST', () => {
    const b = new TopoBuilder();
    const sw = b.add('switch', 'SW', 400, 200);
    const a = b.add('pc', 'A', 200, 400), srv = b.add('server', 'SRV', 600, 400);
    b.link(a, 'eth0', sw, 'gi1/0/1'); b.link(srv, 'eth0', sw, 'gi1/0/2');
    b.host(a, 'eth0', '10.0.0.10', '255.255.255.0', undefined, '10.0.0.53');
    b.host(srv, 'eth0', '10.0.0.53', '255.255.255.0');
    b.cfg(srv, (n) => { n.config.services!.dns = true; n.config.dnsRecords = [{ name: 'www.netlab.local', type: 'A', value: '10.0.0.53' }]; });
    const net = boot(b.build());
    expect(ping(net, a, 'www.netlab.local', 1).received).toBe(1);
    expect(net.achievements.has(`dns:${a}:www.netlab.local`)).toBe(true);
    const ev = tcp(net, a, 'www.netlab.local', 80);
    expect(ev.map((e) => e.type)).toEqual(['connecting', 'connected', 'data', 'closed']);
    const ftp = tcp(net, a, '10.0.0.53', 21, 'FTP');
    expect(ftp.some((e) => e.type === 'refused')).toBe(true);
    expect(ping(net, a, 'yok.netlab.local', 1).received).toBe(0);
  });

  it('IP çakışması gratuitous ARP ile tespit edilir', () => {
    const { b, p1, p2 } = twoPcSwitch();
    b.ip(p2, 'eth0', '192.168.1.10');
    const net = boot(b.build());
    expect([...net.alerts.keys()].some((k) => k.startsWith('ipconf-'))).toBe(true);
    void p1;
  });
});

describe('Kablosuz', () => {
  it('istemci AP üzerinden kablolu sunucuya ulaşır; yanlış parola ilişkilendirmeyi engeller', () => {
    const b = new TopoBuilder();
    const ap = b.add('access-point', 'AP', 400, 200);
    const sw = b.add('switch', 'SW', 400, 50);
    const srv = b.add('server', 'SRV', 700, 50);
    const ph = b.add('smartphone', 'Tel', 450, 300);
    b.link(ap, 'eth0', sw, 'gi1/0/1'); b.link(srv, 'eth0', sw, 'gi1/0/2');
    const wl = b.link(ph, 'wlan0', ap, 'wlan0');
    b.host(srv, 'eth0', '10.0.0.1', '255.255.255.0');
    b.host(ph, 'wlan0', '10.0.0.50', '255.255.255.0');
    const net = boot(b.build());
    expect(net.linkStatus.get(wl)!.up).toBe(true);
    expect(ping(net, ph, '10.0.0.1', 1).received).toBe(1);
    b.iface(ph, 'wlan0', { psk: 'yanlis' });
    const net2 = boot(b.build());
    expect(net2.linkStatus.get(wl)!.up).toBe(false);
    expect(net2.linkStatus.get(wl)!.reason).toContain('parola');
  });

  it('kapsama dışındaki istemci bağlanamaz', () => {
    const b = new TopoBuilder();
    const ap = b.add('access-point', 'AP', 0, 0);
    const ph = b.add('smartphone', 'Tel', 2000, 0);
    const wl = b.link(ph, 'wlan0', ap, 'wlan0');
    const net = boot(b.build());
    expect(net.linkStatus.get(wl)!.up).toBe(false);
  });

  it('kablosuz yönlendirici DHCP + NAT ile istemciye adres verir', () => {
    const b = new TopoBuilder();
    const wr = b.add('wireless-router', 'WR', 400, 200);
    const lp = b.add('laptop', 'Laptop', 450, 350);
    b.link(lp, 'wlan0', wr, 'wlan0');
    const net = boot(b.build());
    const s = l3(net, lp).ipSummary().find((x) => x.ifc.id === 'wlan0')!;
    expect(s.ip).toBe('192.168.1.100');
    expect(ping(net, lp, '192.168.1.1', 1).received).toBe(1);
  });
});

describe('VPN', () => {
  it('siteler arası tünel ESP ile şifreli taşır; yanlış anahtar reddedilir', () => {
    const make = (pskB: string) => {
      const b = new TopoBuilder();
      const v1 = b.add('vpn-router', 'VPN-A', 200, 200), v2 = b.add('vpn-router', 'VPN-B', 800, 200);
      const isp = b.add('router', 'ISS', 500, 100);
      const a = b.add('pc', 'A', 100, 400), c = b.add('pc', 'C', 900, 400);
      b.link(v1, 'wan', isp, 'gi0/0'); b.link(v2, 'wan', isp, 'gi0/1');
      b.ip(isp, 'gi0/0', '198.51.100.1').ip(isp, 'gi0/1', '203.0.113.1');
      b.iface(v1, 'wan', { addressing: 'static', ip: '198.51.100.2', mask: '255.255.255.0' });
      b.iface(v2, 'wan', { addressing: 'static', ip: '203.0.113.2', mask: '255.255.255.0' });
      b.iface(v1, 'br-lan', { ip: '10.1.0.1', mask: '255.255.255.0' });
      b.iface(v2, 'br-lan', { ip: '10.2.0.1', mask: '255.255.255.0' });
      b.cfg(v1, (n) => { n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '198.51.100.1' }]; n.config.vpn = { enabled: true, peerIp: '203.0.113.2', localNet: '10.1.0.0/24', remoteNet: '10.2.0.0/24', psk: 'gizli' }; });
      b.cfg(v2, (n) => { n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '203.0.113.1' }]; n.config.vpn = { enabled: true, peerIp: '198.51.100.2', localNet: '10.2.0.0/24', remoteNet: '10.1.0.0/24', psk: pskB }; });
      b.link(a, 'eth0', v1, 'lan1'); b.link(c, 'eth0', v2, 'lan1');
      b.host(a, 'eth0', '10.1.0.10', '255.255.255.0', '10.1.0.1');
      b.host(c, 'eth0', '10.2.0.10', '255.255.255.0', '10.2.0.1');
      return { b, a, isp };
    };
    const ok = make('gizli');
    const net = boot(ok.b.build());
    expect(ping(net, ok.a, '10.2.0.10', 1).received).toBe(1);
    const atIsp = net.capture.filter((c) => c.to.device === ok.isp && c.frame.payload.kind === 'IPv4');
    expect(atIsp.length).toBeGreaterThan(0);
    expect(atIsp.every((c) => (c.frame.payload as any).protocol === 'ESP')).toBe(true);
    const bad = make('baska');
    const net2 = boot(bad.b.build());
    expect(ping(net2, bad.a, '10.2.0.10', 1).received).toBe(0);
  });
});

describe('Erişim teknolojileri', () => {
  it('ONT–OLT fiber üzerinden ev yönlendiricisi ISS’ten DHCP alır ve internete çıkar', () => {
    const b = new TopoBuilder();
    const bng = b.add('router', 'ISS-BNG', 400, 50);
    const olt = b.add('olt', 'OLT', 400, 150);
    const ont = b.add('ont', 'ONT', 400, 300);
    const wr = b.add('wireless-router', 'Ev', 400, 420);
    const pc = b.add('pc', 'PC', 300, 550);
    const web = b.add('server', 'WEB', 700, 50);
    b.link(bng, 'gi0/3', olt, 'uplink');
    b.link(olt, 'pon1', ont, 'pon');
    b.link(ont, 'lan1', wr, 'wan');
    b.link(pc, 'eth0', wr, 'lan1');
    b.link(web, 'eth0', bng, 'gi0/0');
    b.iface(bng, 'gi0/3', { ip: '100.64.0.1', mask: '255.255.255.0', dhcpPool: { enabled: true, start: '100.64.0.10', end: '100.64.0.99', mask: '255.255.255.0', gateway: '100.64.0.1', dns: '93.184.0.53', leaseSec: 3600 } });
    b.ip(bng, 'gi0/0', '93.184.0.1');
    b.host(web, 'eth0', '93.184.0.53', '255.255.255.0', '93.184.0.1');
    b.cfg(web, (n) => { n.config.services!.dns = true; n.config.dnsRecords = [{ name: 'site.example', type: 'A', value: '93.184.0.53' }]; });
    b.iface(pc, 'eth0', { addressing: 'dhcp' });
    const net = boot(b.build());
    expect(l3(net, wr).ipSummary().find((x) => x.ifc.id === 'wan')!.ip).toBe('100.64.0.10');
    expect(l3(net, pc).ipSummary()[0].ip).toBe('192.168.1.100');
    expect(ping(net, pc, 'site.example', 1).received).toBe(1);
    expect(net.events.some((e) => e.deviceId === ont && e.text.includes('Optik'))).toBe(true);
  });

  it('DSL modem–DSLAM üzerinden bağlantı; hat uzunluğu senkron hızını düşürür', () => {
    const b = new TopoBuilder();
    const ds = b.add('dslam', 'DSLAM', 400, 100);
    const md = b.add('modem', 'Modem', 400, 300);
    const l1 = b.link(md, 'dsl', ds, 'dsl1', 'phone', { lengthM: 300 });
    const net = boot(b.build());
    const near = net.linkStatus.get(l1)!.speedMbps;
    b.topo.links[0].lengthM = 2500;
    const net2 = boot(b.build());
    expect(net2.linkStatus.get(l1)!.speedMbps).toBeLessThan(near);
  });

  it('mesh düğümleri omurga üzerinden köprüler', () => {
    const b = new TopoBuilder();
    const m1 = b.add('mesh-node', 'Mesh-1', 100, 100), m2 = b.add('mesh-node', 'Mesh-2', 400, 100), m3 = b.add('mesh-node', 'Mesh-3', 250, 300);
    b.link(m1, 'mesh0', m2, 'mesh0'); b.link(m2, 'mesh0', m3, 'mesh0'); b.link(m3, 'mesh0', m1, 'mesh0');
    const srv = b.add('server', 'S', 0, 100);
    b.link(srv, 'eth0', m1, 'eth0');
    const ph = b.add('smartphone', 'Tel', 420, 160);
    b.link(ph, 'wlan0', m2, 'wlan0');
    b.host(srv, 'eth0', '10.0.0.1', '255.255.255.0');
    b.host(ph, 'wlan0', '10.0.0.2', '255.255.255.0');
    const net = boot(b.build());
    expect([...net.stpStates.values()].some((s) => s.state === 'blocking')).toBe(true);
    expect(ping(net, ph, '10.0.0.1', 1).received).toBe(1);
  });

  it('ağ geçidi Ethernet ↔ seri (PPP) dönüşümü yapar', () => {
    const b = new TopoBuilder();
    const gw = b.add('gateway', 'GW', 300, 200), r = b.add('router', 'R', 600, 200);
    const a = b.add('pc', 'A', 200, 400), c = b.add('pc', 'C', 700, 400);
    b.link(gw, 'ser0', r, 'se0/0/0');
    b.ip(gw, 'ser0', '10.0.0.1', '255.255.255.252').ip(r, 'se0/0/0', '10.0.0.2', '255.255.255.252');
    b.link(a, 'eth0', gw, 'eth0'); b.ip(gw, 'eth0', '192.168.1.1');
    b.link(c, 'eth0', r, 'gi0/0'); b.ip(r, 'gi0/0', '192.168.2.1');
    b.cfg(gw, (n) => (n.config.routes = [{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.0.2' }]));
    b.cfg(r, (n) => (n.config.routes = [{ network: '192.168.1.0', mask: '255.255.255.0', nextHop: '10.0.0.1' }]));
    b.host(a, 'eth0', '192.168.1.10', '255.255.255.0', '192.168.1.1');
    b.host(c, 'eth0', '192.168.2.10', '255.255.255.0', '192.168.2.1');
    const net = boot(b.build());
    expect(ping(net, a, '192.168.2.10', 1).received).toBe(1);
  });

  it('brouter IP trafiğini yönlendirir, diğerini köprüler', () => {
    const b = new TopoBuilder();
    const br = b.add('brouter', 'BR', 400, 200);
    const a = b.add('pc', 'A', 200, 400), c = b.add('pc', 'C', 600, 400);
    b.link(a, 'eth0', br, 'eth0'); b.link(c, 'eth0', br, 'eth1');
    b.ip(br, 'eth0', '192.168.1.1').ip(br, 'eth1', '192.168.2.1');
    b.host(a, 'eth0', '192.168.1.10', '255.255.255.0', '192.168.1.1');
    b.host(c, 'eth0', '192.168.2.10', '255.255.255.0', '192.168.2.1');
    const net = boot(b.build());
    expect(ping(net, a, '192.168.2.10', 1).received).toBe(1);
    expect(net.events.some((e) => e.deviceId === br && e.text.startsWith('Yönlendirme'))).toBe(true);
  });
});

describe('Bağlantı arızaları', () => {
  it('kablo çıkarılınca ping başarısız; paket kaybı %100 hiçbir şey iletmez', () => {
    const { b, p1 } = twoPcSwitch();
    b.topo.links[0].up = false;
    const net = boot(b.build());
    expect(ping(net, p1, '192.168.1.20', 1).received).toBe(0);
    const t2 = twoPcSwitch();
    t2.b.topo.links[1].lossPct = 100;
    const net2 = boot(t2.b.build());
    expect(ping(net2, t2.p1, '192.168.1.20', 1).received).toBe(0);
    expect(net2.capture.some((c) => c.status === 'lost')).toBe(true);
  });
});
