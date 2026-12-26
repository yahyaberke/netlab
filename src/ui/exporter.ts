import { isTopology } from '../persist';
import { contentBounds } from './geometry';
import { useStore } from '../store';
import { CABLES, DEVICES, getPort, newMacBase } from '../sim/catalog';
import type { Topology } from '../sim/types';

const SVG_STYLE = `
text{font-family:Inter,"Segoe UI",system-ui,sans-serif}
.dev-name{font-size:12px;font-weight:600;fill:#e6edf5}
.dev-ip{font-size:10.5px;fill:#7fb6ff;font-family:"JetBrains Mono",Consolas,monospace}
.link-label{font-size:9.5px;fill:#9fb0c3}
.pkt-label{font-size:9px;font-weight:700;fill:#0b1017}
.cov-label,.tunnel-label,.group-label{font-size:10px;fill:#9fb0c3}
.pulse,.wifi-flow,.tunnel-flow,.led-blink{animation:none}
`;

/** Dış kaynaklı topolojiyi doğrular: bilinmeyen cihaz türlerini, geçersiz port/bağlantıları ayıklar */
export function sanitizeTopology(x: unknown): Topology | null {
  if (!isTopology(x)) return null;
  const t = structuredClone(x);
  t.devices = t.devices.filter((d) => d && typeof d.id === 'string' && DEVICES[d.type] && Number.isFinite(d.x) && Number.isFinite(d.y));
  for (const d of t.devices) {
    d.rotation = d.rotation ?? 0;
    d.ifaces = d.ifaces ?? {};
    d.config = { ...DEVICES[d.type].defaults(), ...(d.config ?? {}) };
    if (typeof d.macBase !== 'string') d.macBase = newMacBase();
  }
  const ids = new Map(t.devices.map((d) => [d.id, d]));
  const okEnd = (e: { device: string; port: string }) => { const n = e && ids.get(e.device); return !!n && !!getPort(n.type, e.port); };
  t.links = t.links.filter((l) => l && okEnd(l.a) && okEnd(l.b) && CABLES[l.cable]);
  for (const l of t.links) { l.lengthM = Number(l.lengthM) || CABLES[l.cable].defaultLength; l.lossPct = Number(l.lossPct) || 0; l.delayMs = Number(l.delayMs) || 0; l.up = l.up !== false; }
  t.groups = (t.groups ?? []).map((g) => ({ ...g, members: (g.members ?? []).filter((m) => ids.has(m)) })).filter((g) => g.members.length);
  t.name = typeof t.name === 'string' ? t.name : 'İçe aktarılan laboratuvar';
  return t;
}

function slug(s: string) {
  return (s || 'netlab').toLocaleLowerCase('tr').replace(/[^a-z0-9ğüşıöç]+/gi, '-').replace(/^-|-$/g, '') || 'netlab';
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Tuvali, tüm cihazları kapsayacak şekilde bağımsız bir SVG belgesine çevirir */
export function buildSvg(): { svg: string; w: number; h: number } | null {
  const src = document.getElementById('netlab-canvas') as SVGSVGElement | null;
  const defs = document.getElementById('netlab-defs');
  const topo = useStore.getState().topo;
  if (!src) return null;
  const b = contentBounds(topo.devices);
  const pad = 60;
  const w = Math.ceil(b.w + pad * 2), h = Math.ceil(b.h + pad * 2);
  const clone = src.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  clone.removeAttribute('style');
  const bg = clone.querySelector(':scope > rect');
  if (bg) { bg.setAttribute('width', String(w)); bg.setAttribute('height', String(h)); }
  const world = clone.querySelector(':scope > g');
  if (world) world.setAttribute('transform', `translate(${pad - b.x},${pad - b.y})`);
  // Seçim halkaları, ipuçları ve paketler dışa aktarılmaz
  clone.querySelectorAll('.packet,.sel-ring,.rubber,.pending-wire').forEach((n) => n.remove());
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = SVG_STYLE;
  clone.insertBefore(style, clone.firstChild);
  if (defs) {
    const d = defs.querySelector('defs');
    if (d) clone.insertBefore(d.cloneNode(true), clone.firstChild);
  }
  return { svg: new XMLSerializer().serializeToString(clone), w, h };
}

export function exportSvg() {
  const r = buildSvg();
  if (!r) return;
  download(`${slug(useStore.getState().topo.name)}.svg`, new Blob([r.svg], { type: 'image/svg+xml' }));
}

export function exportPng(scale = 2) {
  const r = buildSvg();
  if (!r) return;
  const img = new Image();
  const url = URL.createObjectURL(new Blob([r.svg], { type: 'image/svg+xml' }));
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = r.w * scale;
    c.height = r.h * scale;
    const g = c.getContext('2d')!;
    g.scale(scale, scale);
    g.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    c.toBlob((b) => b && download(`${slug(useStore.getState().topo.name)}.png`, b), 'image/png');
  };
  img.onerror = () => { URL.revokeObjectURL(url); useStore.getState().notify('PNG oluşturulamadı', 'error'); };
  img.src = url;
}

export function exportJson() {
  const t = useStore.getState().topo;
  download(`${slug(t.name)}.netlab.json`, new Blob([JSON.stringify({ app: 'NetLab', exported: new Date().toISOString(), topology: t }, null, 2)], { type: 'application/json' }));
}

export function importJson() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const t = sanitizeTopology(isTopology(data) ? data : data?.topology);
      if (!t) throw new Error('Dosya bir NetLab topolojisi değil');
      useStore.getState().loadTopology(t, { keepHistory: true, projectId: null });
      useStore.getState().set({ scenarioId: null });
      useStore.getState().notify(`“${t.name}” içe aktarıldı (${t.devices.length} cihaz)`);
    } catch (e) {
      useStore.getState().notify(`İçe aktarma başarısız: ${(e as Error).message}`, 'error');
    }
  };
  inp.click();
}
