import { DEVICES, type PortDef, type Side } from '../sim/catalog';
import type { DeviceNode, LinkNode } from '../sim/types';

export interface Pt { x: number; y: number }

const SIDE_VEC: Record<Side, Pt> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

function rot(p: Pt, deg: number): Pt {
  const r = (deg * Math.PI) / 180;
  const c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** Döndürme sonrası cihazın dış boyutları */
export function deviceBox(node: DeviceNode) {
  const d = DEVICES[node.type];
  const swap = node.rotation === 90 || node.rotation === 270;
  const w = swap ? d.h : d.w, h = swap ? d.w : d.h;
  return { x: node.x - w / 2, y: node.y - h / 2, w, h };
}

/** Portun dünya koordinatı ve dışa bakan normali */
export function portWorld(node: DeviceNode, port: PortDef): Pt & { n: Pt } {
  const d = DEVICES[node.type];
  const local = { x: port.x - d.w / 2, y: port.y - d.h / 2 };
  const p = rot(local, node.rotation);
  return { x: node.x + p.x, y: node.y + p.y, n: rot(SIDE_VEC[port.side], node.rotation) };
}

export function portWorldById(node: DeviceNode, portId: string) {
  const p = DEVICES[node.type].ports.find((x) => x.id === portId);
  return p ? portWorld(node, p) : { x: node.x, y: node.y, n: { x: 0, y: 1 } };
}

export interface CablePath { p0: Pt; c1: Pt; c2: Pt; p3: Pt; straight: boolean }

export function cablePath(a: DeviceNode, b: DeviceNode, link: LinkNode): CablePath {
  const pa = portWorldById(a, link.a.port);
  const pb = portWorldById(b, link.b.port);
  if (link.cable === 'wireless') return { p0: pa, c1: pa, c2: pb, p3: pb, straight: true };
  const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
  const k = Math.min(110, dist / 2.6) + 18;
  return {
    p0: pa,
    c1: { x: pa.x + pa.n.x * k, y: pa.y + pa.n.y * k },
    c2: { x: pb.x + pb.n.x * k, y: pb.y + pb.n.y * k },
    p3: pb,
    straight: false,
  };
}

export function pathD(c: CablePath): string {
  if (c.straight) return `M${c.p0.x},${c.p0.y} L${c.p3.x},${c.p3.y}`;
  return `M${c.p0.x},${c.p0.y} C${c.c1.x},${c.c1.y} ${c.c2.x},${c.c2.y} ${c.p3.x},${c.p3.y}`;
}

export function bezierAt(c: CablePath, t: number): Pt {
  if (c.straight) return { x: c.p0.x + (c.p3.x - c.p0.x) * t, y: c.p0.y + (c.p3.y - c.p0.y) * t };
  const u = 1 - t;
  return {
    x: u * u * u * c.p0.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.p3.x,
    y: u * u * u * c.p0.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.p3.y,
  };
}

export function contentBounds(nodes: DeviceNode[]) {
  if (!nodes.length) return { x: -400, y: -300, w: 800, h: 600 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const b = deviceBox(n);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h + 34);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Cihaz yerel koordinatını (gövde içi) dünya koordinatına çevirir */
export function localWorld(node: DeviceNode, lx: number, ly: number): Pt {
  const d = DEVICES[node.type];
  const p = rot({ x: lx - d.w / 2, y: ly - d.h / 2 }, node.rotation);
  return { x: node.x + p.x, y: node.y + p.y };
}
