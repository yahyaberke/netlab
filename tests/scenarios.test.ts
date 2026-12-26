import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/sim/scenarios';
import type { Topology } from '../src/sim/types';
import { boot, l3, ping, tcp } from './helpers';

const sc = (id: string) => SCENARIOS.find((s) => s.id === id)!;
const id = (t: Topology, name: string) => t.devices.find((d) => d.name === name)!.id;
const node = (t: Topology, name: string) => t.devices.find((d) => d.name === name)!;

describe('Hazır senaryolar', () => {
  it('16 senaryonun tamamı hatasız kurulur', () => {
    expect(SCENARIOS.length).toBe(16);
    for (const s of SCENARIOS) {
      const t = s.build();
      const net = boot(t);
      expect(net.devices.size).toBe(t.devices.length);
    }
  });

  it('İki bilgisayar: kullanıcı IP verince hedefler tamamlanır', () => {
    const s = sc('iki-pc');
    const t = s.build();
    Object.assign(node(t, 'PC2').ifaces.eth0, { addressing: 'static', ip: '192.168.1.20', mask: '255.255.255.0' });
    const net = boot(t);
    ping(net, id(t, 'PC1'), '192.168.1.20', 1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Hub ve Switch', () => {
    const s = sc('hub-switch');
    const t = s.build();
    const net = boot(t);
    expect(ping(net, id(t, 'H-A'), '10.0.1.3', 1).received).toBe(1);
    expect(ping(net, id(t, 'S-A'), '10.0.2.3', 1).received).toBe(1);
    expect(s.goals[0].check(net, t) && s.goals[1].check(net, t)).toBe(true);
  });

  it('Router iki ağ: arayüz yapılandırılınca çalışır', () => {
    const s = sc('router-iki-ag');
    const t = s.build();
    expect(ping(boot(t), id(t, 'A1'), '192.168.20.100', 1).received).toBe(0);
    Object.assign(node(t, 'R1').ifaces['gi0/1'], { ip: '192.168.20.1', mask: '255.255.255.0' });
    const net = boot(t);
    expect(ping(net, id(t, 'A1'), '192.168.20.100', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('DSL ile internet: DNS vekili + NAT + HTTP', () => {
    const s = sc('modem-internet');
    const t = s.build();
    const net = boot(t);
    const ev = tcp(net, id(t, 'Ev-PC'), 'web.netlab.tr', 80);
    expect(ev.some((e) => e.type === 'data')).toBe(true);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Fiber: kablo bağlanınca ev yönlendiricisi adres alır', () => {
    const s = sc('fiber-ont');
    const t = s.build();
    t.links.push({ id: 'lx', a: { device: id(t, 'ONT-Ev'), port: 'lan1' }, b: { device: id(t, 'Ev Router'), port: 'wan' }, cable: 'cat6', lengthM: 5, lossPct: 0, delayMs: 0, up: true });
    const net = boot(t);
    expect(ping(net, id(t, 'Laptop'), '203.0.113.80', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Mesh', () => {
    const s = sc('mesh');
    const t = s.build();
    const net = boot(t);
    expect(ping(net, id(t, 'Telefon'), '192.168.1.1', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('VPN: karşı uç yapılandırılınca tünel çalışır', () => {
    const s = sc('vpn');
    const t = s.build();
    expect(ping(boot(t), id(t, 'İST-PC'), '10.2.0.20', 1).received).toBe(0);
    Object.assign(node(t, 'VPN-Ankara').config.vpn!, { enabled: true, psk: 'NetLab-Tunel-2026' });
    const net = boot(t);
    expect(ping(net, id(t, 'İST-PC'), '10.2.0.20', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('VLAN: port atanınca VLAN’lar arası yönlendirme çalışır', () => {
    const s = sc('vlan');
    const t = s.build();
    node(t, 'SW-Kat1').ifaces['gi1/0/4'].vlan = 20;
    const net = boot(t);
    expect(ping(net, id(t, 'Satış-1'), '10.10.0.12', 1).received).toBe(1);
    expect(ping(net, id(t, 'Satış-1'), '10.20.0.12', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('DHCP: havuz tanımlanınca istemciler adres alır', () => {
    const s = sc('dhcp');
    const t = s.build();
    node(t, 'R-DHCP').ifaces['gi0/0'].dhcpPool = { enabled: true, start: '172.16.0.100', end: '172.16.0.150', mask: '255.255.255.0', gateway: '172.16.0.1', dns: '', leaseSec: 3600 };
    const net = boot(t);
    expect(l3(net, id(t, 'PC-1')).ipSummary()[0].ip).toMatch(/^172\.16\.0\.1\d\d$/);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('DNS: kayıt eklenince çözümleme ve HTTP', () => {
    const s = sc('dns');
    const t = s.build();
    node(t, 'DNS-Sunucu').config.dnsRecords!.push({ name: 'intranet.okul.local', type: 'A', value: '10.0.0.80' });
    node(t, 'İstemci').config.dns = '10.0.0.53';
    const net = boot(t);
    expect(tcp(net, id(t, 'İstemci'), 'intranet.okul.local', 80).some((e) => e.type === 'data')).toBe(true);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('NAT: etkinleştirilince dış sunucuya ulaşılır', () => {
    const s = sc('nat');
    const t = s.build();
    expect(ping(boot(t), id(t, 'İç-1'), '203.0.113.50', 1).received).toBe(0);
    node(t, 'R-Sınır').config.natEnabled = true;
    const net = boot(t);
    expect(ping(net, id(t, 'İç-1'), '203.0.113.50', 1).received).toBe(1);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Küçük ofis', () => {
    const s = sc('kucuk-ofis');
    const t = s.build();
    const net = boot(t);
    expect(ping(net, id(t, 'Muhasebe-PC'), '192.168.50.20', 1).received).toBe(1);
    expect(tcp(net, id(t, 'Muhasebe-PC'), 'web.netlab.tr', 80).some((e) => e.type === 'data')).toBe(true);
    expect(l3(net, id(t, 'Misafir-Laptop')).ipSummary().find((x) => x.ifc.id === 'wlan0')!.ip).toMatch(/^192\.168\.50\./);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Okul laboratuvarı', () => {
    const s = sc('okul-lab');
    const t = s.build();
    const net = boot(t);
    expect(tcp(net, id(t, 'Öğrenci-01'), 'eokul.lab', 80).some((e) => e.type === 'data')).toBe(true);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('Kurumsal: STP, VLAN’lar arası, güvenlik duvarı', () => {
    const s = sc('kurumsal');
    const t = s.build();
    const net = boot(t);
    expect(ping(net, id(t, 'Personel-3'), '10.10.0.10', 1).received).toBe(1);
    expect(ping(net, id(t, 'Misafir'), '10.10.0.10', 1).received).toBe(1);
    const ssh = tcp(net, id(t, 'Misafir'), '10.10.0.10', 22, 'SSH');
    expect(ssh.some((e) => e.type === 'data')).toBe(false);
    const ssh2 = tcp(net, id(t, 'Personel-1'), '10.10.0.10', 22, 'SSH');
    expect(ssh2.some((e) => e.type === 'data')).toBe(true);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });

  it('İSS altyapısı', () => {
    const s = sc('iss');
    const t = s.build();
    const net = boot(t);
    expect(tcp(net, id(t, 'Abone-PC'), 'www.netlab.tr', 80).some((e) => e.type === 'data')).toBe(true);
    expect(s.goals.every((g) => g.check(net, t))).toBe(true);
  });
});
