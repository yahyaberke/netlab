import type { JSX } from 'react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CABLES, DEVICES, PX_PER_M, cableFitsPort, checkLinkCompat, getPort, mediaName } from '../sim/catalog';
import { frameInfo, protoColor, topProtocol } from '../sim/packets';
import type { CableType, DeviceNode, LinkNode, Topology } from '../sim/types';
import { L3Device } from '../sim/devices/l3';
import { autoMesh, deviceIp, net, useStore } from '../store';
import { DeviceBody, ledPos, type PortLed } from './glyphs';
import { bezierAt, cablePath, contentBounds, deviceBox, localWorld, pathD, portWorldById } from './geometry';
import { useFrame, useNetVersion } from './hooks';
import { ScenarioPanel } from './ScenarioPanel';
import { validate } from '../sim/validate';

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { kind: 'move'; sx: number; sy: number; starts: Map<string, { x: number; y: number }>; moved: boolean; mesh: boolean }
  | { kind: 'marquee'; sx: number; sy: number; x: number; y: number; additive: boolean }
  | null;

function portLeds(node: DeviceNode): Record<string, PortLed> {
  const out: Record<string, PortLed> = {};
  for (const p of DEVICES[node.type].ports) {
    const links = net.linksOf(node.id, p.id);
    if (!links.length) { out[p.id] = 'none'; continue; }
    if (node.ifaces[p.id]?.enabled === false) { out[p.id] = 'down'; continue; }
    const ups = links.filter((l) => net.linkStatus.get(l.id)?.up);
    if (!ups.length) { out[p.id] = links.every((l) => !l.up) ? 'none' : 'down'; continue; }
    const atts = p.multi ? ups.map((l) => `${p.id}@${l.id}`) : [p.id];
    const states = atts.map((a) => net.stpState(node.id, a));
    if (states.every((s) => s === 'blocking')) out[p.id] = 'blocked';
    else if (states.some((s) => s === 'listening' || s === 'learning')) out[p.id] = 'transition';
    else out[p.id] = 'up';
  }
  return out;
}

const Device = memo(function Device(props: {
  node: DeviceNode; selected: boolean; leds: string; issue: 'error' | 'warn' | null; ip?: string; showIp: boolean;
  highlight?: Record<string, 'ok' | 'bad' | 'pending'>; pduSrc: boolean;
}) {
  const { node, selected, issue, ip, showIp, highlight, pduSrc } = props;
  const d = DEVICES[node.type];
  const leds = JSON.parse(props.leds) as Record<string, PortLed>;
  const box = deviceBox(node);
  return (
    <g className="device" data-device={node.id}>
      {(selected || pduSrc) && (
        <rect x={box.x - 8} y={box.y - 8} width={box.w + 16} height={box.h + 16} rx={10} fill={pduSrc ? 'rgba(53,208,164,0.08)' : 'rgba(78,164,255,0.08)'} stroke={pduSrc ? '#35d0a4' : '#4ea4ff'} strokeWidth={1.4} strokeDasharray="5 4" />
      )}
      <g transform={`translate(${node.x},${node.y}) rotate(${node.rotation}) translate(${-d.w / 2},${-d.h / 2})`} filter="url(#fShadow)">
        <DeviceBody type={node.type} leds={leds} highlightPorts={highlight} />
      </g>
      <text x={node.x} y={box.y + box.h + 15} textAnchor="middle" className="dev-name">{node.name}</text>
      {showIp && ip && <text x={node.x} y={box.y + box.h + 27} textAnchor="middle" className="dev-ip">{ip}</text>}
      {issue && (
        <g transform={`translate(${box.x + box.w - 2},${box.y - 2})`}>
          <circle r={7} fill={issue === 'error' ? '#ff5d73' : '#ffb547'} stroke="#0b0f15" strokeWidth={2} />
          <text y={3.5} textAnchor="middle" fontSize={10} fontWeight={800} fill="#0b0f15">!</text>
        </g>
      )}
    </g>
  );
});

function LinkView({ link, a, b, selected, highlighted }: { link: LinkNode; a: DeviceNode; b: DeviceNode; selected: boolean; highlighted: boolean }) {
  const st = net.linkStatus.get(link.id);
  const c = cablePath(a, b, link);
  const d = pathD(c);
  const cable = CABLES[link.cable];
  const up = st?.up ?? false;
  const pulled = !link.up;
  const degraded = up && (st?.lossExtra ?? 0) > 0;
  const mid = bezierAt(c, 0.5);
  const color = up ? cable.color : pulled ? '#4a5563' : '#ff5d73';
  return (
    <g className="link" data-link={link.id}>
      <path d={d} stroke="transparent" strokeWidth={14} fill="none" />
      {(selected || highlighted) && <path d={d} stroke={highlighted ? '#ffffff' : '#4ea4ff'} strokeOpacity={0.25} strokeWidth={10} fill="none" strokeLinecap="round" />}
      {degraded && <path d={d} stroke="#ffb547" strokeOpacity={0.25} strokeWidth={7} fill="none" />}
      {link.cable !== 'wireless' && <path d={d} stroke="#05080b" strokeWidth={link.cable === 'serial' ? 4.6 : 4} fill="none" strokeLinecap="round" opacity={0.75} />}
      <path
        d={d}
        stroke={color}
        strokeWidth={link.cable === 'wireless' ? 1.6 : link.cable.startsWith('fiber') ? 2 : 2.6}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={link.cable === 'wireless' ? (up ? '5 5' : '2 6') : pulled ? '6 6' : !up ? '3 4' : undefined}
        className={link.cable === 'wireless' && up ? 'wifi-flow' : undefined}
        opacity={pulled ? 0.6 : 1}
      />
      {link.cable !== 'wireless' && [c.p0, c.p3].map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={2.4} fill={color} stroke="#05080b" strokeWidth={0.8} />)}
      {!up && (
        <g transform={`translate(${mid.x},${mid.y})`}>
          <circle r={7} fill="#0b0f15" stroke={pulled ? '#6b7785' : '#ff5d73'} strokeWidth={1.4} />
          <path d="M-3,-3 L3,3 M3,-3 L-3,3" stroke={pulled ? '#6b7785' : '#ff5d73'} strokeWidth={1.6} />
        </g>
      )}
      {selected && (
        <text x={mid.x} y={mid.y - 10} textAnchor="middle" className="link-label">
          {cable.tr}{link.cable !== 'wireless' ? ` · ${link.lengthM} m` : st?.rssi !== undefined ? ` · ${st.rssi} dBm` : ''}{up ? ` · ${st!.speedMbps >= 1000 ? st!.speedMbps / 1000 + ' Gb/s' : st!.speedMbps + ' Mb/s'}` : ''}
        </text>
      )}
    </g>
  );
}

function PacketLayer({ topo, onPick }: { topo: Topology; onPick: (cap: number) => void }) {
  useFrame();
  const selectedCap = useStore((s) => s.selectedCap);
  const k = useStore((s) => s.view.k);
  const nodes = useMemo(() => new Map(topo.devices.map((d) => [d.id, d])), [topo]);
  const now = net.time;
  const items: JSX.Element[] = [];
  for (const tx of net.inflight) {
    const link = net.links.get(tx.linkId);
    if (!link) continue;
    const a = nodes.get(link.a.device), b = nodes.get(link.b.device);
    if (!a || !b) continue;
    const c = cablePath(a, b, link);
    let t = Math.max(0, Math.min(1, (now - tx.start) / (tx.end - tx.start)));
    const failed = tx.status !== 'ok';
    if (failed && tx.lossAt !== undefined && t > tx.lossAt) {
      const fade = Math.min(1, (t - tx.lossAt) / 0.25);
      t = tx.lossAt;
      const fwd = tx.from.device === link.a.device && tx.from.port === link.a.port;
      const p = bezierAt(c, fwd ? t : 1 - t);
      if (fade >= 1) continue;
      items.push(
        <g key={tx.id} transform={`translate(${p.x},${p.y})`} opacity={1 - fade}>
          {tx.status === 'collision' ? (
            <path d="M0,-11 L3,-3 L11,-4 L5,2 L8,10 L0,5 L-8,10 L-5,2 L-11,-4 L-3,-3 Z" fill="#ff9b47" stroke="#fff3" />
          ) : (
            <g><circle r={8} fill="#ff5d73" opacity={0.25} /><path d="M-4,-4 L4,4 M4,-4 L-4,4" stroke="#ff5d73" strokeWidth={2.2} strokeLinecap="round" /></g>
          )}
        </g>,
      );
      continue;
    }
    const fwd = tx.from.device === link.a.device && tx.from.port === link.a.port;
    const p = bezierAt(c, fwd ? t : 1 - t);
    const color = protoColor(tx.frame);
    const proto = topProtocol(tx.frame);
    const isSel = selectedCap === tx.captureNo;
    const enc = proto === 'ESP' || proto === 'TLS';
    items.push(
      <g key={tx.id} className="packet" transform={`translate(${p.x},${p.y})`} onMouseDown={(e) => { e.stopPropagation(); onPick(tx.captureNo); }}>
        <title>{`${proto} — ${frameInfo(tx.frame)}`}</title>
        {isSel && <circle r={15} fill="none" stroke="#fff" strokeWidth={1.5} className="pulse" />}
        <circle r={11} fill={color} opacity={0.18} />
        <rect x={-8} y={-5.5} width={16} height={11} rx={2} fill={color} stroke="#0b0f15" strokeWidth={1} />
        <path d="M-8,-5 L0,1 L8,-5" stroke="#0b0f15" strokeWidth={1} fill="none" opacity={0.55} />
        {enc && <g transform="translate(6,-9)"><rect x={-3} y={0} width={6} height={5} rx={1} fill="#ff5d73" stroke="#0b0f15" strokeWidth={0.6} /><path d="M-1.8,0 v-1.6 a1.8,1.8 0 0 1 3.6,0 v1.6" stroke="#ff5d73" strokeWidth={1} fill="none" /></g>}
        {k > 0.75 && <text y={-10} textAnchor="middle" className="pkt-label">{proto}</text>}
      </g>,
    );
  }
  // Port etkinlik ışıkları
  const flashes: JSX.Element[] = [];
  for (const [key, time] of net.portActivity) {
    if (now - time > 160) continue;
    const [dev, port] = key.split('|');
    const n = nodes.get(dev);
    const pd = n && getPort(n.type, port);
    if (!n || !pd) continue;
    const lp = ledPos(pd);
    if (!lp) continue;
    const w = localWorld(n, lp.x, lp.y);
    flashes.push(<circle key={key} cx={w.x} cy={w.y} r={2.6} fill="#c8ffe9" filter="url(#fGlow)" />);
  }
  return <g>{flashes}{items}</g>;
}

function Coverage({ topo, selected }: { topo: Topology; selected: Set<string> }) {
  const show = useStore((s) => s.showCoverage);
  return (
    <g pointerEvents="none">
      {topo.devices.map((n) => {
        const w = n.config.wireless;
        if (!w) return null;
        const hasAp = DEVICES[n.type].ports.some((p) => p.radio === 'ap' || p.radio === 'mesh');
        if (!hasAp) return null;
        if (!show && !selected.has(n.id)) return null;
        const r = w.rangeM * PX_PER_M;
        const mesh = n.type === 'mesh-node';
        return (
          <g key={n.id}>
            <circle cx={n.x} cy={n.y} r={r} fill={mesh ? 'url(#gCoverageMesh)' : 'url(#gCoverage)'} />
            <circle cx={n.x} cy={n.y} r={r} fill="none" stroke={mesh ? '#35d0a4' : '#b48cff'} strokeOpacity={selected.has(n.id) ? 0.55 : 0.22} strokeDasharray="4 8" />
            {selected.has(n.id) && <text x={n.x} y={n.y - r + 14} textAnchor="middle" className="cov-label">{w.ssid} · {w.band} GHz · kanal {w.channel} · ~{w.rangeM} m</text>}
          </g>
        );
      })}
    </g>
  );
}

function Tunnels({ topo }: { topo: Topology }) {
  const vpns = topo.devices.filter((d) => d.config.vpn?.enabled);
  const out: JSX.Element[] = [];
  const seen = new Set<string>();
  for (const a of vpns) {
    const peer = net.findDeviceByIp(a.config.vpn!.peerIp);
    if (!peer) continue;
    const key = [a.id, peer.node.id].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const both = peer.node.config.vpn?.enabled && (net.devices.get(a.id) as L3Device).ownsIp(peer.node.config.vpn.peerIp);
    const b = peer.node;
    const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - 120;
    const d = `M${a.x},${a.y - 30} Q${mx},${my} ${b.x},${b.y - 30}`;
    out.push(
      <g key={key} pointerEvents="none">
        <path d={d} stroke={both ? '#ff5d73' : '#6b7785'} strokeOpacity={0.18} strokeWidth={14} fill="none" strokeLinecap="round" />
        <path d={d} stroke={both ? '#ff5d73' : '#6b7785'} strokeWidth={2} fill="none" strokeDasharray="10 6" className={both ? 'tunnel-flow' : undefined} />
        <text x={mx} y={my + 52} textAnchor="middle" className="tunnel-label">{both ? '🔒 IPsec tüneli (ESP, şifreli)' : 'VPN: karşı uç yapılandırılmamış'}</text>
      </g>,
    );
  }
  return <g>{out}</g>;
}

function Groups({ topo, onGroupDown }: { topo: Topology; onGroupDown: (e: React.MouseEvent, id: string) => void }) {
  return (
    <g>
      {topo.groups.map((g) => {
        const members = topo.devices.filter((d) => g.members.includes(d.id));
        if (!members.length) return null;
        const b = contentBounds(members);
        const pad = 26;
        return (
          <g key={g.id}>
            <rect x={b.x - pad} y={b.y - pad - 10} width={b.w + pad * 2} height={b.h + pad * 2 + 6} rx={16} fill={g.color} fillOpacity={0.045} stroke={g.color} strokeOpacity={0.4} strokeDasharray="8 6" />
            <g className="group-handle" onMouseDown={(e) => onGroupDown(e, g.id)}>
              <rect x={b.x - pad} y={b.y - pad - 30} width={Math.max(90, g.name.length * 6.8 + 22)} height={20} rx={6} fill={g.color} fillOpacity={0.18} stroke={g.color} strokeOpacity={0.6} />
              <text x={b.x - pad + 10} y={b.y - pad - 16} className="group-label" fill={g.color}>{g.name}</text>
            </g>
          </g>
        );
      })}
    </g>
  );
}

export function Canvas() {
  const topo = useStore((s) => s.topo);
  const sel = useStore((s) => s.sel);
  const tool = useStore((s) => s.tool);
  const pending = useStore((s) => s.pending);
  const view = useStore((s) => s.view);
  const showIps = useStore((s) => s.showIps);
  const pduSrc = useStore((s) => s.pduSrc);
  const fitRequest = useStore((s) => s.fitRequest);
  const selectedCap = useStore((s) => s.selectedCap);
  const portPicker = useStore((s) => s.portPicker);
  const st = useStore.getState;
  useNetVersion(5);

  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const gesture = useRef<Gesture>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [mouseW, setMouseW] = useState<{ x: number; y: number } | null>(null);
  const [hoverDev, setHoverDev] = useState<string | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; device?: string; link?: string } | null>(null);
  const spaceDown = useRef(false);

  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) spaceDown.current = true; };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') spaceDown.current = false; };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => { ro.disconnect(); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, []);

  const fit = useCallback(() => {
    const b = contentBounds(st().topo.devices);
    const pad = 90;
    const k = Math.max(0.25, Math.min(1.4, Math.min(size.w / (b.w + pad * 2), size.h / (b.h + pad * 2))));
    st().set({ view: { k, x: size.w / 2 - (b.x + b.w / 2) * k, y: size.h / 2 - (b.y + b.h / 2) * k } });
  }, [size, st]);

  useEffect(() => { if (size.w > 100) fit(); }, [fitRequest, size.w > 100]); // eslint-disable-line react-hooks/exhaustive-deps

  const toWorld = (cx: number, cy: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };

  const issues = useMemo(() => {
    const m = new Map<string, 'error' | 'warn'>();
    for (const i of validate(net)) {
      if (i.level === 'info') continue;
      for (const id of i.deviceIds) if (m.get(id) !== 'error') m.set(id, i.level as 'error' | 'warn');
    }
    return m;
  }, [topo, net.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const nodesById = useMemo(() => new Map(topo.devices.map((d) => [d.id, d])), [topo]);
  const selSet = useMemo(() => new Set(sel.devices), [sel.devices]);

  const highlightFor = (n: DeviceNode): Record<string, 'ok' | 'bad' | 'pending'> | undefined => {
    if (tool.kind !== 'cable') return undefined;
    const out: Record<string, 'ok' | 'bad' | 'pending'> = {};
    if (pending?.device === n.id) { out[pending.port] = 'pending'; return out; }
    if (hoverDev !== n.id) return undefined;
    const pendNode = pending ? nodesById.get(pending.device) : null;
    const pendPort = pendNode ? getPort(pendNode.type, pending!.port) : null;
    for (const p of DEVICES[n.type].ports) {
      const used = !p.multi && topo.links.some((l) => (l.a.device === n.id && l.a.port === p.id) || (l.b.device === n.id && l.b.port === p.id));
      let ok = !used;
      if (ok && tool.cable !== 'auto') ok = !cableFitsPort(tool.cable, p);
      if (ok && pendNode && pendPort) {
        const cable = tool.cable === 'auto' ? null : tool.cable;
        if (cable) ok = !checkLinkCompat(cable, { def: pendPort, type: pendNode.type }, { def: p, type: n.type });
        else ok = pendPort.media === p.media || (pendPort.media === 'fiber' && p.media === 'pon') || (pendPort.media === 'pon' && p.media === 'fiber');
      }
      out[p.id] = ok ? 'ok' : 'bad';
    }
    return out;
  };

  const handlePortClick = (deviceId: string, portId: string) => {
    const s = st();
    if (s.tool.kind !== 'cable') return;
    if (!s.pending) { s.set({ pending: { device: deviceId, port: portId }, portPicker: null }); return; }
    if (s.pending.device === deviceId && s.pending.port === portId) { s.set({ pending: null }); return; }
    const err = s.connect(s.pending, { device: deviceId, port: portId }, s.tool.cable);
    if (err) s.notify(err, 'error');
    else s.notify('Bağlantı kuruldu');
    s.set({ pending: null, portPicker: null });
  };

  const onMouseDown = (e: React.MouseEvent) => {
    setCtx(null);
    const s = st();
    const target = e.target as Element;
    const devEl = target.closest('[data-device]');
    const portEl = target.closest('[data-port]');
    const linkEl = target.closest('[data-link]');
    const devId = devEl?.getAttribute('data-device') ?? null;
    if (e.button === 1 || e.button === 2 || (e.button === 0 && (spaceDown.current || (!devId && !linkEl && !e.shiftKey && s.tool.kind === 'select')) )) {
      if (e.button === 2 && (devId || linkEl)) return; // bağlam menüsü
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
      return;
    }
    if (e.button !== 0) return;
    if (s.portPicker) s.set({ portPicker: null });

    if (s.tool.kind === 'cable') {
      if (devId && portEl) { handlePortClick(devId, portEl.getAttribute('data-port')!); return; }
      if (devId) {
        const r = wrapRef.current!.getBoundingClientRect();
        s.set({ portPicker: { device: devId, x: e.clientX - r.left, y: e.clientY - r.top } });
        return;
      }
      if (!devId) { gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false }; }
      return;
    }
    if (s.tool.kind === 'pdu') {
      if (!devId) return;
      if (!s.pduSrc) {
        if (!(net.devices.get(devId) instanceof L3Device)) { s.notify('Kaynak bir IP cihazı olmalı (bilgisayar, sunucu, yönlendirici…)', 'warn'); return; }
        s.set({ pduSrc: devId });
        return;
      }
      const ip = deviceIp(devId);
      if (!ip) { s.notify('Hedef cihazın IP adresi yok', 'warn'); return; }
      const src = net.devices.get(s.pduSrc) as L3Device;
      src.ping(ip, 1, (ev) => {
        if (ev.type === 'done') useStore.getState().notify(ev.received ? `Hızlı PDU: ${src.name} → ${ip} başarılı ✓` : `Hızlı PDU: ${src.name} → ${ip} başarısız ✗`, ev.received ? 'info' : 'warn');
      });
      s.set({ pduSrc: null, dockOpen: true, dockTab: 'journey' });
      return;
    }

    if (linkEl && !devId) {
      const lid = linkEl.getAttribute('data-link')!;
      s.select([], [lid], e.shiftKey);
      return;
    }
    if (devId) {
      if (e.shiftKey) { s.select([devId], [], true); return; }
      if (!s.sel.devices.includes(devId)) s.select([devId]);
      const ids = useStore.getState().sel.devices;
      const starts = new Map<string, { x: number; y: number }>();
      for (const id of ids) { const n = nodesById.get(id); if (n) starts.set(id, { x: n.x, y: n.y }); }
      gesture.current = { kind: 'move', sx: e.clientX, sy: e.clientY, starts, moved: false, mesh: ids.some((id) => nodesById.get(id)?.type === 'mesh-node') };
      return;
    }
    // Shift + boş alan: seçim dikdörtgeni
    const r = wrapRef.current!.getBoundingClientRect();
    gesture.current = { kind: 'marquee', sx: e.clientX - r.left, sy: e.clientY - r.top, x: e.clientX - r.left, y: e.clientY - r.top, additive: true };
  };

  const onGroupDown = (e: React.MouseEvent, gid: string) => {
    if (e.button !== 0 || st().tool.kind !== 'select') return;
    e.stopPropagation();
    const g = st().topo.groups.find((x) => x.id === gid);
    if (!g) return;
    st().select(g.members);
    const starts = new Map<string, { x: number; y: number }>();
    for (const id of g.members) { const n = nodesById.get(id); if (n) starts.set(id, { x: n.x, y: n.y }); }
    gesture.current = { kind: 'move', sx: e.clientX, sy: e.clientY, starts, moved: false, mesh: false };
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const g = gesture.current;
    const w = toWorld(e.clientX, e.clientY);
    if (st().tool.kind === 'cable') setMouseW(w);
    const devEl = (e.target as Element).closest('[data-device]');
    const hd = devEl?.getAttribute('data-device') ?? null;
    if (hd !== hoverDev) setHoverDev(hd);
    if (!g) return;
    if (g.kind === 'pan') {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 2) g.moved = true;
      st().set({ view: { ...view, x: g.vx + dx, y: g.vy + dy } });
    } else if (g.kind === 'move') {
      const dx = (e.clientX - g.sx) / view.k, dy = (e.clientY - g.sy) / view.k;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      if (!g.moved) { g.moved = true; st().beginGesture(); }
      const snap = (v: number) => (e.altKey ? Math.round(v) : Math.round(v / 10) * 10);
      st().commit((d) => {
        for (const n of d.devices) {
          const s0 = g.starts.get(n.id);
          if (s0) { n.x = snap(s0.x + dx); n.y = snap(s0.y + dy); }
        }
      }, false);
    } else if (g.kind === 'marquee') {
      const r = wrapRef.current!.getBoundingClientRect();
      g.x = e.clientX - r.left; g.y = e.clientY - r.top;
      setMarquee({ x: Math.min(g.sx, g.x), y: Math.min(g.sy, g.y), w: Math.abs(g.x - g.sx), h: Math.abs(g.y - g.sy) });
    }
  };

  const onMouseUp = (e: React.MouseEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'pan' && !g.moved && e.button === 0 && st().tool.kind === 'select') {
      st().select([]);
      st().set({ selectedCap: null });
    }
    if (g.kind === 'move' && g.moved && g.mesh) {
      st().commit((d) => { autoMesh(d); }, false);
    }
    if (g.kind === 'marquee') {
      const x0 = (Math.min(g.sx, g.x) - view.x) / view.k, x1 = (Math.max(g.sx, g.x) - view.x) / view.k;
      const y0 = (Math.min(g.sy, g.y) - view.y) / view.k, y1 = (Math.max(g.sy, g.y) - view.y) / view.k;
      const ids = topo.devices.filter((d) => d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1).map((d) => d.id);
      st().select([...new Set([...st().sel.devices, ...ids])]);
      setMarquee(null);
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.max(0.2, Math.min(3, view.k * Math.exp(-e.deltaY * 0.0015)));
    const wx = (mx - view.x) / view.k, wy = (my - view.y) / view.k;
    st().set({ view: { k, x: mx - wx * k, y: my - wy * k } });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const devId = (e.target as Element).closest('[data-device]')?.getAttribute('data-device');
    if (devId && st().tool.kind === 'select') st().openWindow('config', devId);
    const linkId = (e.target as Element).closest('[data-link]')?.getAttribute('data-link');
    if (linkId && !devId) st().select([], [linkId]);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const target = e.target as Element;
    const devId = target.closest('[data-device]')?.getAttribute('data-device') ?? undefined;
    const linkId = target.closest('[data-link]')?.getAttribute('data-link') ?? undefined;
    if (!devId && !linkId) { if (st().tool.kind !== 'select') st().setTool({ kind: 'select' }); return; }
    const r = wrapRef.current!.getBoundingClientRect();
    if (devId && !st().sel.devices.includes(devId)) st().select([devId]);
    if (linkId && !devId) st().select([], [linkId]);
    setCtx({ x: e.clientX - r.left, y: e.clientY - r.top, device: devId, link: devId ? undefined : linkId });
  };

  const onDrop = (e: React.DragEvent) => {
    const type = e.dataTransfer.getData('application/x-netlab-device');
    if (!type) return;
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    const id = st().addDevice(type as DeviceNode['type'], Math.round(w.x / 10) * 10, Math.round(w.y / 10) * 10);
    void id;
  };

  // Görünür ızgara alanı (dünya koordinatı)
  const gx = -view.x / view.k, gy = -view.y / view.k, gw = size.w / view.k, gh = size.h / view.k;

  // Bekleyen kablo lastiği
  let rubber: JSX.Element | null = null;
  if (tool.kind === 'cable' && pending && mouseW) {
    const n = nodesById.get(pending.device);
    if (n) {
      const p = portWorldById(n, pending.port);
      const color = tool.cable === 'auto' ? '#cfd8e3' : CABLES[tool.cable as CableType].color;
      rubber = <path d={`M${p.x},${p.y} Q${p.x + p.n.x * 60},${p.y + p.n.y * 60} ${mouseW.x},${mouseW.y}`} stroke={color} strokeWidth={2.2} strokeDasharray="6 5" fill="none" pointerEvents="none" />;
    }
  }

  const highlightedLinks = useMemo(() => {
    if (selectedCap === null) return new Set<string>();
    const rec = net.capture.find((c) => c.no === selectedCap);
    if (!rec) return new Set<string>();
    return new Set(net.capture.filter((c) => c.frame.flow === rec.frame.flow && rec.frame.flow > 0).map((c) => c.linkId));
  }, [selectedCap, net.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const cursor = tool.kind === 'cable' ? 'crosshair' : tool.kind === 'pdu' ? 'cell' : gesture.current?.kind === 'pan' ? 'grabbing' : 'default';

  return (
    <div
      ref={wrapRef}
      className="canvas-wrap"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-netlab-device')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={onDrop}
    >
      <svg
        id="netlab-canvas"
        width={size.w}
        height={size.h}
        style={{ cursor }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => { gesture.current = null; setMarquee(null); setHoverDev(null); }}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <defs>
          <pattern id="gridSmall" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M20,0 L0,0 0,20" fill="none" stroke="#18212c" strokeWidth="0.8" />
          </pattern>
          <pattern id="gridBig" width="100" height="100" patternUnits="userSpaceOnUse">
            <rect width="100" height="100" fill="url(#gridSmall)" />
            <path d="M100,0 L0,0 0,100" fill="none" stroke="#1f2b38" strokeWidth="1.2" />
          </pattern>
        </defs>
        <rect width={size.w} height={size.h} fill="#0b1017" />
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          <rect x={gx} y={gy} width={gw} height={gh} fill="url(#gridBig)" />
          <Coverage topo={topo} selected={selSet} />
          <Groups topo={topo} onGroupDown={onGroupDown} />
          <Tunnels topo={topo} />
          {topo.devices.map((n) => (
            <Device
              key={n.id}
              node={n}
              selected={selSet.has(n.id)}
              leds={JSON.stringify(portLeds(n))}
              issue={issues.get(n.id) ?? null}
              ip={deviceIp(n.id)}
              showIp={showIps}
              highlight={highlightFor(n)}
              pduSrc={pduSrc === n.id}
            />
          ))}
          {topo.links.map((l) => {
            const a = nodesById.get(l.a.device), b = nodesById.get(l.b.device);
            if (!a || !b) return null;
            return <LinkView key={l.id} link={l} a={a} b={b} selected={sel.links.includes(l.id)} highlighted={highlightedLinks.has(l.id)} />;
          })}
          <PacketLayer topo={topo} onPick={(cap) => st().set({ selectedCap: cap, dockOpen: true, dockTab: st().dockTab === 'analyzer' || st().dockTab === 'journey' || st().dockTab === 'osi' ? st().dockTab : 'analyzer', running: false })} />
          {rubber}
        </g>
        {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(78,164,255,0.08)" stroke="#4ea4ff" strokeDasharray="4 3" />}
      </svg>

      {topo.devices.length === 0 && <EmptyState />}
      <ScenarioPanel />
      <ToolHint />
      <ZoomControls fit={fit} />
      {portPicker && <PortPicker />}
      {ctx && <ContextMenu ctx={ctx} close={() => setCtx(null)} />}
    </div>
  );
}

function ToolHint() {
  const tool = useStore((s) => s.tool);
  const pending = useStore((s) => s.pending);
  const pduSrc = useStore((s) => s.pduSrc);
  let text: string;
  if (tool.kind === 'cable') {
    const name = tool.cable === 'auto' ? 'Otomatik kablo' : CABLES[tool.cable].tr;
    text = pending ? `${name}: hedef cihazın portuna tıklayın (uyumlu portlar yeşil). Esc: iptal` : `${name}: bir porta ya da cihaza tıklayın. Sağ tık / Esc: seçim aracına dön`;
  } else if (tool.kind === 'pdu') {
    text = pduSrc ? 'Hızlı PDU: hedef cihaza tıklayın (tek ICMP Echo gönderilir)' : 'Hızlı PDU: kaynak cihaza tıklayın';
  } else text = 'Sürükle: kaydır · Tekerlek: yakınlaştır · Shift+sürükle: çoklu seçim · Çift tık: yapılandır · Sağ tık: menü';
  return <div className={`tool-hint ${tool.kind !== 'select' ? 'active' : ''}`}>{text}</div>;
}

function ZoomControls({ fit }: { fit: () => void }) {
  const view = useStore((s) => s.view);
  const set = useStore((s) => s.set);
  const zoom = (f: number) => {
    const el = document.querySelector('.canvas-wrap') as HTMLElement;
    const cx = el.clientWidth / 2, cy = el.clientHeight / 2;
    const k = Math.max(0.2, Math.min(3, view.k * f));
    set({ view: { k, x: cx - ((cx - view.x) / view.k) * k, y: cy - ((cy - view.y) / view.k) * k } });
  };
  return (
    <div className="zoom-ctl">
      <button onClick={() => zoom(1.2)} title="Yakınlaştır (Zoom in)">＋</button>
      <div className="zoom-val">{Math.round(view.k * 100)}%</div>
      <button onClick={() => zoom(1 / 1.2)} title="Uzaklaştır (Zoom out)">－</button>
      <button onClick={fit} title="Tümünü sığdır (Fit)">⤢</button>
    </div>
  );
}

function PortPicker() {
  const pp = useStore((s) => s.portPicker)!;
  const topo = useStore((s) => s.topo);
  const tool = useStore((s) => s.tool);
  const pending = useStore((s) => s.pending);
  const node = topo.devices.find((d) => d.id === pp.device);
  if (!node || tool.kind !== 'cable') return null;
  const def = DEVICES[node.type];
  const pendNode = pending ? topo.devices.find((d) => d.id === pending.device) : null;
  const pendPort = pendNode ? getPort(pendNode.type, pending!.port) : null;
  const pick = (portId: string) => {
    const s = useStore.getState();
    if (!s.pending) { s.set({ pending: { device: node.id, port: portId }, portPicker: null }); return; }
    const err = s.connect(s.pending, { device: node.id, port: portId }, tool.cable);
    if (err) s.notify(err, 'error'); else s.notify('Bağlantı kuruldu');
    s.set({ pending: null, portPicker: null });
  };
  return (
    <div className="port-picker" style={{ left: Math.min(pp.x + 8, window.innerWidth - 560), top: pp.y + 8 }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="pp-head">{node.name} — port seçin <span>{pending ? '(2. uç)' : '(1. uç)'}</span></div>
      <div className="pp-list">
        {def.ports.map((p) => {
          const used = !p.multi && topo.links.some((l) => (l.a.device === node.id && l.a.port === p.id) || (l.b.device === node.id && l.b.port === p.id));
          let reason: string | null = used ? 'Kullanımda' : null;
          if (!reason && tool.cable !== 'auto') reason = cableFitsPort(tool.cable, p);
          if (!reason && pendNode && pendPort && tool.cable !== 'auto') reason = checkLinkCompat(tool.cable, { def: pendPort, type: pendNode.type }, { def: p, type: node.type });
          if (!reason && pendPort && tool.cable === 'auto' && pendPort.media !== p.media && !(['fiber', 'pon'].includes(pendPort.media) && ['fiber', 'pon'].includes(p.media))) reason = `Ortam farklı (${mediaName(pendPort.media)})`;
          return (
            <button key={p.id} disabled={!!reason} onClick={() => pick(p.id)} title={reason ?? ''}>
              <span className={`pp-dot m-${p.media}`} />
              <b>{p.name}</b>
              <small>{mediaName(p.media)}{p.poe === 'pse' ? ' · PoE' : ''}{p.multi ? ' · çoklu' : ''}</small>
              {reason && <em>{reason}</em>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ContextMenu({ ctx, close }: { ctx: { x: number; y: number; device?: string; link?: string }; close: () => void }) {
  const s = useStore.getState();
  const topo = useStore((x) => x.topo);
  const link = ctx.link ? topo.links.find((l) => l.id === ctx.link) : undefined;
  const node = ctx.device ? topo.devices.find((d) => d.id === ctx.device) : undefined;
  const group = node ? topo.groups.find((g) => g.members.includes(node.id)) : undefined;
  const item = (label: string, fn: () => void, danger = false, kbd?: string) => (
    <button className={danger ? 'danger' : ''} onClick={() => { fn(); close(); }}>{label}{kbd && <kbd>{kbd}</kbd>}</button>
  );
  return (
    <div className="ctx-menu" style={{ left: ctx.x, top: ctx.y }} onMouseDown={(e) => e.stopPropagation()}>
      {node && (
        <>
          <div className="ctx-title">{node.name} <span>{DEVICES[node.type].tr}</span></div>
          {item('Yapılandır…', () => s.openWindow('config', node.id), false, 'Çift tık')}
          {(net.devices.get(node.id) instanceof L3Device || DEVICES[node.type].kind !== 'host') && item('Terminal', () => s.openWindow('terminal', node.id), false, 'T')}
          {item('Eğitim modu', () => s.set({ edu: node.type }), false, 'E')}
          <hr />
          {item('Döndür 90°', () => s.rotateSelection(), false, 'R')}
          {item('Çoğalt', () => s.duplicateSelection(), false, 'Ctrl+D')}
          {s.sel.devices.length > 1 && item('Grupla', () => s.groupSelection(), false, 'Ctrl+G')}
          {group && item(`"${group.name}" grubunu çöz`, () => s.ungroup(group.id))}
          <hr />
          {item('Sil', () => s.deleteSelection(), true, 'Del')}
        </>
      )}
      {link && (
        <>
          <div className="ctx-title">{CABLES[link.cable].tr}</div>
          {item(link.up ? 'Kabloyu çek (bağlantıyı kopar)' : 'Kabloyu tak', () => s.commit((d) => { const l = d.links.find((x) => x.id === link.id); if (l) l.up = !l.up; }))}
          {item('Sil', () => s.deleteSelection(), true, 'Del')}
        </>
      )}
    </div>
  );
}

function EmptyState() {
  const set = useStore((s) => s.set);
  const loadScenario = useStore((s) => s.loadScenario);
  return (
    <div className="empty-state">
      <div className="es-card">
        <div className="es-kicker">Laboratuvar boş</div>
        <h2>Ağınızı kurmaya başlayın</h2>
        <ol>
          <li>Soldaki listeden bir cihazı <b>sürükleyip</b> bu alana bırakın.</li>
          <li>Bir <b>kablo</b> türü seçip iki cihazın portlarına tıklayın.</li>
          <li>Cihaza <b>çift tıklayıp</b> IP verin, <b>Terminal</b>’den <code>ping</code> atın.</li>
        </ol>
        <div className="es-actions">
          <button className="btn primary" onClick={() => loadScenario('iki-pc')}>İlk laboratuvarı aç</button>
          <button className="btn" onClick={() => set({ modal: 'scenarios' })}>Hazır senaryolar</button>
        </div>
      </div>
    </div>
  );
}
