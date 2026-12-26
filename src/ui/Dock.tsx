import { useMemo, useState } from 'react';
import { DEVICES } from '../sim/catalog';
import type { CaptureRecord, TraceEvent } from '../sim/engine';
import { L3Device } from '../sim/devices/l3';
import { dissect } from '../sim/dissect';
import { frameInfo, frameSize, frameTypeName, l2Dst, l2Src, osiLayers, ports, protoColor, topProtocol } from '../sim/packets';
import { validate } from '../sim/validate';
import { net, useStore, type DockTab } from '../store';
import { useNetVersion } from './hooks';

const TABS: [DockTab, string, string][] = [
  ['analyzer', 'Paket Analizörü', 'Packet Analyzer'],
  ['journey', 'Paket Yolculuğu', 'Packet Journey'],
  ['osi', 'OSI Modeli', 'OSI Model'],
  ['events', 'Olaylar', 'Event Log'],
  ['issues', 'Uyarılar', 'Issues'],
  ['traffic', 'Trafik Oluştur', 'Traffic'],
  ['protocols', 'Protokol Desteği', 'Coverage'],
];

export function Dock() {
  const tab = useStore((s) => s.dockTab);
  const open = useStore((s) => s.dockOpen);
  const h = useStore((s) => s.dockH);
  const set = useStore((s) => s.set);
  useNetVersion(3);
  const issues = useMemo(() => validate(net), [net.version, useStore.getState().topo]); // eslint-disable-line react-hooks/exhaustive-deps
  const errs = issues.filter((i) => i.level !== 'info').length;
  const startResize = (e: React.MouseEvent) => {
    const sy = e.clientY, h0 = h;
    const mm = (ev: MouseEvent) => set({ dockH: Math.max(140, Math.min(window.innerHeight - 220, h0 - (ev.clientY - sy))) });
    const mu = () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', mu);
  };
  return (
    <section className={`dock ${open ? '' : 'closed'}`} style={{ height: open ? h : 34 }}>
      {open && <div className="dock-resize" onMouseDown={startResize} />}
      <nav className="dock-tabs">
        {TABS.map(([id, tr, en]) => (
          <button key={id} className={tab === id && open ? 'on' : ''} onClick={() => set({ dockTab: id, dockOpen: true })}>
            {tr}<small>{en}</small>
            {id === 'issues' && errs > 0 && <span className="count">{errs}</span>}
            {id === 'analyzer' && <span className="count dim">{net.capture.length}</span>}
          </button>
        ))}
        <div className="sp" />
        <button className="icon-btn" title={open ? 'Paneli küçült' : 'Paneli aç'} onClick={() => set({ dockOpen: !open })}>{open ? '▾' : '▴'}</button>
      </nav>
      {open && (
        <div className="dock-body">
          {tab === 'analyzer' && <Analyzer />}
          {tab === 'journey' && <Journey />}
          {tab === 'osi' && <Osi />}
          {tab === 'events' && <Events />}
          {tab === 'issues' && <Issues issues={issues} />}
          {tab === 'traffic' && <Traffic />}
          {tab === 'protocols' && <Protocols />}
        </div>
      )}
    </section>
  );
}

function matchFilter(c: CaptureRecord, f: string): boolean {
  if (!f.trim()) return true;
  const proto = topProtocol(c.frame).toLowerCase();
  const p = c.frame.payload;
  const ips = p.kind === 'ARP' ? [p.senderIp, p.targetIp] : [p.src, p.dst];
  const macs = [l2Src(c.frame), l2Dst(c.frame)];
  const text = `${proto} ${c.fromName} ${c.toName} ${frameInfo(c.frame)} ${ips.join(' ')}`.toLowerCase();
  return f.toLowerCase().split(/\s+/).filter(Boolean).every((tok) => {
    const m = /^(ip(?:\.addr)?|ip\.src|ip\.dst|eth(?:\.addr)?|vlan|port)==(.+)$/.exec(tok);
    if (m) {
      const v = m[2];
      if (m[1] === 'ip.src') return ips[0] === v;
      if (m[1] === 'ip.dst') return ips[1] === v;
      if (m[1].startsWith('ip')) return ips.includes(v);
      if (m[1].startsWith('eth')) return macs.includes(v);
      if (m[1] === 'vlan') return c.frame.l2.type === 'ethernet' && String(c.frame.l2.vlan) === v;
      if (m[1] === 'port') { const pp = ports(c.frame); return String(pp.src) === v || String(pp.dst) === v; }
    }
    if (['arp', 'icmp', 'dhcp', 'dns', 'tcp', 'udp', 'http', 'tls', 'ssh', 'ftp', 'esp'].includes(tok)) {
      if (tok === 'tcp') return p.kind === 'IPv4' && p.payload.kind === 'TCP';
      if (tok === 'udp') return p.kind === 'IPv4' && p.payload.kind === 'UDP';
      return proto === tok;
    }
    return text.includes(tok);
  });
}

function Analyzer() {
  const [filter, setFilter] = useState('');
  const selected = useStore((s) => s.selectedCap);
  const set = useStore((s) => s.set);
  const [follow, setFollow] = useState(true);
  const rows = useMemo(() => net.capture.filter((c) => matchFilter(c, filter)).slice(-600), [filter, net.capture.at(-1)?.no, net.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const rec = selected !== null ? net.capture.find((c) => c.no === selected) : undefined;
  return (
    <div className="analyzer">
      <div className="an-left">
        <div className="an-bar">
          <input className="mono" placeholder="Görüntü filtresi: icmp · arp · dhcp · ip.addr==10.0.0.1 · port==80 · vlan==10" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <label className="chk"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />Takip et</label>
          <button className="btn sm ghost" onClick={() => { net.clearCapture(); set({ selectedCap: null }); }}>Temizle</button>
        </div>
        <div className="an-table" ref={(el) => { if (el && follow && selected === null) el.scrollTop = el.scrollHeight; }}>
          <table className="pkt-table">
            <thead><tr><th>No.</th><th>Zaman</th><th>Bağlantı</th><th>Kaynak</th><th>Hedef</th><th>Protokol</th><th>Uzunluk</th><th>Bilgi</th></tr></thead>
            <tbody>
              {rows.map((c) => {
                const p = c.frame.payload;
                const src = p.kind === 'ARP' ? l2Src(c.frame) : p.src;
                const dst = p.kind === 'ARP' ? (l2Dst(c.frame) === 'ff:ff:ff:ff:ff:ff' ? 'Yayın' : l2Dst(c.frame)) : p.dst;
                const proto = topProtocol(c.frame);
                return (
                  <tr key={c.no} className={`${selected === c.no ? 'sel' : ''} ${c.status !== 'ok' ? 'bad' : ''}`} onClick={() => set({ selectedCap: c.no })} style={{ ['--pc' as string]: protoColor(c.frame) }}>
                    <td className="mono">{c.no}</td>
                    <td className="mono">{(c.time / 1000).toFixed(3)}</td>
                    <td className="hop">{c.fromName} → {c.toName}</td>
                    <td className="mono">{src}</td>
                    <td className="mono">{dst}</td>
                    <td><span className="proto" style={{ background: protoColor(c.frame) }}>{proto}</span>{c.frame.l2.type === 'ethernet' && c.frame.l2.vlan !== undefined && <span className="tag">802.1Q {c.frame.l2.vlan}</span>}</td>
                    <td className="mono">{frameSize(c.frame)}</td>
                    <td className="info">{c.status !== 'ok' && <b className="lost">[{c.status === 'collision' ? 'ÇARPIŞMA' : c.status === 'cut' ? 'KESİLDİ' : 'KAYIP'}] </b>}{frameInfo(c.frame)}</td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={8} className="muted center">Yakalanan paket yok. Bir terminalden ping atın veya “Hızlı PDU” aracını kullanın.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <div className="an-right">{rec ? <PacketDetail rec={rec} /> : <div className="muted center pad">Ayrıntıları görmek için bir paket seçin (tablodan ya da tuvaldeki hareketli pakete tıklayarak).</div>}</div>
    </div>
  );
}

function currentOp(rec: CaptureRecord): { device: string; op: string } {
  const inflight = net.inflight.find((t) => t.captureNo === rec.no);
  if (inflight && inflight.status === 'ok') return { device: `${rec.fromName} → ${rec.toName}`, op: `${rec.cable} üzerinde iletiliyor (fiziksel katman)` };
  if (rec.status !== 'ok') return { device: `${rec.fromName} → ${rec.toName}`, op: rec.note ?? 'Çerçeve iletilemedi' };
  const ev = net.events.filter((e) => e.flow === rec.frame.flow && e.deviceId === rec.to.device && e.time >= rec.time).sort((a, b) => a.time - b.time || a.id - b.id);
  const first = ev.find((e) => e.time >= rec.time + 0.001) ?? ev[0];
  return { device: rec.toName, op: first?.text ?? (net.time < rec.time + 1 ? 'Yolda' : 'Alındı') };
}

function PacketDetail({ rec }: { rec: CaptureRecord }) {
  const f = rec.frame;
  const p = f.payload;
  const pp = ports(f);
  const op = currentOp(rec);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const tree = dissect(f, rec.cable);
  const card: [string, string][] = [
    ['Kaynak IP', p.kind === 'ARP' ? p.senderIp : p.src], ['Hedef IP', p.kind === 'ARP' ? p.targetIp : p.dst],
    ['Kaynak MAC', l2Src(f)], ['Hedef MAC', l2Dst(f)],
    ['Protokol', topProtocol(f)], ['Çerçeve türü', frameTypeName(f)],
    ['Kaynak port', pp.src !== undefined ? String(pp.src) : '—'], ['Hedef port', pp.dst !== undefined ? String(pp.dst) : '—'],
    ['Paket boyutu', `${frameSize(f)} bayt`], ['TTL', p.kind === 'IPv4' ? String(p.ttl) : '— (ARP)'],
    ['Geçerli cihaz', op.device], ['Hesaplanan gecikme', `${rec.estMs.toFixed(3)} ms (serileştirme ${rec.serializationUs.toFixed(1)} µs)`],
  ];
  return (
    <div className="pkt-detail">
      <div className="pd-head"><span className="proto" style={{ background: protoColor(f) }}>{topProtocol(f)}</span> <b>#{rec.no}</b> {rec.fromName} ({rec.fromPort}) → {rec.toName} ({rec.toPort})</div>
      <div className="pd-card">{card.map(([k, v]) => <div key={k}><span>{k}</span><b className="mono">{v}</b></div>)}</div>
      <div className="pd-op"><span>Geçerli işlem</span>{op.op}</div>
      <div className="pd-tree">
        {tree.map((n, i) => (
          <div key={i} className="pd-node">
            <button onClick={() => setOpen({ ...open, [i]: !open[i] })}><span className={`chev ${open[i] ? 'open' : ''}`}>›</span><span className="lyr">K{n.layer}</span>{n.title}</button>
            {open[i] && <div className="pd-fields">{n.fields.map(([k, v], j) => <div key={j}><span>{k}:</span> <b className="mono">{v}</b></div>)}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Journey() {
  const selected = useStore((s) => s.selectedCap);
  const set = useStore((s) => s.set);
  const flows = useMemo(() => {
    const m = new Map<number, CaptureRecord>();
    for (const c of net.capture) if (c.frame.flow > 0 && !m.has(c.frame.flow)) m.set(c.frame.flow, c);
    return [...m.entries()].slice(-30).reverse();
  }, [net.capture.at(-1)?.no]); // eslint-disable-line react-hooks/exhaustive-deps
  const rec = selected !== null ? net.capture.find((c) => c.no === selected) : undefined;
  const flow = rec?.frame.flow ?? flows[0]?.[0];
  const items = useMemo(() => {
    if (!flow) return [];
    type It = { t: number; k: number; id: number; cap?: CaptureRecord; ev?: TraceEvent };
    const caps: It[] = net.capture.filter((c) => c.frame.flow === flow).map((c) => ({ t: c.time, k: 0, id: c.no, cap: c }));
    const evs: It[] = net.events.filter((e) => e.flow === flow).map((e) => ({ t: e.time, k: 1, id: e.id, ev: e }));
    return [...caps, ...evs].sort((a, b) => a.t - b.t || a.k - b.k || a.id - b.id).slice(-400);
  }, [flow, net.version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="journey">
      <div className="jr-flows">
        <div className="jr-h">Akışlar <small>(kullanıcı işlemleri)</small></div>
        {flows.map(([f, c]) => (
          <button key={f} className={f === flow ? 'on' : ''} onClick={() => set({ selectedCap: c.no })}>
            <span className="proto" style={{ background: protoColor(c.frame) }}>{topProtocol(c.frame)}</span>
            <span>#{f} · {c.fromName}</span>
          </button>
        ))}
        {!flows.length && <p className="muted pad">Henüz trafik yok.</p>}
      </div>
      <div className="jr-steps">
        <div className="jr-h">Adım adım yolculuk <small>— her cihazın verdiği karar</small>
          <div className="sp" />
          <button className="btn sm" onClick={() => useStore.getState().set({ running: false, stepTarget: net.nextEventTime() })}>⏭ Sonraki olay</button>
        </div>
        <ol>
          {items.map((it, i) => it.k === 0 ? (
            <li key={`c${it.id}`} className={`hop ${it.cap!.status !== 'ok' ? 'bad' : ''} ${selected === it.id ? 'sel' : ''}`} onClick={() => set({ selectedCap: it.id })}>
              <span className="t mono">{(it.t / 1000).toFixed(2)}s</span>
              <span className="proto" style={{ background: protoColor(it.cap!.frame) }}>{topProtocol(it.cap!.frame)}</span>
              <b>{it.cap!.fromName}</b> <span className="muted">{it.cap!.fromPort}</span> ⟶ <b>{it.cap!.toName}</b> <span className="muted">{it.cap!.toPort}</span>
              <span className="muted"> · {it.cap!.cable}</span>{it.cap!.status !== 'ok' && <b className="lost"> · {it.cap!.status === 'collision' ? 'çarpışma' : 'kayıp'}</b>}
            </li>
          ) : (
            <li key={`e${it.id}`} className={`ev ${it.ev!.level}`}>
              <span className="t mono">{(it.t / 1000).toFixed(2)}s</span>
              {it.ev!.layer && <span className="lyr">K{it.ev!.layer}</span>}
              <b>{it.ev!.deviceName}:</b> {it.ev!.text}
            </li>
          ))}
          {!items.length && <li className="muted">Bir paket seçin ya da trafik başlatın.</li>}
        </ol>
        {i18nNote}
      </div>
    </div>
  );
}
const i18nNote = <p className="hint pad">Süreler simülasyon zamanıdır (animasyon için yavaşlatılmış). Gerçek gecikme tahmini, analizördeki “Hesaplanan gecikme” alanındadır.</p>;

const OSI = [
  { n: 7, tr: 'Uygulama', en: 'Application', pdu: 'Veri', ex: 'HTTP, DNS, DHCP, FTP, SSH' },
  { n: 6, tr: 'Sunum', en: 'Presentation', pdu: 'Veri', ex: 'TLS şifreleme, kodlama' },
  { n: 5, tr: 'Oturum', en: 'Session', pdu: 'Veri', ex: 'Oturum yönetimi' },
  { n: 4, tr: 'Taşıma', en: 'Transport', pdu: 'Segment / Datagram', ex: 'TCP, UDP — port numaraları' },
  { n: 3, tr: 'Ağ', en: 'Network', pdu: 'Paket', ex: 'IPv4, ICMP, ESP — yönlendirme' },
  { n: 2, tr: 'Veri Bağı', en: 'Data Link', pdu: 'Çerçeve', ex: 'Ethernet, 802.1Q, ARP, PPP — MAC' },
  { n: 1, tr: 'Fiziksel', en: 'Physical', pdu: 'Bit', ex: 'Kablo, fiber, radyo, sinyal' },
];

function Osi() {
  const selected = useStore((s) => s.selectedCap);
  const sel = useStore((s) => s.sel);
  const topo = useStore((s) => s.topo);
  const rec = selected !== null ? net.capture.find((c) => c.no === selected) : undefined;
  const layers = rec ? new Set(osiLayers(rec.frame)) : new Set<number>();
  const dev = sel.devices.length === 1 ? topo.devices.find((d) => d.id === sel.devices[0]) : undefined;
  const devTop = dev ? DEVICES[dev.type].osi : 0;
  const f = rec?.frame;
  const enc: { label: string; layer: number; color: string }[] = [];
  if (f) {
    enc.push({ label: f.l2.type === 'ppp' ? 'PPP' : f.l2.vlan !== undefined ? 'Eth+802.1Q' : 'Ethernet', layer: 2, color: '#4ea4ff' });
    if (f.payload.kind === 'ARP') enc.push({ label: 'ARP', layer: 2, color: '#ffb547' });
    else {
      enc.push({ label: 'IPv4', layer: 3, color: '#35d0a4' });
      const pl = f.payload.payload;
      if (pl.kind === 'ESP') enc.push({ label: 'ESP 🔒 [şifreli iç paket]', layer: 3, color: '#ff5d73' });
      else if (pl.kind === 'ICMP') enc.push({ label: 'ICMP', layer: 3, color: '#35d0a4' });
      else {
        enc.push({ label: pl.kind, layer: 4, color: '#c38cff' });
        if (pl.app) enc.push({ label: pl.app.kind, layer: 7, color: '#ff9b47' });
      }
    }
    if (f.l2.type === 'ethernet') enc.push({ label: 'FCS', layer: 2, color: '#4ea4ff' });
  }
  return (
    <div className="osi">
      <div className="osi-stack">
        {OSI.map((l) => {
          const on = layers.has(l.n);
          const devOn = dev && (devTop === 7 ? true : l.n <= devTop);
          return (
            <div key={l.n} className={`osi-row ${on ? 'on' : ''} ${devOn ? 'dev' : ''}`}>
              <span className="n">{l.n}</span>
              <span className="nm"><b>{l.tr}</b> <small>{l.en}</small></span>
              <span className="pdu">{l.pdu}</span>
              <span className="ex">{l.ex}</span>
            </div>
          );
        })}
      </div>
      <div className="osi-side">
        {rec ? (
          <>
            <div className="jr-h">Seçili paket: #{rec.no} {topProtocol(rec.frame)}</div>
            <p className="muted">Vurgulanan katmanlar bu paketin taşıdığı başlıklardır. Gönderen cihazda yukarıdan aşağı kapsüllenir, alıcıda aşağıdan yukarı açılır.</p>
            <div className="encap">{enc.map((e, i) => <div key={i} style={{ background: e.color }}><small>K{e.layer}</small>{e.label}</div>)}</div>
          </>
        ) : <p className="muted">Bir paket seçtiğinizde geçtiği OSI katmanları burada vurgulanır.</p>}
        {dev && <p className="dev-note"><b>{dev.name}</b> ({DEVICES[dev.type].tr}) {devTop === 7 ? 'uç cihazdır; tüm katmanları kullanır.' : devTop === 1 ? 'yalnızca 1. katmanda (fiziksel) çalışır: bitleri/sinyali kopyalar, adres okumaz.' : devTop === 2 ? '2. katmana kadar çalışır: MAC adreslerine bakar, IP’yi incelemez.' : '3. katmana kadar çalışır: IP başlığına göre yönlendirme kararı verir.'}</p>}
      </div>
    </div>
  );
}

function Events() {
  const topo = useStore((s) => s.topo);
  const [dev, setDev] = useState('');
  const [lvl, setLvl] = useState('');
  const list = net.events.filter((e) => (!dev || e.deviceId === dev) && (!lvl || e.level === lvl)).slice(-400).reverse();
  return (
    <div className="events">
      <div className="an-bar">
        <select value={dev} onChange={(e) => setDev(e.target.value)}><option value="">Tüm cihazlar</option>{topo.devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select value={lvl} onChange={(e) => setLvl(e.target.value)}><option value="">Tüm düzeyler</option><option value="info">Bilgi</option><option value="warn">Uyarı</option><option value="error">Hata</option></select>
        <span className="muted">{list.length} olay (en yeni üstte)</span>
      </div>
      <div className="log-list">
        {list.map((l) => <div key={l.id} className={`log ${l.level}`}><span className="mono">{(l.time / 1000).toFixed(2)}s</span>{l.layer && <span className="lyr">K{l.layer}</span>}<b>{l.deviceName}</b><span>{l.text}</span></div>)}
      </div>
    </div>
  );
}

function Issues({ issues }: { issues: ReturnType<typeof validate> }) {
  const select = useStore((s) => s.select);
  if (!issues.length) return <p className="muted pad">✓ Yapılandırma sorunu bulunamadı.</p>;
  const order = { error: 0, warn: 1, info: 2 };
  return (
    <div className="issues">
      {[...issues].sort((a, b) => order[a.level] - order[b.level]).map((i) => (
        <button key={i.key} className={`issue ${i.level}`} onClick={() => (i.linkId ? select([], [i.linkId]) : select(i.deviceIds))}>
          <span className="ic">{i.level === 'error' ? '⛔' : i.level === 'warn' ? '⚠' : 'ℹ'}</span>{i.text}
        </button>
      ))}
    </div>
  );
}

function Traffic() {
  const topo = useStore((s) => s.topo);
  const ipDevs = topo.devices.filter((d) => net.devices.get(d.id) instanceof L3Device);
  const [src, setSrc] = useState('');
  const [kind, setKind] = useState('ping');
  const [target, setTarget] = useState('');
  const [count, setCount] = useState(3);
  const [log, setLog] = useState<string[]>([]);
  const add = (s: string) => setLog((l) => [...l.slice(-30), s]);
  const srcDev = (src || ipDevs[0]?.id) as string;
  const run = () => {
    const d = net.devices.get(srcDev) as L3Device | undefined;
    if (!d) return;
    const tgt = target.trim();
    if (!tgt && kind !== 'dhcp') { add('Hedef girin (IP veya ad).'); return; }
    const name = d.name;
    if (kind === 'ping') d.ping(tgt, count, (e) => { if (e.type === 'done') add(`${name} → ${tgt}: ${e.received}/${e.sent} yanıt`); if (e.type === 'error') add(e.text); });
    else if (kind === 'tracert') d.traceroute(tgt, (e) => { if (e.type === 'hop') add(`  ${e.ttl}. ${e.from ?? '*'}`); if (e.type === 'done') add(`${name} → ${tgt}: izleme ${e.reached ? 'tamamlandı' : 'tamamlanamadı'}`); });
    else if (kind === 'dns') d.resolve(tgt, (ip, err) => add(`${name}: ${tgt} → ${ip ?? err}`));
    else if (kind === 'dhcp') { const ifs = d.ifs().filter((i) => i.cfg.addressing === 'dhcp'); ifs.forEach((i) => d.startDhcp(i.id)); add(ifs.length ? `${name}: DHCP yenileme başlatıldı` : `${name}: DHCP kullanan arayüz yok`); }
    else {
      const port = { http: 80, https: 443, ssh: 22, ftp: 21 }[kind]!;
      const appKind = ({ http: 'HTTP', https: 'TLS', ssh: 'SSH', ftp: 'FTP' } as const)[kind as 'http'];
      d.tcpRequest(tgt, port, { kind: appKind, text: kind === 'http' ? `GET / HTTP/1.1  Host: ${tgt}` : kind === 'https' ? `ClientHello (SNI: ${tgt})` : kind === 'ssh' ? 'SSH-2.0-NetLab_istemci' : 'USER anonymous' }, (e) => {
        if (e.type === 'data') add(`${name} ← ${e.app.text}`);
        if (e.type === 'refused') add(`${name}: ${tgt}:${port} bağlantı reddedildi (RST)`);
        if (e.type === 'timeout') add(`${name}: ${tgt}:${port} zaman aşımı`);
        if (e.type === 'error') add(`${name}: ${e.text}`);
      });
    }
    add(`▶ ${name}: ${kind.toUpperCase()} ${tgt}`);
    if (!useStore.getState().running) add('(Simülasyon duraklatılmış — ▶ ile oynatın)');
  };
  return (
    <div className="traffic">
      <div className="tr-form">
        <label className="field"><span>Kaynak <small>Source</small></span><select value={srcDev} onChange={(e) => setSrc(e.target.value)}>{ipDevs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="field"><span>Trafik türü <small>Type</small></span>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="ping">ICMP Echo (ping)</option><option value="tracert">Traceroute (TTL)</option><option value="dns">DNS sorgusu</option>
            <option value="http">HTTP (TCP 80)</option><option value="https">HTTPS (TCP 443)</option><option value="ssh">SSH (TCP 22)</option><option value="ftp">FTP (TCP 21)</option><option value="dhcp">DHCP yenile</option>
          </select>
        </label>
        <label className="field"><span>Hedef <small>Destination</small></span>
          <input className="mono" list="tr-targets" placeholder="IP veya alan adı" value={target} onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') run(); }} />
          <datalist id="tr-targets">{ipDevs.map((d) => { const ip = (net.devices.get(d.id) as L3Device).primaryIp(); return ip ? <option key={d.id} value={ip}>{d.name}</option> : null; })}</datalist>
        </label>
        {kind === 'ping' && <label className="field"><span>Adet</span><input type="number" min={1} max={10} value={count} onChange={(e) => setCount(Math.max(1, Math.min(10, Number(e.target.value))))} /></label>}
        <button className="btn primary" onClick={run} disabled={!ipDevs.length}>Gönder</button>
      </div>
      <div className="tr-log mono">{log.map((l, i) => <div key={i}>{l}</div>)}{!log.length && <span className="muted">Sonuçlar burada görünür. Paketleri tuvalde ve Paket Analizörü’nde izleyin.</span>}</div>
    </div>
  );
}

const PROTOS: [string, 'full' | 'partial' | 'none', string][] = [
  ['Ethernet II', 'full', 'MAC adresleme, yayın, NIC filtreleme, çerçeve boyutu (min. 64 bayt)'],
  ['ARP', 'full', 'İstek/yanıt, önbellek, gereksiz ARP ile IP çakışması tespiti, yeniden deneme'],
  ['IPv4', 'full', 'TTL, en uzun önek eşleşmesi, doğrudan bağlı/statik/varsayılan yollar'],
  ['ICMP', 'full', 'Echo, Time Exceeded (traceroute), Destination/Port Unreachable'],
  ['UDP', 'full', 'Port tabanlı teslim; kapalı porta ICMP port ulaşılamaz'],
  ['TCP', 'partial', 'Üçlü el sıkışma, RST, FIN kapanışı, seq/ack; pencere/yeniden iletim/tıkanıklık denetimi yok'],
  ['DHCP', 'full', 'DORA, havuz, kira, NAK, APIPA geri dönüşü, yönlendirici WAN istemcisi'],
  ['DNS', 'full', 'A kaydı sorgu/yanıt, NXDOMAIN, önbellek, yönlendirici DNS vekili'],
  ['HTTP', 'partial', 'TCP üzerinde tek istek/yanıt (GET → 200 OK)'],
  ['HTTPS / TLS', 'partial', 'TCP 443 + ClientHello/ServerHello özeti; kriptografi modellenmez'],
  ['SSH', 'partial', 'TCP 22 bağlantısı ve sürüm başlığı; anahtar değişimi yok'],
  ['FTP', 'partial', 'TCP 21 bağlantısı ve karşılama mesajı; veri kanalı yok'],
  ['802.1Q VLAN', 'full', 'Erişim/trunk portları, izinli VLAN listesi, yerel (native) VLAN, alt arayüzler'],
  ['STP (802.1D)', 'partial', 'Kök seçimi, port rolleri, engelleme, durum geçişleri; BPDU çerçeveleri tek tek gönderilmez'],
  ['NAT / PAT', 'full', 'İç/dış arayüz, port çevirisi (overload), ICMP kimlik çevirisi'],
  ['IPsec (ESP)', 'partial', 'Siteler arası tünel, kapsülleme, anahtar uyumu doğrulaması; IKE ve şifreleme matematiği yok'],
  ['PPP (seri)', 'full', 'Seri hatlarda Ethernet yerine PPP çerçeveleme'],
  ['CSMA/CD', 'full', 'Hub’da çarpışma, sıkışma, ikili üstel geri çekilme, taşıyıcı algılama'],
  ['802.11 Wi-Fi', 'partial', 'SSID/güvenlik/parola eşleşmesi, kapsama ve RSSI; 4 yönlü el sıkışma ve kanal çakışması yok'],
  ['PoE (802.3af/at)', 'partial', 'Güç bütçesi hesabı; güç yokken kapanma modellenmez'],
  ['IPv6', 'none', 'Modellenmedi — gösterilmez'],
  ['OSPF', 'none', 'Modellenmedi — yalnızca statik yönlendirme kullanılır'],
  ['BGP', 'none', 'Modellenmedi'],
];

function Protocols() {
  return (
    <div className="protocols">
      <p className="hint pad">Bu tablo, simülasyon motorunun gerçekten neyi modellediğini dürüstçe gösterir. “Modellenmedi” olan protokoller hiçbir yerde çalışıyormuş gibi gösterilmez.</p>
      <table className="data-table">
        <thead><tr><th>Protokol</th><th>Durum</th><th>Kapsam</th></tr></thead>
        <tbody>
          {PROTOS.map(([n, s, d]) => <tr key={n}><td><b>{n}</b></td><td><span className={`tag ${s === 'full' ? 'ok' : s === 'partial' ? 'warn' : 'bad'}`}>{s === 'full' ? 'Modellendi' : s === 'partial' ? 'Kısmen' : 'Modellenmedi'}</span></td><td className="muted">{d}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}
