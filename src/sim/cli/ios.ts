// Ağ cihazı komut satırı — Cisco IOS'a BENZER sözdizimi (gerçek IOS değildir).
// Gösterim komutları simülasyon motorundaki canlı durumu sorgular;
// yapılandırma komutları topolojiyi değiştirir (geri al ile geri alınabilir).
import { DEVICES } from '../catalog';
import { broadcastOf, intToIp, ipToInt, isValidIp, isValidMask, maskToPrefix, networkOf } from '../ip';
import { L3Device } from '../devices/l3';
import { L2Device } from '../devices/l2';
import type { DeviceNode, IfaceConfig } from '../types';
import { normIf, pad, tokenize, type CliContext, type CliSession } from './common';

type Mode = 'user' | 'priv' | 'config' | 'if' | 'vlan' | 'dhcp';

export function createIosCli(ctx: CliContext): CliSession {
  let mode: Mode = 'user';
  let curIf: string | null = null; // port id (veya "port.vlan")
  let curVlan: number | null = null;
  let curPool: string | null = null; // ifc id
  let aborted = false;
  const w = ctx.write;
  const dev = () => ctx.net.devices.get(ctx.deviceId)!;
  const node = () => dev().node;
  const def = () => DEVICES[node().type];
  const isL3 = () => dev() instanceof L3Device;
  const isL2 = () => dev() instanceof L2Device;
  const host = () => (node().config.hostname || node().name).replace(/\s+/g, '-');

  const findIf = (s: string): string | null => {
    const want = normIf(s);
    const [base, sub] = want.split('.');
    for (const p of def().ports) if (normIf(p.id) === base || normIf(p.name.split(' ')[0]) === base) return sub ? `${p.id}.${sub}` : p.id;
    for (const g of def().bridgeGroups ?? []) if (normIf(g.id) === base || base === 'bvi1' || base === 'br0') return g.id;
    return null;
  };

  const mutateIf = (fn: (c: IfaceConfig, n: DeviceNode) => void) => {
    if (!curIf) return;
    const [base, sub] = curIf.split('.');
    ctx.mutate((n) => {
      if (sub) {
        const parent = (n.ifaces[base] = n.ifaces[base] ?? { enabled: true });
        parent.subifs = parent.subifs ?? [];
        let s = parent.subifs.find((x) => x.vlan === Number(sub));
        if (!s) { s = { vlan: Number(sub), ip: '', mask: '' }; parent.subifs.push(s); }
        const tmp: IfaceConfig = { enabled: true, ip: s.ip, mask: s.mask };
        fn(tmp, n);
        s.ip = tmp.ip ?? '';
        s.mask = tmp.mask ?? '';
      } else {
        n.ifaces[base] = n.ifaces[base] ?? { enabled: true };
        fn(n.ifaces[base], n);
      }
    });
  };

  // ───────────── show komutları ─────────────
  const show: Record<string, (a: string[]) => void> = {
    version() {
      w(`NetLabOS (simülasyon) — ${def().en} ${node().config.model}`);
      w('Bu yazılım Cisco IOS değildir; IOS benzeri komutları eğitim amacıyla taklit eder.');
      w(`Çalışma süresi: ${Math.floor(ctx.net.time / 1000)} sn (simülasyon zamanı)`);
      w(`${def().ports.length} fiziksel arayüz.`);
    },
    'ip route'() {
      if (!isL3()) return notSup();
      const d = dev() as L3Device;
      w('Kodlar: C - doğrudan bağlı, L - yerel, S - statik, * - varsayılan aday, D* - DHCP varsayılanı', 'dim');
      w('');
      const rs = d.routes();
      const def0 = rs.find((r) => r.mask === '0.0.0.0');
      w(def0 ? `Son çare ağ geçidi: ${def0.nextHop} → ağ 0.0.0.0` : 'Son çare ağ geçidi ayarlanmamış');
      w('');
      for (const r of rs.sort((a, b) => ipToInt(a.network) - ipToInt(b.network) || maskToPrefix(a.mask) - maskToPrefix(b.mask))) {
        const ifn = d.ifById(r.ifId)?.name ?? r.ifId;
        if (r.type === 'C') w(`C     ${r.network}/${maskToPrefix(r.mask)} doğrudan bağlı, ${ifn}`);
        else if (r.type === 'L') w(`L     ${r.network}/32 doğrudan bağlı, ${ifn}`);
        else w(`${pad(r.type, 6)}${r.network}/${maskToPrefix(r.mask)} [${r.ad}/0] via ${r.nextHop}, ${ifn}`);
      }
    },
    'ip interface brief'() {
      if (!isL3()) {
        w(`${pad('Interface', 22)}${pad('Status', 12)}Protocol`, 'dim');
        for (const p of def().ports) {
          const c = node().ifaces[p.id];
          const up = ctx.net.portUp(node().id, p.id);
          w(`${pad(p.name, 22)}${pad(c?.enabled === false ? 'admin down' : up ? 'up' : 'down', 12)}${up ? 'up' : 'down'}`);
        }
        return;
      }
      const d = dev() as L3Device;
      w(`${pad('Interface', 20)}${pad('IP-Address', 17)}${pad('OK?', 5)}${pad('Method', 8)}${pad('Status', 22)}Protocol`, 'dim');
      for (const s of d.ipSummary()) {
        const st = s.ifc.cfg.enabled === false ? 'administratively down' : s.up ? 'up' : 'down';
        w(`${pad(s.ifc.name, 20)}${pad(s.ip ?? 'unassigned', 17)}${pad('YES', 5)}${pad(s.dhcp ? 'DHCP' : s.ip ? 'manual' : 'unset', 8)}${pad(st, 22)}${s.up ? 'up' : 'down'}`);
      }
    },
    arp() {
      if (!isL3()) return notSup();
      const d = dev() as L3Device;
      w(`${pad('Protocol', 10)}${pad('Address', 17)}${pad('Age(sn)', 9)}${pad('Hardware Addr', 20)}Interface`, 'dim');
      for (const s of d.ipSummary()) if (s.ip) w(`${pad('Internet', 10)}${pad(s.ip, 17)}${pad('-', 9)}${pad(s.ifc.mac, 20)}${s.ifc.name}`);
      for (const e of d.arpTable()) w(`${pad('Internet', 10)}${pad(e.ip, 17)}${pad(Math.floor((ctx.net.time - e.time) / 1000), 9)}${pad(e.mac, 20)}${d.ifById(e.ifId)?.name ?? e.ifId}`);
    },
    'ip nat translations'() {
      if (!isL3()) return notSup();
      const d = dev() as L3Device;
      w(`${pad('Pro', 6)}${pad('Inside global', 22)}${pad('Inside local', 22)}Outside global`, 'dim');
      if (!d.nat.length) w('(çeviri yok)', 'dim');
      for (const n of d.nat) w(`${pad(n.proto.toLowerCase(), 6)}${pad(`${n.outIp}:${n.outPort}`, 22)}${pad(`${n.inIp}:${n.inPort}`, 22)}${n.remote}`);
    },
    'ip dhcp binding'() {
      if (!isL3()) return notSup();
      const d = dev() as L3Device;
      w(`${pad('IP address', 18)}${pad('Hardware address', 20)}Lease expiration`, 'dim');
      if (!d.leases.size) w('(kiralama yok)', 'dim');
      for (const l of d.leases.values()) w(`${pad(l.ip, 18)}${pad(l.mac, 20)}${Math.round((l.expires - ctx.net.time) / 1000)} sn`);
    },
    'mac address-table'() {
      const tables = isL2() ? [(dev() as L2Device).l2] : isL3() ? [...(dev() as L3Device).bridges.values()] : [];
      if (!tables.length) return notSup();
      w('          Mac Address Table', 'dim');
      w('-------------------------------------------', 'dim');
      w(`${pad('Vlan', 6)}${pad('Mac Address', 20)}${pad('Type', 10)}Ports`, 'dim');
      let n = 0;
      for (const t of tables) for (const e of t.table.values()) {
        n++;
        w(`${pad(e.vlan || 1, 6)}${pad(e.mac, 20)}${pad(e.type.toUpperCase(), 10)}${dev().portName(e.att)}`);
      }
      w(`Toplam MAC adresi: ${n}`, 'dim');
    },
    'vlan brief'() {
      if (node().type !== 'switch') return notSup();
      w(`${pad('VLAN', 6)}${pad('Name', 20)}${pad('Status', 10)}Ports`, 'dim');
      w('---- ------------------- --------- -------------------------------', 'dim');
      for (const v of node().config.vlans ?? []) {
        const ports = def().ports.filter((p) => { const c = node().ifaces[p.id]; return (c?.mode ?? 'access') === 'access' && (c?.vlan ?? 1) === v.id; }).map((p) => p.name);
        const chunks: string[] = [];
        for (let i = 0; i < ports.length; i += 6) chunks.push(ports.slice(i, i + 6).join(', '));
        w(`${pad(v.id, 6)}${pad(v.name, 20)}${pad('active', 10)}${chunks[0] ?? ''}`);
        for (const c of chunks.slice(1)) w(`${' '.repeat(36)}${c}`);
      }
    },
    'interfaces status'() {
      w(`${pad('Port', 12)}${pad('Name', 12)}${pad('Status', 12)}${pad('Vlan', 7)}${pad('Duplex', 8)}${pad('Speed', 8)}Type`, 'dim');
      for (const p of def().ports) {
        const c = node().ifaces[p.id] ?? { enabled: true };
        const up = ctx.net.portUp(node().id, p.id);
        const ls = ctx.net.upLinksOf(node().id, p.id)[0];
        const sp = ls ? ctx.net.linkStatus.get(ls.id)?.speedMbps : undefined;
        const status = c.enabled === false ? 'disabled' : up ? 'connected' : 'notconnect';
        const vlan = c.mode === 'trunk' ? 'trunk' : c.vlan ?? (node().type === 'switch' ? 1 : '-');
        const duplex = p.halfDuplex ? 'a-half' : c.duplex && c.duplex !== 'auto' ? c.duplex : up ? 'a-full' : 'auto';
        const speed = up && sp ? (sp >= 1000 ? `a-${sp / 1000}G` : `a-${sp}`) : 'auto';
        w(`${pad(p.name.split(' ')[0], 12)}${pad((c.description ?? '').slice(0, 10), 12)}${pad(status, 12)}${pad(vlan, 7)}${pad(duplex, 8)}${pad(speed, 8)}${p.media === 'fiber' ? 'SFP' : p.media === 'copper' ? '10/100/1000BaseTX' : p.media}`);
      }
    },
    'spanning-tree'() {
      const b = ctx.net.stp.bridges.get(node().id);
      if (!b) { w(node().config.stp?.enabled === false ? 'Spanning tree bu cihazda devre dışı.' : 'Bu cihaz STP köprüsü değil.', 'warn'); return; }
      w('VLAN0001 (CST — tek yayılan ağaç)');
      w('  Spanning tree enabled protocol ieee (802.1D, durum geçişleri kısaltılmış)');
      w(`  Root ID    ${b.rootId}`);
      w(b.isRoot ? '             Bu köprü KÖK köprüdür (This bridge is the root)' : `             Cost ${b.rootCost}  Port ${dev().portName(b.rootPort ?? '')}`, b.isRoot ? 'ok' : 'out');
      w(`  Bridge ID  Priority ${b.priority}  Address ${b.mac}`);
      w('');
      w(`${pad('Interface', 22)}${pad('Role', 7)}${pad('Sts', 6)}${pad('Cost', 6)}Type`, 'dim');
      for (const [k, p] of ctx.net.stp.ports) {
        const [devId, att] = k.split('|');
        if (devId !== node().id) continue;
        const st = ctx.net.stpState(devId, att);
        const role = p.role === 'root' ? 'Root' : p.role === 'designated' ? 'Desg' : 'Altn';
        const sts = { forwarding: 'FWD', blocking: 'BLK', listening: 'LIS', learning: 'LRN', disabled: 'DIS' }[st];
        w(`${pad(dev().portName(att), 22)}${pad(role, 7)}${pad(sts, 6)}${pad(p.cost, 6)}${p.edge ? 'P2p Edge' : 'P2p'}`, st === 'blocking' ? 'warn' : 'out');
      }
    },
    'running-config'() {
      const n = node();
      w('Building configuration...', 'dim');
      w('!');
      w(`hostname ${host()}`);
      w('!');
      if (n.type === 'switch') for (const v of n.config.vlans ?? []) if (v.id !== 1) { w(`vlan ${v.id}`); w(` name ${v.name}`); w('!'); }
      if (n.config.stp && n.config.stp.enabled === false) w('no spanning-tree vlan 1');
      else if (n.config.stp && n.config.stp.priority !== 32768) w(`spanning-tree vlan 1 priority ${n.config.stp.priority}`);
      const names: [string, string][] = [...(def().bridgeGroups ?? []).map((g) => [g.id, g.name] as [string, string]), ...def().ports.map((p) => [p.id, p.name.split(' ')[0]] as [string, string])];
      for (const [id, name] of names) {
        const c = n.ifaces[id];
        if (!c) continue;
        w(`interface ${name}`);
        if (c.description) w(` description ${c.description}`);
        if (n.type === 'switch' && def().ports.some((p) => p.id === id)) {
          if (c.mode === 'trunk') { w(' switchport mode trunk'); if (c.allowedVlans && c.allowedVlans !== 'all') w(` switchport trunk allowed vlan ${c.allowedVlans}`); if (c.nativeVlan && c.nativeVlan !== 1) w(` switchport trunk native vlan ${c.nativeVlan}`); }
          else { w(' switchport mode access'); if ((c.vlan ?? 1) !== 1) w(` switchport access vlan ${c.vlan}`); }
          if (c.speed && c.speed !== 'auto') w(` speed ${c.speed}`);
          if (c.duplex && c.duplex !== 'auto') w(` duplex ${c.duplex}`);
        }
        if (c.addressing === 'dhcp') w(' ip address dhcp');
        else if (c.ip && c.mask) w(` ip address ${c.ip} ${c.mask}`);
        else if (isL3()) w(' no ip address');
        if (c.nat && c.nat !== 'none') w(` ip nat ${c.nat}`);
        if (c.enabled === false) w(' shutdown');
        w('!');
        for (const s of c.subifs ?? []) {
          w(`interface ${name}.${s.vlan}`);
          w(` encapsulation dot1Q ${s.vlan}`);
          if (s.ip) w(` ip address ${s.ip} ${s.mask}`);
          w('!');
        }
      }
      if (isL3()) {
        for (const [id, name] of names) {
          const p = n.ifaces[id]?.dhcpPool;
          if (!p?.enabled) continue;
          w(`ip dhcp pool ${name.replace(/\s+/g, '_')}`);
          w(` network ${networkOf(p.start, p.mask)} ${p.mask}  ! aralık ${p.start}–${p.end}`);
          if (p.gateway) w(` default-router ${p.gateway}`);
          if (p.dns) w(` dns-server ${p.dns}`);
          w('!');
        }
        if (n.config.natEnabled) {
          const out = names.find(([id]) => n.ifaces[id]?.nat === 'outside');
          w(`ip nat inside source list 1 interface ${out?.[1] ?? '?'} overload`);
        }
        for (const r of n.config.routes ?? []) w(`ip route ${r.network} ${r.mask} ${r.nextHop}`);
        if (n.config.vpn?.enabled) {
          w('! IPsec siteler arası tünel (basitleştirilmiş)');
          w(`crypto map NETLAB 10 peer ${n.config.vpn.peerIp}  local ${n.config.vpn.localNet}  remote ${n.config.vpn.remoteNet}`);
        }
      }
      w('!');
      w('end');
    },
    'power inline'() {
      if (!(dev() instanceof L2Device) || node().type !== 'switch') return notSup();
      const draw = (dev() as L2Device).poeDraw();
      const total = draw.reduce((a, b) => a + b.watts, 0);
      w(`Kullanılabilir: ${node().config.poeBudgetW ?? 370} W   Kullanılan: ${total.toFixed(1)} W   Kalan: ${((node().config.poeBudgetW ?? 370) - total).toFixed(1)} W`);
      w(`${pad('Interface', 14)}${pad('Oper', 8)}${pad('Power(W)', 10)}Device`, 'dim');
      for (const d of draw) w(`${pad(dev().portName(d.port), 14)}${pad('on', 8)}${pad(d.watts.toFixed(1), 10)}${d.device}`);
    },
    interfaces(a) {
      const ports = a.length ? [findIf(a.join(''))].filter(Boolean) as string[] : def().ports.map((p) => p.id);
      for (const pid of ports) {
        const p = def().ports.find((x) => x.id === pid.split('.')[0]);
        if (!p) continue;
        const up = ctx.net.portUp(node().id, p.id);
        const s = dev().stats.get(p.id) ?? { rx: 0, tx: 0, drop: 0 };
        w(`${p.name} is ${node().ifaces[p.id]?.enabled === false ? 'administratively down' : up ? 'up' : 'down'}, line protocol is ${up ? 'up' : 'down'}`, up ? 'ok' : 'warn');
        w(`  Hardware is ${p.media}, address is ${dev().mac(p.id)}`);
        w(`  ${s.rx} packets input, ${s.tx} packets output, ${s.drop} drops`);
      }
    },
  };

  function notSup() { w('% Bu komut bu cihaz türünde desteklenmiyor.', 'err'); }

  const runShow = (args: string[]) => {
    const joined = args.join(' ').toLowerCase()
      .replace(/^ip int(erface)? br(ief)?$/, 'ip interface brief')
      .replace(/^run(ning)?(-config)?$/, 'running-config')
      .replace(/^ip ro(ute)?$/, 'ip route')
      .replace(/^mac(-address-table| address-table)$/, 'mac address-table')
      .replace(/^vlan br(ief)?$/, 'vlan brief')
      .replace(/^int(erfaces)? status$/, 'interfaces status')
      .replace(/^span(ning-tree)?$/, 'spanning-tree')
      .replace(/^ip nat tr(anslations)?$/, 'ip nat translations')
      .replace(/^ip dhcp bind(ing)?$/, 'ip dhcp binding')
      .replace(/^ver(sion)?$/, 'version')
      .replace(/^power in(line)?$/, 'power inline');
    if (show[joined]) { show[joined]([]); return; }
    if (/^int(erfaces?)?\b/.test(joined)) { show.interfaces(args.slice(1)); return; }
    w('% Geçersiz show komutu. Örnekler: show ip route | show ip interface brief | show running-config | show mac address-table | show vlan brief | show interfaces status | show spanning-tree | show arp | show ip nat translations | show ip dhcp binding | show power inline | show version', 'err');
  };

  // ───────────── ping / traceroute ─────────────
  const doPing = (target: string, done: () => void) => {
    if (!isL3()) { w('% Bu cihazın IP yığını yok (2. katman cihazı); ping gönderemez.', 'err'); done(); return; }
    let line = '';
    (dev() as L3Device).ping(target, 5, (e) => {
      if (aborted) return;
      if (e.type === 'start') { w('Kesmek için Ctrl+C.', 'dim'); w(`${e.ip} adresine 5 adet ${e.bytes + 8 + 20} baytlık ICMP Echo gönderiliyor:`); }
      else if (e.type === 'reply') { line += '!'; }
      else if (e.type === 'timeout') line += '.';
      else if (e.type === 'unreachable') line += 'U';
      else if (e.type === 'ttl-exceeded') line += '&';
      else if (e.type === 'error') w(e.text, 'err');
      if (e.type === 'reply' || e.type === 'timeout' || e.type === 'unreachable' || e.type === 'ttl-exceeded') w(line, 'ok');
      if (e.type === 'done') {
        if (e.sent) w(`Başarı oranı %${Math.round((e.received / e.sent) * 100)} (${e.received}/${e.sent})${e.received ? `, gidiş-dönüş min/ort/maks = ${e.min.toFixed(2)}/${e.avg.toFixed(2)}/${e.max.toFixed(2)} ms` : ''}`, e.received ? 'ok' : 'warn');
        done();
      }
    });
  };
  const doTrace = (target: string, done: () => void) => {
    if (!isL3()) { w('% Bu cihaz traceroute gönderemez.', 'err'); done(); return; }
    (dev() as L3Device).traceroute(target, (e) => {
      if (aborted) return;
      if (e.type === 'start') { w('Kesmek için Ctrl+C.', 'dim'); w(`${e.target} yolu izleniyor`); }
      else if (e.type === 'hop') w(`  ${e.ttl} ${e.from ? `${e.from} ${(e.rtt ?? 0).toFixed(2)} ms` : '*'}`);
      else if (e.type === 'error') w(e.text, 'err');
      else if (e.type === 'done') done();
    });
  };

  // ───────────── yapılandırma komutları ─────────────
  function configCmd(t: string[], done: () => void): boolean {
    const neg = t[0] === 'no';
    const a = neg ? t.slice(1) : t;
    const k = a.map((x) => x.toLowerCase());
    if (k[0] === 'hostname' && a[1]) { ctx.mutate((n) => { n.config.hostname = a[1]; n.name = a[1]; }); done(); return true; }
    if (k[0] === 'interface' || k[0] === 'int') {
      const id = findIf(a.slice(1).join(''));
      if (!id) { w('% Geçersiz arayüz adı', 'err'); done(); return true; }
      curIf = id;
      mode = 'if';
      done();
      return true;
    }
    if (k[0] === 'vlan' && a[1] && node().type === 'switch') {
      const v = Number(a[1]);
      if (!(v >= 1 && v <= 4094)) { w('% VLAN 1-4094 aralığında olmalı', 'err'); done(); return true; }
      if (neg) { ctx.mutate((n) => { n.config.vlans = (n.config.vlans ?? []).filter((x) => x.id !== v || v === 1); }); done(); return true; }
      ctx.mutate((n) => { n.config.vlans = n.config.vlans ?? []; if (!n.config.vlans.some((x) => x.id === v)) n.config.vlans.push({ id: v, name: `VLAN${String(v).padStart(4, '0')}` }); n.config.vlans.sort((x, y) => x.id - y.id); });
      curVlan = v;
      mode = 'vlan';
      done();
      return true;
    }
    if (k[0] === 'ip' && k[1] === 'route' && isL3()) {
      const [net0, mask, nh] = a.slice(2);
      if (!isValidIp(net0) || !isValidMask(mask) || !isValidIp(nh)) { w('% Kullanım: ip route <ağ> <maske> <sonraki-atlama>', 'err'); done(); return true; }
      ctx.mutate((n) => {
        n.config.routes = (n.config.routes ?? []).filter((r) => !(r.network === net0 && r.mask === mask && r.nextHop === nh));
        if (!neg) n.config.routes.push({ network: net0, mask, nextHop: nh });
      });
      done();
      return true;
    }
    if (k[0] === 'ip' && k[1] === 'nat' && k[2] === 'inside' && k[3] === 'source' && isL3()) {
      ctx.mutate((n) => { n.config.natEnabled = !neg; });
      w(neg ? 'NAT/PAT devre dışı.' : 'NAT/PAT (overload) etkin: inside → outside arayüz adresine çevrilecek.', 'dim');
      done();
      return true;
    }
    if (k[0] === 'ip' && k[1] === 'dhcp' && k[2] === 'pool' && isL3()) {
      mode = 'dhcp';
      curPool = null;
      w('DHCP havuzu modu: "network <ağ> <maske>", "default-router <ip>", "dns-server <ip>" komutlarını kullanın.', 'dim');
      done();
      return true;
    }
    if (k[0] === 'spanning-tree' && node().config.stp) {
      if (neg) { ctx.mutate((n) => { n.config.stp = { ...n.config.stp!, enabled: false }; }); done(); return true; }
      const pi = k.indexOf('priority');
      if (pi > 0) {
        const p = Number(a[pi + 1]);
        if (!(p >= 0 && p <= 61440 && p % 4096 === 0)) { w('% Öncelik 0–61440 arasında ve 4096’nın katı olmalı', 'err'); done(); return true; }
        ctx.mutate((n) => { n.config.stp = { enabled: true, priority: p }; });
      } else ctx.mutate((n) => { n.config.stp = { ...n.config.stp!, enabled: true }; });
      done();
      return true;
    }
    return false;
  }

  function ifCmd(t: string[], done: () => void): boolean {
    const neg = t[0] === 'no';
    const a = neg ? t.slice(1) : t;
    const k = a.map((x) => x.toLowerCase());
    if (k[0] === 'shutdown' || k[0] === 'shut') { mutateIf((c) => { c.enabled = neg; }); w(`%LINK-5-CHANGED: ${curIf} durumu ${neg ? 'up' : 'administratively down'}`, 'dim'); done(); return true; }
    if (k[0] === 'description') { mutateIf((c) => { c.description = neg ? undefined : a.slice(1).join(' '); }); done(); return true; }
    if (k[0] === 'ip' && k[1] === 'address') {
      if (!isL3()) { w('% 2. katman portuna IP adresi atanamaz', 'err'); done(); return true; }
      if (neg) { mutateIf((c) => { c.ip = undefined; c.mask = undefined; c.addressing = 'static'; }); done(); return true; }
      if (k[2] === 'dhcp') { mutateIf((c) => { c.addressing = 'dhcp'; }); done(); return true; }
      const [ip, mask] = a.slice(2);
      if (!isValidIp(ip) || !isValidMask(mask)) { w('% Kullanım: ip address <ip> <maske>', 'err'); done(); return true; }
      if (ip === networkOf(ip, mask) || ip === broadcastOf(ip, mask)) { w('% Ağ veya yayın adresi bir arayüze atanamaz', 'err'); done(); return true; }
      const other = (dev() as L3Device).ifs().find((i) => i.id !== curIf && (dev() as L3Device).addr(i).ip && networkOf((dev() as L3Device).addr(i).ip!, (dev() as L3Device).addr(i).mask!) === networkOf(ip, mask));
      if (other) w(`% ${networkOf(ip, mask)} ağı ${other.name} ile çakışıyor`, 'warn');
      mutateIf((c) => { c.addressing = 'static'; c.ip = ip; c.mask = mask; });
      done();
      return true;
    }
    if (k[0] === 'ip' && k[1] === 'nat' && (k[2] === 'inside' || k[2] === 'outside')) { mutateIf((c) => { c.nat = neg ? 'none' : (k[2] as 'inside' | 'outside'); }); done(); return true; }
    if (k[0] === 'encapsulation' && k[1]?.startsWith('dot1q')) {
      const v = Number(a[2] ?? k[1].replace('dot1q', ''));
      if (!curIf?.includes('.')) { w('% Kapsülleme yalnızca alt arayüzde (ör. interface g0/0.10) ayarlanır', 'err'); done(); return true; }
      const base = curIf.split('.')[0];
      ctx.mutate((n) => {
        const p = n.ifaces[base];
        const s = p.subifs?.find((x) => x.vlan === Number(curIf!.split('.')[1]));
        if (s) s.vlan = v;
      });
      curIf = `${base}.${v}`;
      done();
      return true;
    }
    if (k[0] === 'switchport') {
      if (node().type !== 'switch') { w('% Bu port anahtarlama portu değil', 'err'); done(); return true; }
      if (k[1] === 'mode' && (k[2] === 'access' || k[2] === 'trunk')) { mutateIf((c) => { c.mode = k[2] as 'access' | 'trunk'; }); done(); return true; }
      if (k[1] === 'access' && k[2] === 'vlan') {
        const v = Number(a[3]);
        if (!(v >= 1 && v <= 4094)) { w('% Geçersiz VLAN', 'err'); done(); return true; }
        if (!(node().config.vlans ?? []).some((x) => x.id === v)) {
          ctx.mutate((n) => { n.config.vlans = [...(n.config.vlans ?? []), { id: v, name: `VLAN${String(v).padStart(4, '0')}` }].sort((x, y) => x.id - y.id); });
          w(`% Access VLAN mevcut değil. VLAN ${v} oluşturuldu.`, 'dim');
        }
        mutateIf((c) => { c.vlan = neg ? 1 : v; });
        done();
        return true;
      }
      if (k[1] === 'trunk' && k[2] === 'allowed' && k[3] === 'vlan') { mutateIf((c) => { c.allowedVlans = a.slice(4).join('') || 'all'; }); done(); return true; }
      if (k[1] === 'trunk' && k[2] === 'native' && k[3] === 'vlan') { mutateIf((c) => { c.nativeVlan = Number(a[4]) || 1; }); done(); return true; }
    }
    if (k[0] === 'speed') { mutateIf((c) => { c.speed = neg ? 'auto' : (k[1] as IfaceConfig['speed']); }); done(); return true; }
    if (k[0] === 'duplex') { mutateIf((c) => { c.duplex = neg ? 'auto' : (k[1] as IfaceConfig['duplex']); }); done(); return true; }
    if (k[0] === 'power' && k[1] === 'inline') { mutateIf((c) => { c.poe = !(k[2] === 'never' || neg); }); done(); return true; }
    return false;
  }

  function dhcpCmd(t: string[], done: () => void): boolean {
    const k = t.map((x) => x.toLowerCase());
    const d = dev() as L3Device;
    if (k[0] === 'network') {
      const [n0, m] = t.slice(1);
      if (!isValidIp(n0) || !isValidMask(m)) { w('% Kullanım: network <ağ> <maske>', 'err'); done(); return true; }
      const ifc = d.ifs().find((i) => { const ad = d.addr(i); return ad.ip && ad.mask === m && networkOf(ad.ip, ad.mask) === networkOf(n0, m); });
      if (!ifc) { w('% Bu ağda IP adresi olan bir arayüz yok', 'err'); done(); return true; }
      curPool = ifc.id;
      const ad = d.addr(ifc);
      const start = intToIp(ipToInt(networkOf(n0, m)) + 1), end = intToIp(ipToInt(broadcastOf(n0, m)) - 1);
      ctx.mutate((n) => { n.ifaces[ifc.id].dhcpPool = { enabled: true, start, end, mask: m, gateway: ad.ip!, dns: '', leaseSec: 86400 }; });
      w(`Havuz ${ifc.name} arayüzüne bağlandı: ${start} – ${end}`, 'dim');
      done();
      return true;
    }
    if ((k[0] === 'default-router' || k[0] === 'dns-server') && curPool) {
      const v = t[1];
      if (!isValidIp(v)) { w('% Geçersiz IP', 'err'); done(); return true; }
      ctx.mutate((n) => { const p = n.ifaces[curPool!].dhcpPool; if (p) { if (k[0] === 'default-router') p.gateway = v; else p.dns = v; } });
      done();
      return true;
    }
    return false;
  }

  const promptFor = () => {
    const h = host();
    switch (mode) {
      case 'user': return `${h}>`;
      case 'priv': return `${h}#`;
      case 'config': return `${h}(config)#`;
      case 'if': return `${h}(config-if)#`;
      case 'vlan': return `${h}(config-vlan)#`;
      case 'dhcp': return `${h}(dhcp-config)#`;
    }
  };

  return {
    prompt: () => promptFor() + ' ',
    banner: () => [
      `NetLab ${def().en} — IOS benzeri komut satırı (gerçek Cisco IOS değildir)`,
      'Başlamak için: enable → show ... | configure terminal. Yardım için "?" yazın.',
      '',
    ],
    exec(line, done) {
      aborted = false;
      const t = tokenize(line);
      if (!t.length) { done(); return; }
      let k0 = t[0].toLowerCase();
      if (k0 === '?' || k0 === 'help') {
        const lines: Record<Mode, string[]> = {
          user: ['enable — ayrıcalıklı moda geç', 'show ... — durum görüntüle', 'ping <hedef>', 'traceroute <hedef>'],
          priv: ['configure terminal — yapılandırma modu', 'show ip route | ip interface brief | running-config | arp | ip nat translations | ip dhcp binding', 'show mac address-table | vlan brief | interfaces status | spanning-tree | power inline | version', 'ping <hedef> | traceroute <hedef>', 'clear mac address-table | clear arp-cache | clear ip nat translation *', 'disable | exit'],
          config: ['hostname <ad>', 'interface <ad>   (ör. interface g0/0, interface g0/0.10)', 'ip route <ağ> <maske> <sonraki-atlama>', 'ip nat inside source list 1 interface <dış> overload', 'ip dhcp pool <ad>', 'vlan <no>', 'spanning-tree vlan 1 priority <n> | no spanning-tree vlan 1', 'do <komut>  |  exit  |  end'],
          if: ['ip address <ip> <maske> | ip address dhcp | no ip address', 'shutdown | no shutdown', 'ip nat inside | ip nat outside', 'switchport mode access|trunk', 'switchport access vlan <n>', 'switchport trunk allowed vlan <liste> | native vlan <n>', 'encapsulation dot1Q <vlan>', 'speed <10|100|1000|auto> | duplex <half|full|auto> | power inline auto|never', 'description <metin>', 'exit | end'],
          vlan: ['name <ad>', 'exit | end'],
          dhcp: ['network <ağ> <maske>', 'default-router <ip>', 'dns-server <ip>', 'exit | end'],
        };
        lines[mode].forEach((l) => w('  ' + l, 'dim'));
        done();
        return;
      }
      if (k0 === 'do' && mode !== 'user' && mode !== 'priv') { t.shift(); k0 = (t[0] ?? '').toLowerCase(); }
      const k = t.map((x) => x.toLowerCase());
      if (k0 === 'end') { mode = mode === 'user' ? 'user' : 'priv'; curIf = null; done(); return; }
      if (k0 === 'exit') {
        if (mode === 'if' || mode === 'vlan' || mode === 'dhcp') mode = 'config';
        else if (mode === 'config') mode = 'priv';
        else if (mode === 'priv') mode = 'user';
        curIf = null;
        done();
        return;
      }
      if (k0 === 'enable' || k0 === 'en') { mode = 'priv'; done(); return; }
      if (k0 === 'disable') { mode = 'user'; done(); return; }
      if (k0 === 'show' || k0 === 'sh') { runShow(t.slice(1)); done(); return; }
      if (k0 === 'ping') { if (!t[1]) { w('% Hedef gerekli', 'err'); done(); return; } doPing(t[1], done); return; }
      if (k0 === 'traceroute' || k0 === 'tracert') { if (!t[1]) { w('% Hedef gerekli', 'err'); done(); return; } doTrace(t[1], done); return; }
      if (mode === 'user') {
        if (k0.startsWith('conf')) { w('% Önce "enable" ile ayrıcalıklı moda geçin.', 'err'); done(); return; }
      }
      if (mode === 'priv') {
        if (k0.startsWith('conf')) { mode = 'config'; w('Yapılandırma komutlarını her satıra bir tane girin. CTRL/Z yerine "end" yazın.', 'dim'); done(); return; }
        if (k0 === 'clear') {
          if (k[1]?.startsWith('mac')) { (dev() as any).flushL2?.('clear komutu'); w('MAC tablosu temizlendi.', 'dim'); }
          else if (k[1]?.startsWith('arp') && isL3()) { (dev() as L3Device).arp.clear(); w('ARP önbelleği temizlendi.', 'dim'); }
          else if (k[1] === 'ip' && k[2] === 'nat' && isL3()) { (dev() as L3Device).nat = []; w('NAT çevirileri temizlendi.', 'dim'); }
          else w('% clear mac address-table | clear arp-cache | clear ip nat translation *', 'err');
          ctx.net.bump();
          done();
          return;
        }
        if (k0 === 'write' || k0 === 'copy') { w('[OK] (yapılandırma laboratuvar dosyasıyla birlikte otomatik kaydedilir)', 'dim'); done(); return; }
      }
      if (mode === 'config' && configCmd(t, done)) return;
      if (mode === 'if') { if (ifCmd(t, done)) return; if (configCmd(t, done)) return; }
      if (mode === 'vlan') {
        if (k0 === 'name' && curVlan) { const nm = t.slice(1).join('_'); ctx.mutate((n) => { const v = n.config.vlans?.find((x) => x.id === curVlan); if (v) v.name = nm; }); done(); return; }
        if (configCmd(t, done)) return;
      }
      if (mode === 'dhcp') { if (dhcpCmd(t, done)) return; if (configCmd(t, done)) return; }
      w(`% Geçersiz giriş veya bu modda kullanılamayan komut: "${line.trim()}" ("?" ile yardım)`, 'err');
      done();
    },
    abort() { aborted = true; },
    commands: () => ['enable', 'configure terminal', 'show', 'ping', 'traceroute', 'interface', 'exit', 'end'],
  };
}
