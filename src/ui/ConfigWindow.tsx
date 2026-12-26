import { useState } from 'react';
import { DEVICES, l3IfaceIds, mediaName } from '../sim/catalog';
import { L2Device } from '../sim/devices/l2';
import { L3Device } from '../sim/devices/l3';
import { isValidIp, maskToPrefix, parseCidr } from '../sim/ip';
import type { DeviceNode, FirewallRule, IfaceConfig } from '../sim/types';
import { autoMesh, net, uid, useStore } from '../store';
import { Field, IpField, NumField, Select, TextField, Toggle, ipCheck, maskCheck } from './fields';
import { useNetVersion } from './hooks';

type TabId = 'general' | 'ifaces' | 'ports' | 'routing' | 'nat' | 'dhcp' | 'dns' | 'firewall' | 'wireless' | 'vpn' | 'services' | 'mac' | 'vlan' | 'stp' | 'poe' | 'arp' | 'wan' | 'logs' | 'stats';
const TAB_NAMES: Record<TabId, [string, string]> = {
  general: ['Genel', 'General'], ifaces: ['Arayüzler', 'Interfaces'], ports: ['Portlar', 'Ports'], routing: ['Yönlendirme', 'Routing'],
  nat: ['NAT', 'NAT/PAT'], dhcp: ['DHCP', 'DHCP'], dns: ['DNS', 'DNS'], firewall: ['Güvenlik Duvarı', 'Firewall'], wireless: ['Kablosuz', 'Wireless'],
  vpn: ['VPN', 'IPsec'], services: ['Servisler', 'Services'], mac: ['MAC Tablosu', 'MAC table'], vlan: ['VLAN', 'VLAN'], stp: ['STP', 'Spanning Tree'],
  poe: ['PoE', 'Power over Ethernet'], arp: ['ARP', 'ARP cache'], wan: ['WAN Durumu', 'WAN status'], logs: ['Günlük', 'Logs'], stats: ['İstatistik', 'Statistics'],
};

function tabsFor(node: DeviceNode): TabId[] {
  const def = DEVICES[node.type];
  const t: TabId[] = ['general'];
  switch (def.kind) {
    case 'host':
      t.push('ifaces', 'arp');
      if (node.config.services) t.push('services');
      t.push('dhcp');
      break;
    case 'router':
    case 'brouter':
      t.push('ifaces', 'routing', 'nat', 'dhcp', 'dns', 'firewall');
      if (node.config.wireless) t.push('wireless');
      if (node.config.vpn) t.push('vpn');
      t.push('arp');
      if (def.bridgeGroups || def.kind === 'brouter') t.push('mac');
      break;
    case 'switch':
      t.push('ports', 'mac');
      if (node.type === 'switch') t.push('vlan', 'stp', 'poe');
      if (['olt', 'dslam', 'cmts'].includes(node.type)) t.push('wan');
      break;
    case 'bridge': t.push('ports', 'mac', 'stp'); break;
    case 'ap': case 'extender': t.push('wireless', 'ports', 'mac'); break;
    case 'mesh': t.push('wireless', 'ports', 'mac', 'stp'); break;
    case 'converter': t.push('wan', 'ports', 'mac'); break;
    case 'hub': case 'repeater': t.push('ports'); break;
  }
  t.push('logs', 'stats');
  return t;
}

export function ConfigWindow({ deviceId }: { deviceId: string }) {
  const node = useStore((s) => s.topo.devices.find((d) => d.id === deviceId));
  const [tab, setTab] = useState<TabId>('general');
  useNetVersion(3);
  if (!node) return <div className="cfg-empty">Cihaz silinmiş.</div>;
  const tabs = tabsFor(node);
  const cur = tabs.includes(tab) ? tab : 'general';
  const mut = (fn: (n: DeviceNode) => void) => useStore.getState().commit((d) => { const n = d.devices.find((x) => x.id === deviceId); if (n) fn(n); });
  const P = { node, mut };
  return (
    <div className="cfg">
      <nav className="cfg-tabs">
        {tabs.map((t) => (
          <button key={t} className={t === cur ? 'on' : ''} onClick={() => setTab(t)}>{TAB_NAMES[t][0]}<small>{TAB_NAMES[t][1]}</small></button>
        ))}
      </nav>
      <div className="cfg-body">
        {cur === 'general' && <General {...P} />}
        {cur === 'ifaces' && <Ifaces {...P} />}
        {cur === 'ports' && <Ports {...P} />}
        {cur === 'routing' && <Routing {...P} />}
        {cur === 'nat' && <Nat {...P} />}
        {cur === 'dhcp' && <Dhcp {...P} />}
        {cur === 'dns' && <Dns {...P} />}
        {cur === 'firewall' && <Firewall {...P} />}
        {cur === 'wireless' && <Wireless {...P} />}
        {cur === 'vpn' && <Vpn {...P} />}
        {cur === 'services' && <Services {...P} />}
        {cur === 'mac' && <MacTable {...P} />}
        {cur === 'vlan' && <Vlans {...P} />}
        {cur === 'stp' && <Stp {...P} />}
        {cur === 'poe' && <Poe {...P} />}
        {cur === 'arp' && <Arp {...P} />}
        {cur === 'wan' && <Wan {...P} />}
        {cur === 'logs' && <Logs {...P} />}
        {cur === 'stats' && <Stats {...P} />}
      </div>
    </div>
  );
}

type TP = { node: DeviceNode; mut: (fn: (n: DeviceNode) => void) => void };
const l3 = (id: string) => { const d = net.devices.get(id); return d instanceof L3Device ? d : null; };
const l2 = (id: string) => { const d = net.devices.get(id); return d instanceof L2Device ? d : null; };

function H({ children, note }: { children: React.ReactNode; note?: string }) {
  return <div className="cfg-h">{children}{note && <span>{note}</span>}</div>;
}

function General({ node, mut }: TP) {
  const def = DEVICES[node.type];
  return (
    <div className="cfg-grid">
      <Field label="Cihaz adı" en="Device name"><TextField value={node.name} onCommit={(v) => mut((n) => { n.name = v; n.config.hostname = v.replace(/\s+/g, '-'); })} /></Field>
      <Field label="Ana bilgisayar adı" en="Hostname"><TextField value={node.config.hostname ?? ''} onCommit={(v) => mut((n) => { n.config.hostname = v; })} /></Field>
      <Field label="Model" en="Model"><input value={node.config.model ?? ''} readOnly /></Field>
      <Field label="Üretici" en="Manufacturer"><input value={node.config.manufacturer ?? ''} readOnly /></Field>
      <Field label="Yazılım" en="Firmware"><input value={node.config.firmware ?? ''} readOnly /></Field>
      <Field label="Tür" en="Type"><input value={`${def.tr} (${def.en}) — OSI ${def.osi === 7 ? '1–7' : def.osi}. katman`} readOnly /></Field>
      <Field label="Temel MAC" en="Base MAC"><input className="mono" value={`${node.macBase}:xx`} readOnly /></Field>
      {node.type === 'hub' && (
        <div className="span2"><Toggle label="Çarpışma modeli (eğitim)" en="CSMA/CD collision model" value={node.config.hubCollisions !== false} onChange={(v) => mut((n) => { n.config.hubCollisions = v; })} hint="Aynı anda iletim yapan istasyonların sinyalleri bozulur; geri çekilme (backoff) sonrası yeniden denenir." /></div>
      )}
      <p className="span2 muted">{def.summary}</p>
    </div>
  );
}

function IfStatus({ dev, ifId }: { dev: L3Device; ifId: string }) {
  const s = dev.ipSummary().find((x) => x.ifc.id === ifId);
  if (!s) return null;
  return (
    <div className="if-status">
      <span className={`dot ${s.up ? 'up' : 'down'}`} />
      {s.up ? 'Bağlantı var' : 'Bağlantı yok'}
      {s.ip && <span className="mono"> · {s.ip}/{maskToPrefix(s.mask!)}</span>}
      {s.dhcp && <span className="tag">{s.dyn?.apipa ? 'APIPA' : s.phase === 'bound' ? 'DHCP ile alındı' : s.phase ? `DHCP: ${s.phase}` : 'DHCP'}</span>}
      <span className="mono muted"> · MAC {s.ifc.mac}</span>
    </div>
  );
}

function Ifaces({ node, mut }: TP) {
  const dev = l3(node.id);
  const def = DEVICES[node.type];
  const isHost = def.kind === 'host';
  const ids = l3IfaceIds(node.type);
  const setIf = (id: string, fn: (c: IfaceConfig) => void) => mut((n) => { n.ifaces[id] = n.ifaces[id] ?? { enabled: true }; fn(n.ifaces[id]); });
  return (
    <div>
      {isHost && (
        <div className="cfg-grid">
          <IpField label="Varsayılan ağ geçidi" en="Default gateway" value={node.config.gateway} onCommit={(v) => mut((n) => { n.config.gateway = v; })} placeholder="ör. 192.168.1.1" />
          <IpField label="DNS sunucusu" en="DNS server" value={node.config.dns} onCommit={(v) => mut((n) => { n.config.dns = v; })} placeholder="ör. 8.8.8.8" />
          <p className="span2 hint">DHCP kullanan arayüzlerde ağ geçidi ve DNS sunucusu sunucudan alınır (burada boş bırakılabilir).</p>
        </div>
      )}
      {ids.map((id) => {
        const c = node.ifaces[id] ?? { enabled: true };
        const port = def.ports.find((p) => p.id === id);
        const bg = def.bridgeGroups?.find((g) => g.id === id);
        const sta = port?.radio === 'sta';
        if (port?.radio === 'ap' || port?.radio === 'mesh') return null;
        return (
          <div key={id} className="if-card">
            <div className="if-head">
              <b>{bg ? bg.name : port?.name}</b>
              <span className="muted">{bg ? `Köprü grubu: ${bg.members.join(', ')}` : `${mediaName(port!.media)} · ${port!.speed >= 1000 ? port!.speed / 1000 + 'G' : port!.speed + 'M'}`}</span>
              <Toggle label="Etkin" en="no shutdown" value={c.enabled !== false} onChange={(v) => setIf(id, (x) => { x.enabled = v; })} />
            </div>
            {dev && <IfStatus dev={dev} ifId={id} />}
            <div className="cfg-grid">
              <Select label="Adresleme" en="Addressing" value={c.addressing === 'dhcp' ? 'dhcp' : 'static'} options={[{ v: 'static', t: 'Statik (elle)' }, { v: 'dhcp', t: 'DHCP (otomatik)' }]} onChange={(v) => setIf(id, (x) => { x.addressing = v; })} />
              {def.kind !== 'host' && (
                <Select label="NAT rolü" en="NAT role" value={c.nat ?? 'none'} options={[{ v: 'none', t: '—' }, { v: 'inside', t: 'inside (iç)' }, { v: 'outside', t: 'outside (dış)' }]} onChange={(v) => setIf(id, (x) => { x.nat = v; })} />
              )}
              {c.addressing !== 'dhcp' && (
                <>
                  <IpField label="IP adresi" en="IPv4 address" value={c.ip} onCommit={(v) => setIf(id, (x) => { x.ip = v; x.addressing = 'static'; if (!x.mask) x.mask = '255.255.255.0'; })} />
                  <IpField label="Alt ağ maskesi" en="Subnet mask" mask value={c.mask} onCommit={(v) => setIf(id, (x) => { x.mask = v; })} />
                </>
              )}
              {sta && (
                <>
                  <Field label="SSID" en="Network name"><TextField value={c.ssid ?? ''} onCommit={(v) => setIf(id, (x) => { x.ssid = v; })} /></Field>
                  <Select label="Güvenlik" en="Security" value={c.security ?? 'wpa2'} options={[{ v: 'open', t: 'Açık (Open)' }, { v: 'wpa2', t: 'WPA2-Personal' }, { v: 'wpa3', t: 'WPA3-Personal (SAE)' }]} onChange={(v) => setIf(id, (x) => { x.security = v; })} />
                  <Field label="Parola" en="Pre-shared key"><TextField value={c.psk ?? ''} onCommit={(v) => setIf(id, (x) => { x.psk = v; })} /></Field>
                </>
              )}
            </div>
            {def.kind === 'router' && port && port.media !== 'serial' && !bg && (
              <SubIfs c={c} onChange={(subs) => setIf(id, (x) => { x.subifs = subs; })} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function SubIfs({ c, onChange }: { c: IfaceConfig; onChange: (s: NonNullable<IfaceConfig['subifs']>) => void }) {
  const subs = c.subifs ?? [];
  const [v, setV] = useState({ vlan: '', ip: '', mask: '255.255.255.0' });
  return (
    <div className="subifs">
      <div className="cfg-h small">Alt arayüzler (802.1Q) <span>router-on-a-stick</span></div>
      {subs.map((s, i) => (
        <div key={i} className="row">
          <span className="mono">.{s.vlan}</span><span className="mono">VLAN {s.vlan}</span><span className="mono">{s.ip}/{s.mask ? maskToPrefix(s.mask) : '?'}</span>
          <button className="icon-btn" onClick={() => onChange(subs.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div className="row add">
        <input placeholder="VLAN" value={v.vlan} onChange={(e) => setV({ ...v, vlan: e.target.value })} />
        <input className="mono" placeholder="IP" value={v.ip} onChange={(e) => setV({ ...v, ip: e.target.value })} />
        <input className="mono" placeholder="Maske" value={v.mask} onChange={(e) => setV({ ...v, mask: e.target.value })} />
        <button className="btn sm" disabled={!(Number(v.vlan) >= 1 && Number(v.vlan) <= 4094) || !!ipCheck(v.ip) || !!maskCheck(v.mask)} onClick={() => { onChange([...subs, { vlan: Number(v.vlan), ip: v.ip, mask: v.mask }]); setV({ vlan: '', ip: '', mask: '255.255.255.0' }); }}>Ekle</button>
      </div>
    </div>
  );
}

function Ports({ node, mut }: TP) {
  const def = DEVICES[node.type];
  const isSwitch = node.type === 'switch';
  const setIf = (id: string, fn: (c: IfaceConfig) => void) => mut((n) => { n.ifaces[id] = n.ifaces[id] ?? { enabled: true }; fn(n.ifaces[id]); });
  return (
    <table className="data-table">
      <thead><tr><th>Port</th><th>Durum</th><th>Etkin</th>{isSwitch && <><th>Mod</th><th>VLAN</th><th>Hız</th><th>Dupleks</th><th>PoE</th></>}<th>Ortam</th></tr></thead>
      <tbody>
        {def.ports.map((p) => {
          const c = node.ifaces[p.id] ?? { enabled: true };
          const links = net.linksOf(node.id, p.id);
          const up = links.some((l) => net.linkStatus.get(l.id)?.up);
          const sp = links.map((l) => net.linkStatus.get(l.id)).find((s) => s?.up)?.speedMbps;
          return (
            <tr key={p.id}>
              <td><b>{p.name}</b></td>
              <td><span className={`dot ${!links.length ? 'none' : up ? 'up' : 'down'}`} /> {!links.length ? 'boş' : up ? (sp ? `${sp >= 1000 ? sp / 1000 + 'G' : sp + 'M'}` : 'bağlı') : 'kapalı'}</td>
              <td><input type="checkbox" checked={c.enabled !== false} onChange={(e) => setIf(p.id, (x) => { x.enabled = e.target.checked; })} /></td>
              {isSwitch && (
                <>
                  <td><select value={c.mode ?? 'access'} onChange={(e) => setIf(p.id, (x) => { x.mode = e.target.value as 'access' | 'trunk'; })}><option value="access">access</option><option value="trunk">trunk</option></select></td>
                  <td>{c.mode === 'trunk'
                    ? <TextField className="w-sm mono" value={c.allowedVlans ?? 'all'} onCommit={(v) => setIf(p.id, (x) => { x.allowedVlans = v; })} />
                    : <select value={c.vlan ?? 1} onChange={(e) => setIf(p.id, (x) => { x.vlan = Number(e.target.value); })}>{(node.config.vlans ?? [{ id: 1, name: 'default' }]).map((v) => <option key={v.id} value={v.id}>{v.id} {v.name}</option>)}</select>}</td>
                  <td><select value={c.speed ?? 'auto'} onChange={(e) => setIf(p.id, (x) => { x.speed = e.target.value as IfaceConfig['speed']; })}>{['auto', '10', '100', '1000', '10000'].map((s) => <option key={s} value={s}>{s}</option>)}</select></td>
                  <td><select value={c.duplex ?? 'auto'} onChange={(e) => setIf(p.id, (x) => { x.duplex = e.target.value as IfaceConfig['duplex']; })}>{['auto', 'full', 'half'].map((s) => <option key={s} value={s}>{s}</option>)}</select></td>
                  <td>{p.poe === 'pse' ? <input type="checkbox" checked={c.poe !== false} onChange={(e) => setIf(p.id, (x) => { x.poe = e.target.checked; })} /> : '—'}</td>
                </>
              )}
              <td className="muted">{mediaName(p.media)}{p.halfDuplex ? ' · yarı-dupleks' : ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Routing({ node, mut }: TP) {
  const dev = l3(node.id);
  const [r, setR] = useState({ network: '', mask: '255.255.255.0', nextHop: '' });
  const routes = node.config.routes ?? [];
  return (
    <div>
      <H note="Gerçek zamanlı — motorun kullandığı tablo">Yönlendirme tablosu (Routing table)</H>
      <table className="data-table">
        <thead><tr><th>Tür</th><th>Hedef ağ</th><th>Sonraki atlama</th><th>Arayüz</th><th>AD</th></tr></thead>
        <tbody>
          {(dev?.routes() ?? []).map((x, i) => (
            <tr key={i}><td><span className={`tag t-${x.type.replace('*', 's')}`}>{x.type}</span></td><td className="mono">{x.network}/{maskToPrefix(x.mask)}</td><td className="mono">{x.nextHop ?? 'doğrudan bağlı'}</td><td>{dev?.ifById(x.ifId)?.name}</td><td className="mono">{x.ad}</td></tr>
          ))}
        </tbody>
      </table>
      <H>Statik yollar (Static routes)</H>
      <table className="data-table">
        <thead><tr><th>Ağ</th><th>Maske</th><th>Sonraki atlama</th><th /></tr></thead>
        <tbody>
          {routes.map((x, i) => (
            <tr key={i}><td className="mono">{x.network}</td><td className="mono">{x.mask}</td><td className="mono">{x.nextHop}</td><td><button className="icon-btn" onClick={() => mut((n) => { n.config.routes = routes.filter((_, j) => j !== i); })}>✕</button></td></tr>
          ))}
          <tr className="add-row">
            <td><input className="mono" placeholder="0.0.0.0" value={r.network} onChange={(e) => setR({ ...r, network: e.target.value })} /></td>
            <td><input className="mono" value={r.mask} onChange={(e) => setR({ ...r, mask: e.target.value })} /></td>
            <td><input className="mono" placeholder="10.0.0.2" value={r.nextHop} onChange={(e) => setR({ ...r, nextHop: e.target.value })} /></td>
            <td><button className="btn sm" disabled={!!ipCheck(r.network) || !!maskCheck(r.mask) || !!ipCheck(r.nextHop)} onClick={() => { mut((n) => { n.config.routes = [...routes, { ...r }]; }); setR({ network: '', mask: '255.255.255.0', nextHop: '' }); }}>Ekle</button></td>
          </tr>
        </tbody>
      </table>
      <p className="hint">Varsayılan yol için ağ 0.0.0.0, maske 0.0.0.0 girin. Sonraki atlama doğrudan bağlı bir ağda olmalıdır.</p>
    </div>
  );
}

function Nat({ node, mut }: TP) {
  const dev = l3(node.id);
  return (
    <div>
      <Toggle label="NAT/PAT (overload) etkin" en="ip nat inside source … overload" value={!!node.config.natEnabled} onChange={(v) => mut((n) => { n.config.natEnabled = v; })} hint="“inside” arayüzden “outside” arayüze geçen paketlerin kaynak adresi dış arayüz adresine, kaynak portu benzersiz bir porta çevrilir." />
      <H>Arayüz rolleri</H>
      <div className="chips">
        {(dev?.ifs() ?? []).map((i) => <span key={i.id} className={`chip ${i.cfg.nat === 'inside' ? 'in' : i.cfg.nat === 'outside' ? 'out' : ''}`}>{i.name}: {i.cfg.nat === 'inside' ? 'inside' : i.cfg.nat === 'outside' ? 'outside' : '—'}</span>)}
      </div>
      <p className="hint">Rolleri “Arayüzler” sekmesinden değiştirin.</p>
      <H note="show ip nat translations">Çeviri tablosu</H>
      <table className="data-table">
        <thead><tr><th>Protokol</th><th>İç global</th><th>İç yerel</th><th>Dış</th></tr></thead>
        <tbody>
          {(dev?.nat ?? []).map((x, i) => <tr key={i}><td>{x.proto}</td><td className="mono">{x.outIp}:{x.outPort}</td><td className="mono">{x.inIp}:{x.inPort}</td><td className="mono">{x.remote}</td></tr>)}
          {!dev?.nat.length && <tr><td colSpan={4} className="muted">Henüz çeviri yok.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Dhcp({ node, mut }: TP) {
  const dev = l3(node.id);
  const ids = l3IfaceIds(node.type).filter((id) => DEVICES[node.type].ports.find((p) => p.id === id)?.media !== 'radio' || false);
  return (
    <div>
      <p className="hint">DHCP sunucusu, havuzun tanımlandığı arayüze gelen DISCOVER/REQUEST mesajlarına yanıt verir.</p>
      {ids.map((id) => {
        const c = node.ifaces[id] ?? { enabled: true };
        const a = dev?.ipSummary().find((x) => x.ifc.id === id);
        const pool = c.dhcpPool;
        const setPool = (fn: (p: NonNullable<IfaceConfig['dhcpPool']>) => void) => mut((n) => {
          const cc = n.ifaces[id] = n.ifaces[id] ?? { enabled: true };
          cc.dhcpPool = cc.dhcpPool ?? { enabled: false, start: '', end: '', mask: a?.mask ?? '255.255.255.0', gateway: a?.ip ?? '', dns: '', leaseSec: 86400 };
          fn(cc.dhcpPool);
        });
        return (
          <div key={id} className="if-card">
            <div className="if-head"><b>{a?.ifc.name ?? id}</b><span className="muted mono">{a?.ip ? `${a.ip}/${maskToPrefix(a.mask!)}` : 'IP yok'}</span>
              <Toggle label="DHCP sunucusu" en="DHCP server" value={!!pool?.enabled} onChange={(v) => setPool((p) => {
                p.enabled = v;
                if (v && a?.ip && !p.start) { const base = a.ip.split('.').slice(0, 3).join('.'); p.start = `${base}.100`; p.end = `${base}.199`; p.gateway = a.ip; p.mask = a.mask!; }
              })} />
            </div>
            {pool?.enabled && (
              <div className="cfg-grid">
                <IpField label="Başlangıç" en="Pool start" value={pool.start} onCommit={(v) => setPool((p) => { p.start = v; })} />
                <IpField label="Bitiş" en="Pool end" value={pool.end} onCommit={(v) => setPool((p) => { p.end = v; })} />
                <IpField label="Maske" en="Mask" mask value={pool.mask} onCommit={(v) => setPool((p) => { p.mask = v; })} />
                <IpField label="Varsayılan ağ geçidi" en="Default router" value={pool.gateway} onCommit={(v) => setPool((p) => { p.gateway = v; })} />
                <IpField label="DNS sunucusu" en="DNS server" value={pool.dns} onCommit={(v) => setPool((p) => { p.dns = v; })} />
                <NumField label="Kira süresi (sn)" en="Lease time" value={pool.leaseSec} min={60} max={604800} onCommit={(v) => setPool((p) => { p.leaseSec = v; })} />
              </div>
            )}
          </div>
        );
      })}
      <H note="show ip dhcp binding">Kiralanan adresler</H>
      <table className="data-table">
        <thead><tr><th>IP</th><th>MAC</th><th>Arayüz</th><th>Kalan süre</th></tr></thead>
        <tbody>
          {[...(dev?.leases.values() ?? [])].map((l) => <tr key={l.mac}><td className="mono">{l.ip}</td><td className="mono">{l.mac}</td><td>{dev?.ifById(l.ifId)?.name}</td><td className="mono">{Math.round((l.expires - net.time) / 1000)} sn</td></tr>)}
          {!dev?.leases.size && <tr><td colSpan={4} className="muted">Kiralama yok.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Dns({ node, mut }: TP) {
  const dev = l3(node.id);
  return (
    <div className="cfg-grid">
      <IpField label="Üst DNS sunucusu" en="Upstream DNS" value={node.config.dns} onCommit={(v) => mut((n) => { n.config.dns = v; })} placeholder="boşsa WAN DHCP’den alınır" />
      <Field label="Etkin üst sunucu" en="Effective"><input className="mono" readOnly value={dev?.dnsServer() ?? '—'} /></Field>
      <p className="span2 hint">Yönlendirici, LAN istemcilerinden gelen DNS sorgularını üst sunucuya iletir (DNS vekili / proxy) ve yanıtı istemciye döndürür.</p>
    </div>
  );
}

function Firewall({ node, mut }: TP) {
  const rules = node.config.firewall ?? [];
  const [r, setR] = useState<FirewallRule>({ id: '', action: 'deny', proto: 'icmp', src: 'any', dst: 'any' });
  const cidrOk = (v: string) => v === 'any' || !!parseCidr(v);
  return (
    <div>
      <Select label="Varsayılan politika" en="Default policy" value={node.config.firewallDefault ?? 'permit'} options={[{ v: 'permit', t: 'İzin ver (permit)' }, { v: 'deny', t: 'Engelle (deny)' }]} onChange={(v) => mut((n) => { n.config.firewallDefault = v; })} />
      <H note="İlk eşleşen kural uygulanır">Kurallar (yönlendirilen trafik)</H>
      <table className="data-table">
        <thead><tr><th>#</th><th>Eylem</th><th>Protokol</th><th>Kaynak</th><th>Hedef</th><th>Hedef port</th><th /></tr></thead>
        <tbody>
          {rules.map((x, i) => (
            <tr key={x.id}><td>{i + 1}</td><td><span className={`tag ${x.action === 'deny' ? 'bad' : 'ok'}`}>{x.action}</span></td><td>{x.proto}</td><td className="mono">{x.src}</td><td className="mono">{x.dst}</td><td className="mono">{x.dport ?? '—'}</td>
              <td><button className="icon-btn" onClick={() => mut((n) => { n.config.firewall = rules.filter((y) => y.id !== x.id); })}>✕</button></td></tr>
          ))}
          <tr className="add-row">
            <td>+</td>
            <td><select value={r.action} onChange={(e) => setR({ ...r, action: e.target.value as FirewallRule['action'] })}><option value="deny">deny</option><option value="permit">permit</option></select></td>
            <td><select value={r.proto} onChange={(e) => setR({ ...r, proto: e.target.value as FirewallRule['proto'] })}>{['any', 'icmp', 'tcp', 'udp'].map((p) => <option key={p}>{p}</option>)}</select></td>
            <td><input className="mono" value={r.src} onChange={(e) => setR({ ...r, src: e.target.value })} /></td>
            <td><input className="mono" value={r.dst} onChange={(e) => setR({ ...r, dst: e.target.value })} /></td>
            <td><input className="mono w-xs" placeholder="—" value={r.dport ?? ''} onChange={(e) => setR({ ...r, dport: e.target.value ? Number(e.target.value) : undefined })} /></td>
            <td><button className="btn sm" disabled={!cidrOk(r.src) || !cidrOk(r.dst)} onClick={() => { mut((n) => { n.config.firewall = [...rules, { ...r, id: uid('f') }]; }); }}>Ekle</button></td>
          </tr>
        </tbody>
      </table>
      <p className="hint">Kaynak/hedef: “any” veya CIDR (ör. 192.168.1.0/24, 10.0.0.5/32). Kurallar yönlendiricinin ilettiği paketlere uygulanır.</p>
    </div>
  );
}

function Wireless({ node, mut }: TP) {
  const w = node.config.wireless!;
  const set = (fn: (x: NonNullable<DeviceNode['config']['wireless']>) => void) => mut((n) => { fn(n.config.wireless!); });
  const def = DEVICES[node.type];
  const clients = net.attachments(net.devices.get(node.id)!).filter((a) => a.includes('@'));
  const uplink = def.ports.find((p) => p.radio === 'sta');
  return (
    <div>
      <div className="cfg-grid">
        <Field label="SSID" en="Network name"><TextField value={w.ssid} onCommit={(v) => set((x) => { x.ssid = v; })} /></Field>
        <Select label="Güvenlik" en="Security" value={w.security} options={[{ v: 'open', t: 'Açık (Open)' }, { v: 'wpa2', t: 'WPA2-Personal (AES)' }, { v: 'wpa3', t: 'WPA3-Personal (SAE)' }]} onChange={(v) => set((x) => { x.security = v; })} />
        <Field label="Parola" en="Pre-shared key"><TextField value={w.psk} onCommit={(v) => set((x) => { x.psk = v; })} validate={(v) => (v.length >= 8 ? null : 'En az 8 karakter')} /></Field>
        <Select label="Bant" en="Band" value={w.band} options={[{ v: '2.4', t: '2,4 GHz (daha geniş menzil)' }, { v: '5', t: '5 GHz (daha hızlı)' }]} onChange={(v) => set((x) => { x.band = v; x.channel = v === '5' ? 36 : 6; x.rangeM = v === '5' ? Math.min(x.rangeM, 30) : x.rangeM; })} />
        <NumField label="Kanal" en="Channel" value={w.channel} min={1} max={165} onCommit={(v) => set((x) => { x.channel = v; })} />
        <NumField label="Kapsama yarıçapı (m)" en="Coverage radius" value={w.rangeM} min={3} max={120} onCommit={(v) => set((x) => { x.rangeM = v; })} />
        {node.type === 'wap' && <NumField label="SSID → VLAN (0 = yok)" en="SSID VLAN mapping" value={w.vlan ?? 0} min={0} max={4094} onCommit={(v) => set((x) => { x.vlan = v || undefined; })} />}
        {node.type === 'mesh-node' && <Field label="Mesh kimliği" en="Mesh ID"><TextField value={w.meshId ?? ''} onCommit={(v) => set((x) => { x.meshId = v; })} /></Field>}
      </div>
      <p className="hint">SSID/parola değişikliği bağlı istemcilerin ilişkisini koparır; istemci arayüzünde aynı değerler girilmelidir. 4 yönlü el sıkışma (4-way handshake) ayrıntısı modellenmez; yalnızca eşleşme denetlenir.</p>
      {uplink && (() => {
        const c = node.ifaces[uplink.id] ?? { enabled: true };
        const setU = (fn: (x: IfaceConfig) => void) => mut((n) => { n.ifaces[uplink.id] = n.ifaces[uplink.id] ?? { enabled: true }; fn(n.ifaces[uplink.id]); });
        return (
          <>
            <H>Üst bağlantı (genişletilen ağ)</H>
            <div className="cfg-grid">
              <Field label="SSID" en="Uplink SSID"><TextField value={c.ssid ?? ''} onCommit={(v) => setU((x) => { x.ssid = v; })} /></Field>
              <Field label="Parola" en="Uplink PSK"><TextField value={c.psk ?? ''} onCommit={(v) => setU((x) => { x.psk = v; })} /></Field>
            </div>
          </>
        );
      })()}
      {node.type === 'mesh-node' && (
        <button className="btn" onClick={() => { let n = 0; useStore.getState().commit((d) => { n = autoMesh(d); }); useStore.getState().notify(n ? `${n} yeni omurga bağlantısı kuruldu` : 'Menzilde bağlanmamış mesh düğümü yok'); }}>Mesh bağlantılarını otomatik kur</button>
      )}
      <H note={`${clients.length} bağlantı`}>Bağlı istemciler / omurga</H>
      <table className="data-table">
        <thead><tr><th>Cihaz</th><th>Radyo</th><th>Durum</th><th>RSSI</th><th>Hız</th></tr></thead>
        <tbody>
          {def.ports.filter((p) => p.media === 'radio').flatMap((p) => net.linksOf(node.id, p.id).map((l) => {
            const st = net.linkStatus.get(l.id);
            const pe = net.peer(l, node.id, p.id);
            return <tr key={l.id}><td>{net.deviceName(pe.device)}</td><td>{p.name}</td><td>{st?.up ? <span className="tag ok">ilişkili</span> : <span className="tag bad" title={st?.reason}>{st?.reason}</span>}</td><td className="mono">{st?.rssi ?? '—'} dBm</td><td className="mono">{st?.up ? `${st.speedMbps} Mb/s` : '—'}</td></tr>;
          }))}
        </tbody>
      </table>
    </div>
  );
}

function Vpn({ node, mut }: TP) {
  const v = node.config.vpn!;
  const set = (fn: (x: NonNullable<DeviceNode['config']['vpn']>) => void) => mut((n) => { fn(n.config.vpn!); });
  const peer = isValidIp(v.peerIp) ? net.findDeviceByIp(v.peerIp) : undefined;
  const ok = net.achievements.has(`vpn:${node.id}`);
  return (
    <div>
      <Toggle label="Siteler arası tünel etkin" en="Site-to-site IPsec" value={v.enabled} onChange={(x) => set((y) => { y.enabled = x; })} />
      <div className="cfg-grid">
        <IpField label="Karşı uç (peer) IP" en="Peer address" value={v.peerIp} onCommit={(x) => set((y) => { y.peerIp = x; })} />
        <Field label="Ön paylaşımlı anahtar" en="Pre-shared key"><TextField value={v.psk} onCommit={(x) => set((y) => { y.psk = x; })} /></Field>
        <Field label="Yerel ağ (CIDR)" en="Local network"><TextField mono value={v.localNet} placeholder="10.1.0.0/24" validate={(x) => (parseCidr(x) ? null : 'CIDR girin')} onCommit={(x) => set((y) => { y.localNet = x; })} /></Field>
        <Field label="Uzak ağ (CIDR)" en="Remote network"><TextField mono value={v.remoteNet} placeholder="10.2.0.0/24" validate={(x) => (parseCidr(x) ? null : 'CIDR girin')} onCommit={(x) => set((y) => { y.remoteNet = x; })} /></Field>
      </div>
      <div className={`status-line ${ok ? 'ok' : ''}`}>{ok ? '● Bu uç, karşıdan gelen ESP paketlerini doğruladı' : peer ? `Karşı uç: ${peer.name}` : 'Karşı uç adresi ağda bulunamadı'}</div>
      <p className="hint">Model: yerel→uzak ağ trafiği ESP ile kapsüllenir, dış başlık WAN adresinden karşı uca gider; aradaki cihazlar yalnızca şifreli yükü görür. IKE müzakeresi ve gerçek şifreleme algoritmaları modellenmez; anahtar uyumu doğrulama ile denetlenir.</p>
    </div>
  );
}

function Services({ node, mut }: TP) {
  const s = node.config.services!;
  const recs = node.config.dnsRecords ?? [];
  const [r, setR] = useState({ name: '', value: '' });
  const set = (k: keyof typeof s, v: boolean) => mut((n) => { n.config.services = { ...n.config.services!, [k]: v }; });
  return (
    <div>
      <div className="svc-grid">
        <Toggle label="HTTP (TCP 80)" value={s.http} onChange={(v) => set('http', v)} />
        <Toggle label="HTTPS (TCP 443)" value={s.https} onChange={(v) => set('https', v)} />
        <Toggle label="SSH (TCP 22)" value={s.ssh} onChange={(v) => set('ssh', v)} />
        <Toggle label="FTP (TCP 21)" value={s.ftp} onChange={(v) => set('ftp', v)} />
        <Toggle label="DNS sunucusu (UDP 53)" value={s.dns} onChange={(v) => set('dns', v)} />
      </div>
      {s.dns && (
        <>
          <H>DNS kayıtları (A)</H>
          <table className="data-table">
            <thead><tr><th>Ad</th><th>Tür</th><th>Adres</th><th /></tr></thead>
            <tbody>
              {recs.map((x, i) => <tr key={i}><td className="mono">{x.name}</td><td>A</td><td className="mono">{x.value}</td><td><button className="icon-btn" onClick={() => mut((n) => { n.config.dnsRecords = recs.filter((_, j) => j !== i); })}>✕</button></td></tr>)}
              <tr className="add-row">
                <td><input className="mono" placeholder="www.ornek.local" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></td><td>A</td>
                <td><input className="mono" placeholder="10.0.0.80" value={r.value} onChange={(e) => setR({ ...r, value: e.target.value })} /></td>
                <td><button className="btn sm" disabled={!r.name || !!ipCheck(r.value)} onClick={() => { mut((n) => { n.config.dnsRecords = [...recs, { name: r.name.trim().toLowerCase(), type: 'A', value: r.value }]; }); setR({ name: '', value: '' }); }}>Ekle</button></td>
              </tr>
            </tbody>
          </table>
        </>
      )}
      <p className="hint">Kapalı bir porta gelen TCP bağlantısı RST ile reddedilir. HTTPS/SSH için yalnızca TCP bağlantısı ve ilk mesaj modellenir.</p>
    </div>
  );
}

function MacTable({ node }: TP) {
  const d2 = l2(node.id);
  const d3 = l3(node.id);
  const tables = d2 ? [d2.l2] : d3 ? [...d3.bridges.values()] : [];
  const dev = net.devices.get(node.id)!;
  const rows = tables.flatMap((t) => [...t.table.values()]);
  return (
    <div>
      <H note={`${rows.length} kayıt · yaşlanma 300 sn`}>MAC adres tablosu</H>
      <table className="data-table">
        <thead><tr><th>VLAN</th><th>MAC adresi</th><th>Tür</th><th>Port</th><th>Yaş (sn)</th></tr></thead>
        <tbody>
          {rows.map((e) => <tr key={`${e.vlan}${e.mac}`}><td>{e.vlan || 1}</td><td className="mono">{e.mac}</td><td>{e.type === 'dynamic' ? 'DİNAMİK' : 'STATİK'}</td><td>{dev.portName(e.att)}</td><td className="mono">{Math.floor((net.time - e.time) / 1000)}</td></tr>)}
          {!rows.length && <tr><td colSpan={5} className="muted">Tablo boş — trafik geçtikçe kaynak MAC adresleri öğrenilir.</td></tr>}
        </tbody>
      </table>
      <button className="btn sm" onClick={() => { (dev as L2Device).flushL2?.('elle temizlendi'); net.bump(); }}>Tabloyu temizle</button>
    </div>
  );
}

function Vlans({ node, mut }: TP) {
  const vlans = node.config.vlans ?? [];
  const [v, setV] = useState({ id: '', name: '' });
  const def = DEVICES[node.type];
  return (
    <div>
      <table className="data-table">
        <thead><tr><th>VLAN</th><th>Ad</th><th>Erişim portları</th><th /></tr></thead>
        <tbody>
          {vlans.map((x) => (
            <tr key={x.id}>
              <td className="mono">{x.id}</td>
              <td><TextField value={x.name} onCommit={(nm) => mut((n) => { const y = n.config.vlans!.find((z) => z.id === x.id); if (y) y.name = nm; })} /></td>
              <td className="muted">{def.ports.filter((p) => (node.ifaces[p.id]?.mode ?? 'access') === 'access' && (node.ifaces[p.id]?.vlan ?? 1) === x.id && p.media === 'copper').map((p) => p.name.replace('Gi1/0/', '')).join(', ')}</td>
              <td>{x.id !== 1 && <button className="icon-btn" onClick={() => mut((n) => { n.config.vlans = vlans.filter((y) => y.id !== x.id); for (const p of def.ports) if (n.ifaces[p.id]?.vlan === x.id) n.ifaces[p.id].vlan = 1; })}>✕</button>}</td>
            </tr>
          ))}
          <tr className="add-row">
            <td><input className="w-xs" placeholder="10" value={v.id} onChange={(e) => setV({ ...v, id: e.target.value })} /></td>
            <td><input placeholder="SATIS" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></td>
            <td />
            <td><button className="btn sm" disabled={!(Number(v.id) >= 2 && Number(v.id) <= 4094) || vlans.some((x) => x.id === Number(v.id))} onClick={() => { mut((n) => { n.config.vlans = [...vlans, { id: Number(v.id), name: v.name || `VLAN${v.id.padStart(4, '0')}` }].sort((a, b) => a.id - b.id); }); setV({ id: '', name: '' }); }}>Ekle</button></td>
          </tr>
        </tbody>
      </table>
      <p className="hint">Portları VLAN’a “Portlar” sekmesinden atayın. Switch’ler arası bağlantılar için trunk (802.1Q) kullanın.</p>
    </div>
  );
}

function Stp({ node, mut }: TP) {
  const b = net.stp.bridges.get(node.id);
  const stp = node.config.stp ?? { enabled: true, priority: 32768 };
  const dev = net.devices.get(node.id)!;
  return (
    <div>
      <Toggle label="Yayılan ağaç protokolü" en="Spanning Tree (802.1D)" value={stp.enabled} onChange={(v) => mut((n) => { n.config.stp = { ...stp, enabled: v }; })} hint="Kapalıyken yedekli bağlantılar 2. katman döngüsü ve yayın fırtınası oluşturur." />
      <Select label="Köprü önceliği" en="Bridge priority" value={String(stp.priority)} options={Array.from({ length: 16 }, (_, i) => ({ v: String(i * 4096), t: String(i * 4096) }))} onChange={(v) => mut((n) => { n.config.stp = { ...stp, priority: Number(v) }; })} />
      {b ? (
        <>
          <div className={`status-line ${b.isRoot ? 'ok' : ''}`}>{b.isRoot ? '★ Bu köprü KÖK köprüdür (root bridge)' : `Kök: ${b.rootId} · kök yol maliyeti ${b.rootCost} · kök port ${dev.portName(b.rootPort ?? '')}`}</div>
          <table className="data-table">
            <thead><tr><th>Port</th><th>Rol</th><th>Durum</th><th>Maliyet</th><th>Tür</th></tr></thead>
            <tbody>
              {[...net.stp.ports].filter(([k]) => k.startsWith(node.id + '|')).map(([k, p]) => {
                const att = k.split('|')[1];
                const s = net.stpState(node.id, att);
                return <tr key={k}><td>{dev.portName(att)}</td><td>{{ root: 'Kök (Root)', designated: 'Atanmış (Designated)', alternate: 'Alternatif (Alternate)' }[p.role]}</td><td><span className={`tag ${s === 'forwarding' ? 'ok' : s === 'blocking' ? 'bad' : 'warn'}`}>{s}</span></td><td className="mono">{p.cost}</td><td>{p.edge ? 'Kenar (edge)' : 'P2P'}</td></tr>;
              })}
            </tbody>
          </table>
          <p className="hint">Durum geçişleri (dinleme → öğrenme → iletim) eğitim için 1,5 sn’ye kısaltılmıştır (standartta 15 sn). BPDU çerçeveleri ayrı ayrı canlandırılmaz; roller 802.1D öncelik vektörü kurallarıyla hesaplanır.</p>
        </>
      ) : <p className="muted">STP bu cihazda etkin değil veya cihazın bağlantısı yok.</p>}
    </div>
  );
}

function Poe({ node }: TP) {
  const d = l2(node.id);
  const draw = d?.poeDraw() ?? [];
  const total = draw.reduce((a, b) => a + b.watts, 0);
  const budget = node.config.poeBudgetW ?? 370;
  return (
    <div>
      <div className="meter big"><div style={{ width: `${Math.min(100, (total / budget) * 100)}%` }} /></div>
      <p className="mono">{total.toFixed(1)} W / {budget} W kullanılıyor</p>
      <table className="data-table">
        <thead><tr><th>Port</th><th>Cihaz</th><th>Güç</th><th>Sınıf</th></tr></thead>
        <tbody>
          {draw.map((x) => <tr key={x.port}><td>{d!.portName(x.port)}</td><td>{x.device}</td><td className="mono">{x.watts.toFixed(1)} W</td><td>{x.watts > 15.4 ? '802.3at (PoE+)' : '802.3af (PoE)'}</td></tr>)}
          {!draw.length && <tr><td colSpan={4} className="muted">PoE ile beslenen cihaz yok (AP, IP kamera, IP telefon bağlayın).</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Arp({ node }: TP) {
  const d = l3(node.id);
  const rows = d?.arpTable() ?? [];
  return (
    <div>
      <table className="data-table">
        <thead><tr><th>IP adresi</th><th>MAC adresi</th><th>Arayüz</th><th>Tür</th><th>Yaş (sn)</th></tr></thead>
        <tbody>
          {rows.map((e) => <tr key={e.ip}><td className="mono">{e.ip}</td><td className="mono">{e.mac}</td><td>{d!.ifById(e.ifId)?.name}</td><td>{e.type === 'dynamic' ? 'dinamik' : 'statik'}</td><td className="mono">{Math.floor((net.time - e.time) / 1000)}</td></tr>)}
          {!rows.length && <tr><td colSpan={5} className="muted">ARP önbelleği boş.</td></tr>}
        </tbody>
      </table>
      <button className="btn sm" onClick={() => { d?.arp.clear(); net.bump(); }}>Önbelleği temizle</button>
    </div>
  );
}

function Wan({ node }: TP) {
  const def = DEVICES[node.type];
  const wanPorts = def.ports.filter((p) => p.role === 'wan' || p.media === 'pon' || p.media === 'dsl' || p.media === 'coax' || p.role === 'uplink');
  return (
    <div>
      {wanPorts.map((p) => {
        const links = net.linksOf(node.id, p.id);
        const st = links.map((l) => net.linkStatus.get(l.id)).find((x) => x?.up);
        const state = !links.length ? 'Hat bağlı değil' : st ? (p.media === 'pon' ? 'O5 — Çalışır durumda (Operation)' : p.media === 'dsl' ? `Senkron: ${st.speedMbps} Mb/s aşağı yön` : p.media === 'coax' ? 'DOCSIS kayıtlı (Online)' : 'Bağlı') : (p.media === 'pon' ? 'LOS — optik sinyal yok' : p.media === 'dsl' ? 'Senkron yok' : 'Bağlantı yok');
        return (
          <div key={p.id} className="if-card">
            <div className="if-head"><b>{p.name}</b><span className="muted">{mediaName(p.media)}</span><span className={`tag ${st ? 'ok' : 'bad'}`}>{st ? 'UP' : 'DOWN'}</span></div>
            <div className="if-status">{state}{links.length > 1 ? ` · ${links.length} abone` : ''}</div>
            {st && <div className="meter"><div style={{ width: `${Math.round(st.quality * 100)}%` }} /></div>}
          </div>
        );
      })}
      <p className="hint">Bu cihaz köprü (bridge) modunda çalışır: IP adresi yoktur; çerçeveleri hat ortamı ile Ethernet arasında dönüştürür. İnternet bağlantısı arkasındaki yönlendiricide kurulur.</p>
    </div>
  );
}

function Logs({ node }: TP) {
  const dev = net.devices.get(node.id);
  const logs = [...(dev?.logs ?? [])].reverse().slice(0, 200);
  return (
    <div className="log-list">
      {logs.map((l) => <div key={l.id} className={`log ${l.level}`}><span className="mono">{(l.time / 1000).toFixed(2)}s</span>{l.layer && <span className="lyr">K{l.layer}</span>}<span>{l.text}</span></div>)}
      {!logs.length && <p className="muted">Henüz kayıt yok.</p>}
    </div>
  );
}

function Stats({ node }: TP) {
  const dev = net.devices.get(node.id)!;
  const def = DEVICES[node.type];
  return (
    <table className="data-table">
      <thead><tr><th>Port</th><th>Alınan çerçeve</th><th>Gönderilen</th><th>Atılan</th></tr></thead>
      <tbody>
        {def.ports.map((p) => { const s = dev.stats.get(p.id) ?? { rx: 0, tx: 0, drop: 0 }; return <tr key={p.id}><td>{p.name}</td><td className="mono">{s.rx}</td><td className="mono">{s.tx}</td><td className="mono">{s.drop}</td></tr>; })}
      </tbody>
    </table>
  );
}
