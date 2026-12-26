import { CABLES, CABLE_ORDER, DEVICES, checkLinkCompat, getPort, mediaName } from '../sim/catalog';
import { L3Device } from '../sim/devices/l3';
import { maskToPrefix } from '../sim/ip';
import { PROTO_COLORS } from '../sim/packets';
import type { CableType, DeviceNode, LinkNode } from '../sim/types';
import { net, useStore } from '../store';
import { DeviceThumb } from './glyphs';
import { useNetVersion } from './hooks';
import { NumField, TextField } from './fields';

export function Inspector() {
  const sel = useStore((s) => s.sel);
  const topo = useStore((s) => s.topo);
  useNetVersion(3);
  if (sel.devices.length === 1 && !sel.links.length) {
    const n = topo.devices.find((d) => d.id === sel.devices[0]);
    if (n) return <aside className="inspector"><DeviceInspector node={n} /></aside>;
  }
  if (sel.links.length === 1 && !sel.devices.length) {
    const l = topo.links.find((x) => x.id === sel.links[0]);
    if (l) return <aside className="inspector"><LinkInspector link={l} /></aside>;
  }
  if (sel.devices.length > 1) return <aside className="inspector"><MultiInspector /></aside>;
  return <aside className="inspector"><LabSummary /></aside>;
}

function Section({ title, en, children }: { title: string; en?: string; children: React.ReactNode }) {
  return (
    <section className="ins-sec">
      <div className="ins-sec-title">{title}{en && <small>{en}</small>}</div>
      {children}
    </section>
  );
}

function DeviceInspector({ node }: { node: DeviceNode }) {
  const s = useStore.getState();
  const def = DEVICES[node.type];
  const sim = net.devices.get(node.id);
  const l3 = sim instanceof L3Device ? sim : null;
  const stpB = net.stp.bridges.get(node.id);
  return (
    <>
      <div className="ins-head">
        <div className="ins-thumb"><DeviceThumb type={node.type} size={64} /></div>
        <div className="ins-titles">
          <TextField className="ins-name" value={node.name} onCommit={(v) => v.trim() && s.commit((d) => { const x = d.devices.find((y) => y.id === node.id)!; x.name = v.trim(); x.config.hostname = v.trim().replace(/\s+/g, '-'); })} />
          <div className="ins-type">{def.tr} <span>· {def.en}</span></div>
          <div className="ins-badges">
            <span className="badge">OSI {def.osi === 7 ? '1–7' : `K${def.osi}`}</span>
            <span className="badge">{node.config.model}</span>
            {stpB?.isRoot && <span className="badge ok">STP kök</span>}
          </div>
        </div>
      </div>
      <div className="ins-actions">
        <button className="btn primary" onClick={() => s.openWindow('config', node.id)}>Yapılandır</button>
        <button className="btn" onClick={() => s.openWindow('terminal', node.id)}>Terminal</button>
        <button className="btn" onClick={() => s.set({ edu: node.type })}>Eğitim</button>
      </div>
      <div className="ins-actions small">
        <button className="btn ghost sm" onClick={() => s.rotateSelection()} title="R">⟳ Döndür</button>
        <button className="btn ghost sm" onClick={() => s.duplicateSelection()} title="Ctrl+D">⧉ Çoğalt</button>
        <button className="btn ghost sm danger" onClick={() => s.deleteSelection()} title="Delete">✕ Sil</button>
      </div>
      <p className="ins-summary">{def.summary}</p>

      {l3 && (
        <Section title="IP Adresleri" en="IP configuration">
          <table className="kv-table">
            <tbody>
              {l3.ipSummary().map((x) => (
                <tr key={x.ifc.id}>
                  <td>{x.ifc.name}</td>
                  <td className="mono">{x.ip ? `${x.ip}/${maskToPrefix(x.mask!)}` : <span className="muted">{x.dhcp ? (x.phase === 'discover' || x.phase === 'request' ? 'DHCP bekleniyor…' : 'DHCP') : '—'}</span>}{x.dyn?.apipa && <span className="tag warn">APIPA</span>}</td>
                  <td><span className={`dot ${x.up ? 'up' : 'down'}`} /></td>
                </tr>
              ))}
              {!l3.forwarding && (
                <tr><td>Ağ geçidi</td><td className="mono" colSpan={2}>{l3.gateway() ?? <span className="muted">—</span>}</td></tr>
              )}
            </tbody>
          </table>
        </Section>
      )}

      <Section title="Portlar" en="Interfaces">
        <div className="port-list">
          {def.ports.map((p) => {
            const links = net.linksOf(node.id, p.id);
            const peerNames = links.map((l) => {
              const pe = net.peer(l, node.id, p.id);
              return `${net.deviceName(pe.device)} ${net.devices.get(pe.device)?.portName(pe.port) ?? ''}`;
            });
            const up = links.some((l) => net.linkStatus.get(l.id)?.up);
            const st = p.multi ? null : net.stpState(node.id, p.id);
            return (
              <div key={p.id} className="port-row" title={`${mediaName(p.media)} · ${p.speed >= 1000 ? p.speed / 1000 + ' Gb/s' : p.speed + ' Mb/s'}`}>
                <span className={`dot ${!links.length ? 'none' : up ? (st === 'blocking' ? 'warn' : 'up') : 'down'}`} />
                <b>{p.name}</b>
                <span className="muted">{peerNames.length ? `→ ${peerNames.join(', ')}` : mediaName(p.media)}</span>
                {st === 'blocking' && <span className="tag warn">STP BLK</span>}
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}

function LinkInspector({ link }: { link: LinkNode }) {
  const s = useStore.getState();
  const topo = useStore((x) => x.topo);
  const st = net.linkStatus.get(link.id);
  const cable = CABLES[link.cable];
  const na = topo.devices.find((d) => d.id === link.a.device)!, nb = topo.devices.find((d) => d.id === link.b.device)!;
  const pa = getPort(na.type, link.a.port)!, pb = getPort(nb.type, link.b.port)!;
  const mut = (fn: (l: LinkNode) => void) => s.commit((d) => { const l = d.links.find((x) => x.id === link.id); if (l) fn(l); });
  const compatible = CABLE_ORDER.filter((c) => !checkLinkCompat(c, { def: pa, type: na.type }, { def: pb, type: nb.type }));
  return (
    <>
      <div className="ins-head link">
        <div className="cable-swatch" style={{ background: cable.color }} />
        <div className="ins-titles">
          <div className="ins-name static">{cable.tr}</div>
          <div className="ins-type">{cable.en}</div>
        </div>
      </div>
      <div className="link-ends">
        <div><b>{na.name}</b><span>{pa.name}</span></div>
        <div className="arrow">⇄</div>
        <div><b>{nb.name}</b><span>{pb.name}</span></div>
      </div>
      <Section title="Durum" en="Link status">
        <div className={`status-line ${st?.up ? 'ok' : 'bad'}`}>{st?.up ? (st.lossExtra ? '⚠ Çalışıyor, sinyal zayıf' : '● Bağlantı etkin (link up)') : `✕ ${st?.reason ?? 'Bağlantı yok'}`}</div>
        {st?.up && st.lossExtra > 0 && <div className="status-note">{st.reason}</div>}
        <table className="kv-table">
          <tbody>
            <tr><td>Hız</td><td className="mono">{st ? (st.speedMbps >= 1000 ? `${st.speedMbps / 1000} Gb/s` : `${st.speedMbps} Mb/s`) : '—'}{st?.halfDuplex ? ' (yarı çift yönlü)' : ' (tam çift yönlü)'}</td></tr>
            {link.cable === 'wireless' && st?.distanceM !== undefined && <tr><td>Mesafe / RSSI</td><td className="mono">{st.distanceM.toFixed(1)} m · {st.rssi} dBm</td></tr>}
            <tr><td>Sinyal kalitesi</td><td><div className="meter"><div style={{ width: `${Math.round((st?.quality ?? 0) * 100)}%`, background: (st?.quality ?? 0) > 0.6 ? '#35d0a4' : (st?.quality ?? 0) > 0.3 ? '#ffb547' : '#ff5d73' }} /></div></td></tr>
            <tr><td>Azami uzunluk</td><td className="mono">{Number.isFinite(cable.maxLengthM) ? `${cable.maxLengthM} m` : 'kapsama alanı'}</td></tr>
          </tbody>
        </table>
      </Section>
      <Section title="Kablo" en="Cable properties">
        <label className="field"><span>Kablo türü <small>Cable type</small></span>
          <select value={link.cable} onChange={(e) => mut((l) => { l.cable = e.target.value as CableType; l.lengthM = CABLES[l.cable].defaultLength; })}>
            {compatible.map((c) => <option key={c} value={c}>{CABLES[c].tr}</option>)}
          </select>
        </label>
        {link.cable !== 'wireless' && <NumField label="Uzunluk (m)" en="Length" value={link.lengthM} min={0.5} max={100000} onCommit={(v) => mut((l) => { l.lengthM = v; })} />}
        <NumField label="Paket kaybı (%)" en="Packet loss" value={link.lossPct} min={0} max={100} onCommit={(v) => mut((l) => { l.lossPct = v; })} />
        <NumField label="Ek gecikme (ms)" en="Added latency" value={link.delayMs} min={0} max={5000} onCommit={(v) => mut((l) => { l.delayMs = v; })} />
        <div className="ins-actions">
          <button className={`btn ${link.up ? 'warn' : 'primary'}`} onClick={() => mut((l) => { l.up = !l.up; })}>{link.up ? 'Kabloyu çek (kopar)' : 'Kabloyu tak'}</button>
          <button className="btn ghost danger" onClick={() => s.deleteSelection()}>Sil</button>
        </div>
      </Section>
    </>
  );
}

function MultiInspector() {
  const s = useStore.getState();
  const sel = useStore((x) => x.sel);
  return (
    <>
      <div className="ins-head"><div className="ins-titles"><div className="ins-name static">{sel.devices.length} cihaz seçili</div><div className="ins-type">Çoklu seçim</div></div></div>
      <div className="ins-actions">
        <button className="btn primary" onClick={() => s.groupSelection()}>Grupla</button>
        <button className="btn" onClick={() => s.duplicateSelection()}>Çoğalt</button>
        <button className="btn" onClick={() => s.rotateSelection()}>Döndür</button>
        <button className="btn ghost danger" onClick={() => s.deleteSelection()}>Sil</button>
      </div>
    </>
  );
}

function LabSummary() {
  const topo = useStore((s) => s.topo);
  const counts = new Map<string, number>();
  for (const d of topo.devices) counts.set(DEVICES[d.type].category, (counts.get(DEVICES[d.type].category) ?? 0) + 1);
  return (
    <>
      <div className="ins-head"><div className="ins-titles"><div className="ins-kicker">Laboratuvar</div><div className="ins-name static">{topo.name}</div><div className="ins-type">{topo.devices.length} cihaz · {topo.links.length} bağlantı · {topo.groups.length} grup</div></div></div>
      <Section title="Port LED’leri" en="Link LEDs">
        <div className="legend">
          <div><span className="led" style={{ background: '#35d0a4' }} /> Bağlı, iletim (forwarding)</div>
          <div><span className="led blink" style={{ background: '#ffb547' }} /> STP dinleme/öğrenme</div>
          <div><span className="led" style={{ background: '#ffb547' }} /> STP engelli (blocking)</div>
          <div><span className="led" style={{ background: '#ff5d73' }} /> Hata: kapalı, kapsama dışı, kimlik doğrulama</div>
          <div><span className="led" style={{ background: '#28313b' }} /> Kablo yok</div>
        </div>
      </Section>
      <Section title="Paket renkleri" en="Packet colors">
        <div className="legend cols">
          {Object.entries(PROTO_COLORS).filter(([k]) => !['TCP', 'UDP', 'FTP', 'SSH'].includes(k)).map(([k, c]) => <div key={k}><span className="pkt-sw" style={{ background: c }} />{k}</div>)}
        </div>
      </Section>
      <Section title="Kısayollar" en="Shortcuts">
        <div className="shortcuts">
          <div><kbd>Del</kbd> Sil</div><div><kbd>Ctrl</kbd>+<kbd>Z</kbd>/<kbd>Y</kbd> Geri/İleri</div>
          <div><kbd>Ctrl</kbd>+<kbd>D</kbd> Çoğalt</div><div><kbd>Ctrl</kbd>+<kbd>G</kbd> Grupla</div>
          <div><kbd>R</kbd> Döndür</div><div><kbd>Space</kbd> Duraklat/Oynat</div>
          <div><kbd>N</kbd> Tek adım</div><div><kbd>Ctrl</kbd>+<kbd>S</kbd> Kaydet</div>
          <div><kbd>T</kbd> Terminal</div><div><kbd>Esc</kbd> Seçim aracı</div>
        </div>
      </Section>
    </>
  );
}
