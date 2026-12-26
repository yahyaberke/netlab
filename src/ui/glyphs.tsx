// Cihaz çizimleri (SVG, eğik izdüşümlü sözde-3B). Tüm renkler öznitelik olarak verilir
// ki SVG/PNG dışa aktarımı stil sayfası olmadan da doğru görünsün.
import type { ReactNode } from 'react';
import { DEVICES, type PortDef } from '../sim/catalog';
import type { DeviceType } from '../sim/types';

export function GlyphDefs() {
  return (
    <defs>
      <linearGradient id="gMetal" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3a4757" />
        <stop offset="0.55" stopColor="#252f3b" />
        <stop offset="1" stopColor="#1a222c" />
      </linearGradient>
      <linearGradient id="gMetalTop" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#5a6878" />
        <stop offset="1" stopColor="#3b4756" />
      </linearGradient>
      <linearGradient id="gMetalSide" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#1b232d" />
        <stop offset="1" stopColor="#111820" />
      </linearGradient>
      <linearGradient id="gPlastic" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f3f6f9" />
        <stop offset="1" stopColor="#c4cdd7" />
      </linearGradient>
      <linearGradient id="gPlasticTop" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="1" stopColor="#dde3ea" />
      </linearGradient>
      <linearGradient id="gPlasticSide" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#aab4bf" />
        <stop offset="1" stopColor="#8c97a3" />
      </linearGradient>
      <linearGradient id="gDark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2b2f36" />
        <stop offset="1" stopColor="#14171c" />
      </linearGradient>
      <linearGradient id="gScreen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#163a5c" />
        <stop offset="0.6" stopColor="#0d2238" />
        <stop offset="1" stopColor="#081521" />
      </linearGradient>
      <linearGradient id="gGlare" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
        <stop offset="0.45" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>
      <radialGradient id="gCoverage">
        <stop offset="0" stopColor="#b48cff" stopOpacity="0.16" />
        <stop offset="0.7" stopColor="#b48cff" stopOpacity="0.07" />
        <stop offset="1" stopColor="#b48cff" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="gCoverageMesh">
        <stop offset="0" stopColor="#35d0a4" stopOpacity="0.15" />
        <stop offset="0.7" stopColor="#35d0a4" stopOpacity="0.06" />
        <stop offset="1" stopColor="#35d0a4" stopOpacity="0" />
      </radialGradient>
      <filter id="fShadow" x="-20%" y="-20%" width="140%" height="160%">
        <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#000" floodOpacity="0.45" />
      </filter>
      <filter id="fGlow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="2.4" result="b" />
        <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
    </defs>
  );
}

/** Eğik izdüşümlü kutu: ön yüz, üst ve sağ yan */
function Box({ w, h, d = 9, kind = 'metal', rx = 2 }: { w: number; h: number; d?: number; kind?: 'metal' | 'plastic' | 'dark'; rx?: number }) {
  const face = kind === 'metal' ? 'url(#gMetal)' : kind === 'plastic' ? 'url(#gPlastic)' : 'url(#gDark)';
  const top = kind === 'metal' ? 'url(#gMetalTop)' : kind === 'plastic' ? 'url(#gPlasticTop)' : '#3a3f48';
  const side = kind === 'metal' ? 'url(#gMetalSide)' : kind === 'plastic' ? 'url(#gPlasticSide)' : '#0e1014';
  const stroke = kind === 'plastic' ? '#7d8894' : '#0a0e13';
  return (
    <g>
      <polygon points={`0,${d} ${d},0 ${w},0 ${w - d},${d}`} fill={top} stroke={stroke} strokeWidth="0.6" />
      <polygon points={`${w - d},${d} ${w},0 ${w},${h - d} ${w - d},${h}`} fill={side} stroke={stroke} strokeWidth="0.6" />
      <rect x="0" y={d} width={w - d} height={h - d} rx={rx} fill={face} stroke={stroke} strokeWidth="0.8" />
      <rect x="1" y={d + 1} width={w - d - 2} height="1.2" fill="#ffffff" opacity={kind === 'plastic' ? 0.6 : 0.12} />
    </g>
  );
}

function Label({ x, y, text, color = '#8fa0b3', size = 6.5, anchor = 'start' }: { x: number; y: number; text: string; color?: string; size?: number; anchor?: 'start' | 'middle' | 'end' }) {
  return <text x={x} y={y} fill={color} fontSize={size} fontFamily="Segoe UI, Inter, Arial, sans-serif" fontWeight="600" letterSpacing="0.4" textAnchor={anchor}>{text}</text>;
}

function Leds({ x, y, colors }: { x: number; y: number; colors: string[] }) {
  return <g>{colors.map((c, i) => <circle key={i} cx={x + i * 7} cy={y} r="1.7" fill={c} />)}</g>;
}

function Vents({ x, y, n, h = 10, gap = 3 }: { x: number; y: number; n: number; h?: number; gap?: number }) {
  return <g>{Array.from({ length: n }, (_, i) => <rect key={i} x={x + i * gap} y={y} width="1.2" height={h} rx="0.6" fill="#0b1016" opacity="0.8" />)}</g>;
}

function Antenna({ x, y, len = 22, lean = 0 }: { x: number; y: number; len?: number; lean?: number }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x + lean} y2={y - len} stroke="#1b2128" strokeWidth="4" strokeLinecap="round" />
      <line x1={x} y1={y} x2={x + lean} y2={y - len} stroke="#3c4651" strokeWidth="1.4" strokeLinecap="round" />
    </g>
  );
}

const SYS_LED = '#35d0a4';

// ─────────────── Cihaz gövdeleri ───────────────

const BODIES: Record<DeviceType, (w: number, h: number) => ReactNode> = {
  router: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={10} y={26} text="NETLAB" color="#c7d3e0" size={8} />
      <Label x={10} y={36} text="ISR 4300 SERİSİ" color="#6f8195" size={5.5} />
      <Leds x={12} y={48} colors={[SYS_LED, SYS_LED, '#ffb547']} />
      <Vents x={156} y={14} n={9} h={8} />
      <circle cx={190} cy={22} r={3} fill="#0d1218" stroke="#53606e" />
    </g>
  ),
  switch: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={8} y={24} text="NETLAB" color="#c7d3e0" size={7} />
      <Label x={8} y={33} text="24P PoE+" color="#6f8195" size={5} />
      <Leds x={10} y={44} colors={[SYS_LED, SYS_LED]} />
      <rect x={52} y={18} width={182} height={44} rx={2} fill="#121921" opacity="0.65" />
      <rect x={238} y={20} width={18} height={36} rx={2} fill="#121921" opacity="0.7" />
    </g>
  ),
  hub: (w, h) => (
    <g>
      <Box w={w} h={h} d={7} kind="plastic" />
      <Label x={8} y={20} text="HUB 10/100" color="#47525f" size={6} />
      <Leds x={146} y={18} colors={[SYS_LED]} />
      <Label x={146} y={40} text="COL" color="#47525f" size={4.5} anchor="middle" />
      <circle cx={156} cy={38} r={1.6} fill="#ff9b47" />
    </g>
  ),
  repeater: (w, h) => (
    <g>
      <Box w={w} h={h} d={6} kind="plastic" />
      <Label x={(w - 6) / 2} y={18} text="REPEATER" color="#47525f" size={5.5} anchor="middle" />
      <path d={`M30,30 h10 l4,-4 l4,8 l4,-8 l4,8 l4,-4 h8`} stroke="#35a37f" strokeWidth="1.2" fill="none" />
    </g>
  ),
  brouter: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={24} text="BROUTER" color="#c7d3e0" size={7} />
      <Leds x={11} y={38} colors={[SYS_LED, '#4ea4ff']} />
      <Label x={9} y={47} text="L2+L3" color="#6f8195" size={5} />
    </g>
  ),
  bridge: (w, h) => (
    <g>
      <Box w={w} h={h} d={7} />
      <Label x={(w - 7) / 2} y={21} text="BRIDGE" color="#c7d3e0" size={6.5} anchor="middle" />
      <path d="M36,32 q20,-12 40,0" stroke="#4ea4ff" strokeWidth="1.4" fill="none" />
      <Leds x={50} y={40} colors={[SYS_LED, SYS_LED]} />
    </g>
  ),
  gateway: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={25} text="GATEWAY" color="#c7d3e0" size={7.5} />
      <Label x={9} y={34} text="PROTOKOL DÖNÜŞÜMÜ" color="#6f8195" size={4.5} />
      <Leds x={11} y={46} colors={[SYS_LED, '#ffb547']} />
    </g>
  ),
  'vpn-router': (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={25} text="SECURE VPN" color="#c7d3e0" size={7} />
      <g transform="translate(16,32)">
        <rect x="0" y="5" width="12" height="9" rx="1.5" fill="#ff5d73" />
        <path d="M2.5,5 v-2.5 a3.5,3.5 0 0 1 7,0 v2.5" stroke="#ff5d73" strokeWidth="1.6" fill="none" />
      </g>
      <Vents x={166} y={14} n={7} h={8} />
    </g>
  ),
  'access-point': (w, h) => (
    <g>
      <ellipse cx={w / 2} cy={h / 2 + 4} rx={w / 2 - 2} ry={h / 2 - 8} fill="url(#gPlasticSide)" />
      <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - 2} ry={h / 2 - 10} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - 16} ry={h / 2 - 20} fill="none" stroke="#d5dde6" strokeWidth="1" />
      <ellipse cx={w / 2} cy={h / 2} rx={7} ry={4} fill="none" stroke="#35d0a4" strokeWidth="1.6" filter="url(#fGlow)" />
      <Label x={w / 2} y={h / 2 + 14} text="AP" color="#6b7682" size={6} anchor="middle" />
    </g>
  ),
  wap: (w, h) => (
    <g>
      <rect x={6} y={10} width={w - 6} height={h - 12} rx={14} fill="url(#gPlasticSide)" />
      <rect x={2} y={6} width={w - 8} height={h - 14} rx={14} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <rect x={14} y={18} width={w - 32} height={h - 38} rx={9} fill="none" stroke="#d3dbe3" />
      <circle cx={w / 2 - 3} cy={h / 2 - 4} r={4} fill="#4ea4ff" filter="url(#fGlow)" />
      <Label x={w / 2 - 3} y={h - 20} text="WAP · 802.11ax" color="#6b7682" size={5.5} anchor="middle" />
    </g>
  ),
  'wireless-router': (w, h) => (
    <g>
      <Antenna x={30} y={22} len={20} lean={-5} />
      <Antenna x={w / 2 - 4} y={22} len={22} />
      <Antenna x={w - 34} y={22} len={20} lean={5} />
      <g transform="translate(0,16)"><Box w={w} h={h - 16} d={8} kind="dark" rx={4} /></g>
      <Label x={10} y={40} text="NETLAB AC1800" color="#aab6c4" size={6.5} />
      <Leds x={110} y={36} colors={[SYS_LED, SYS_LED, '#4ea4ff', '#4ea4ff']} />
    </g>
  ),
  'wireless-modem': (w, h) => (
    <g>
      <Antenna x={28} y={22} len={20} lean={-4} />
      <Antenna x={w - 34} y={22} len={20} lean={4} />
      <g transform="translate(0,16)"><Box w={w} h={h - 16} d={8} kind="plastic" rx={4} /></g>
      <Label x={10} y={40} text="VDSL2 MODEM · Wi-Fi" color="#3f4955" size={6} />
      <Leds x={108} y={36} colors={[SYS_LED, '#35d0a4', '#4ea4ff', '#ffb547']} />
    </g>
  ),
  'wifi-extender': (w, h) => (
    <g>
      <rect x={6} y={12} width={w - 8} height={h - 16} rx={10} fill="url(#gPlasticSide)" />
      <rect x={2} y={8} width={w - 10} height={h - 18} rx={10} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <path d={`M${w / 2 - 14},${h / 2 - 2} a16,16 0 0 1 22,0 M${w / 2 - 10},${h / 2 + 3} a10,10 0 0 1 14,0`} stroke="#4ea4ff" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx={w / 2 - 3} cy={h / 2 + 8} r={1.8} fill="#4ea4ff" />
      <rect x={w / 2 - 12} y={h - 22} width={4} height={6} fill="#9aa5b1" />
      <rect x={w / 2 + 2} y={h - 22} width={4} height={6} fill="#9aa5b1" />
    </g>
  ),
  'mesh-node': (w, h) => (
    <g>
      <rect x={6} y={14} width={w - 10} height={h - 20} rx={18} fill="url(#gPlasticSide)" />
      <rect x={2} y={10} width={w - 12} height={h - 22} rx={18} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <ellipse cx={(w - 10) / 2 + 1} cy={18} rx={(w - 16) / 2} ry={5} fill="#ffffff" opacity="0.7" />
      <circle cx={(w - 10) / 2 + 1} cy={h - 30} r={3} fill="#35d0a4" filter="url(#fGlow)" />
      <Label x={(w - 10) / 2 + 1} y={h / 2} text="MESH" color="#6b7682" size={6} anchor="middle" />
    </g>
  ),
  modem: (w, h) => (
    <g>
      <Box w={w} h={h} d={8} kind="dark" rx={4} />
      <Label x={8} y={24} text="MODEM" color="#aab6c4" size={7} />
      <Label x={8} y={32} text="DSL · DOCSIS" color="#6f7a86" size={4.6} />
      {['PWR', 'DSL', 'NET', 'LAN'].map((t, i) => (
        <g key={t}>
          <circle cx={12} cy={44 + i * 9} r={1.8} fill={i === 3 ? '#4ea4ff' : SYS_LED} />
          <Label x={18} y={46 + i * 9} text={t} color="#6f7a86" size={4.6} />
        </g>
      ))}
    </g>
  ),
  ont: (w, h) => (
    <g>
      <Box w={w} h={h} d={8} kind="plastic" rx={4} />
      <Label x={8} y={24} text="GPON ONT" color="#3f4955" size={7} />
      <Leds x={10} y={36} colors={[SYS_LED, SYS_LED, '#ffb547']} />
      <Label x={32} y={38} text="PON LOS LAN" color="#7b8692" size={4} />
    </g>
  ),
  onu: (w, h) => (
    <g>
      <Box w={w} h={h} d={8} />
      <Label x={9} y={24} text="ONU · FTTB" color="#c7d3e0" size={7} />
      <Leds x={100} y={22} colors={[SYS_LED, SYS_LED, '#ffb547']} />
    </g>
  ),
  olt: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={25} text="OLT" color="#c7d3e0" size={9} />
      <Label x={9} y={34} text="GPON 16P" color="#6f8195" size={5} />
      <Leds x={11} y={50} colors={[SYS_LED, SYS_LED, '#ffb547']} />
      <rect x={100} y={32} width={96} height={20} rx={2} fill="#121921" opacity="0.7" />
    </g>
  ),
  dslam: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={24} text="DSLAM" color="#c7d3e0" size={8.5} />
      <Leds x={11} y={46} colors={[SYS_LED, SYS_LED]} />
      <rect x={70} y={30} width={130} height={18} rx={2} fill="#121921" opacity="0.7" />
    </g>
  ),
  cmts: (w, h) => (
    <g>
      <Box w={w} h={h} />
      <Label x={9} y={24} text="CMTS" color="#c7d3e0" size={8.5} />
      <Label x={9} y={33} text="DOCSIS 3.1" color="#6f8195" size={5} />
      <Leds x={11} y={46} colors={[SYS_LED, SYS_LED]} />
    </g>
  ),
  pc: (w, h) => (
    <g>
      <rect x={2} y={4} width={60} height={42} rx={3} fill="url(#gDark)" stroke="#0a0d11" />
      <rect x={5} y={7} width={54} height={34} rx={1.5} fill="url(#gScreen)" />
      <rect x={5} y={7} width={54} height={34} rx={1.5} fill="url(#gGlare)" />
      <path d="M12,34 h10 M12,30 h22 M12,26 h16" stroke="#35d0a4" strokeWidth="1.3" opacity="0.6" strokeLinecap="round" />
      <path d="M26,46 h12 l3,10 h-18 z" fill="#2a3038" />
      <rect x={16} y={56} width={32} height={3} rx={1.5} fill="#2a3038" />
      <rect x={8} y={64} width={50} height={8} rx={2} fill="#2b313a" stroke="#14181d" />
      <path d="M68,18 l8,-6 h18 l-8,6 z" fill="#4b5664" />
      <rect x={66} y={18} width={20} height={60} rx={2} fill="url(#gDark)" stroke="#0a0d11" />
      <path d="M86,18 l8,-6 v58 l-8,8 z" fill="#15191f" />
      <rect x={70} y={24} width={12} height={3} rx={1} fill="#11151a" />
      <circle cx={76} cy={34} r={1.6} fill={SYS_LED} />
    </g>
  ),
  laptop: (w, h) => (
    <g>
      <path d="M14,6 h68 a3,3 0 0 1 3,3 v40 h-74 v-40 a3,3 0 0 1 3,-3z" fill="url(#gDark)" stroke="#0a0d11" />
      <rect x={15} y={9} width={66} height={37} rx={1} fill="url(#gScreen)" />
      <rect x={15} y={9} width={66} height={37} rx={1} fill="url(#gGlare)" />
      <path d="M22,38 h14 M22,33 h26" stroke="#4ea4ff" strokeWidth="1.3" opacity="0.6" strokeLinecap="round" />
      <path d="M4,52 h88 l-6,12 h-76 z" fill="url(#gPlasticSide)" stroke="#59636e" strokeWidth="0.7" />
      <path d="M10,52 h76 l-2,4 h-72 z" fill="#d8dee5" />
      <rect x={40} y={58} width={16} height={4} rx={1} fill="#9aa5b1" />
    </g>
  ),
  server: (w, h) => (
    <g>
      <path d="M2,10 l8,-8 h68 l-8,8 z" fill="url(#gMetalTop)" />
      <path d="M70,10 l8,-8 v84 l-8,8 z" fill="url(#gMetalSide)" />
      <rect x={2} y={10} width={68} height={84} rx={2} fill="url(#gMetal)" stroke="#0a0e13" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x={7} y={15 + i * 14} width={58} height={11} rx={1.5} fill="#151c24" stroke="#2f3a46" strokeWidth="0.6" />
          <circle cx={58} cy={20.5 + i * 14} r={1.5} fill={i < 3 ? SYS_LED : '#4ea4ff'} />
          <Vents x={12} y={17 + i * 14} n={9} h={7} gap={4} />
        </g>
      ))}
      <Label x={8} y={78} text="SERVER" color="#9fb0c2" size={6} />
    </g>
  ),
  printer: (w, h) => (
    <g>
      <rect x={18} y={4} width={46} height={10} rx={1} fill="#f7f9fb" stroke="#b9c2cb" />
      <path d="M4,20 l8,-8 h66 l-8,8 z" fill="url(#gPlasticTop)" stroke="#8b96a2" strokeWidth="0.6" />
      <path d="M70,20 l8,-8 v42 l-8,8 z" fill="url(#gPlasticSide)" />
      <rect x={4} y={20} width={66} height={42} rx={3} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.7" />
      <rect x={12} y={44} width={50} height={6} rx={1} fill="#2a3038" />
      <rect x={10} y={26} width={18} height={10} rx={1} fill="url(#gScreen)" />
      <circle cx={56} cy={31} r={2} fill={SYS_LED} />
    </g>
  ),
  smartphone: (w, h) => (
    <g>
      <rect x={4} y={4} width={w - 8} height={h - 8} rx={8} fill="#1b1f25" stroke="#0a0d11" />
      <rect x={7} y={12} width={w - 14} height={h - 22} rx={3} fill="url(#gScreen)" />
      <rect x={7} y={12} width={w - 14} height={h - 22} rx={3} fill="url(#gGlare)" />
      {[0, 1, 2].map((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={11 + c * 9} y={22 + r * 11} width={6} height={6} rx={1.5} fill="#35d0a4" opacity={0.25 + ((r + c) % 3) * 0.2} />))}
      <rect x={w / 2 - 6} y={7} width={12} height={2} rx={1} fill="#0a0d11" />
    </g>
  ),
  tablet: (w, h) => (
    <g>
      <rect x={4} y={4} width={w - 8} height={h - 8} rx={8} fill="#1d2128" stroke="#0a0d11" />
      <rect x={9} y={10} width={w - 18} height={h - 20} rx={3} fill="url(#gScreen)" />
      <rect x={9} y={10} width={w - 18} height={h - 20} rx={3} fill="url(#gGlare)" />
      {[0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={15 + c * 15} y={18 + r * 15} width={9} height={9} rx={2} fill="#4ea4ff" opacity={0.25 + ((r + c) % 3) * 0.18} />))}
    </g>
  ),
  'ip-camera': (w, h) => (
    <g>
      <rect x={56} y={30} width={22} height={6} rx={2} fill="#9aa5b1" />
      <rect x={70} y={22} width={8} height={30} rx={2} fill="url(#gPlasticSide)" />
      <path d="M6,14 h46 a8,8 0 0 1 8,8 v12 a8,8 0 0 1 -8,8 h-46 z" fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <path d="M2,12 h52 v6 h-52 z" fill="#dfe5eb" stroke="#8b96a2" strokeWidth="0.6" />
      <circle cx={10} cy={28} r={8} fill="#11161c" stroke="#56616d" />
      <circle cx={10} cy={28} r={4.5} fill="#1f3b5a" />
      <circle cx={8.5} cy={26.5} r={1.4} fill="#ffffff" opacity="0.6" />
      <circle cx={46} cy={24} r={1.4} fill="#ff5d73" />
    </g>
  ),
  'voip-phone': (w, h) => (
    <g>
      <path d="M6,20 l6,-8 h62 l-4,8 z" fill="#3b434d" />
      <rect x={4} y={20} width={68} height={44} rx={4} fill="url(#gDark)" stroke="#0a0d11" />
      <rect x={8} y={14} width={16} height={46} rx={6} fill="#262c34" stroke="#0a0d11" />
      <rect x={30} y={24} width={36} height={14} rx={1.5} fill="url(#gScreen)" />
      {[0, 1, 2].map((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={32 + c * 11} y={42 + r * 6} width={8} height={4} rx={1} fill="#59636e" />))}
    </g>
  ),
  iot: (w, h) => (
    <g>
      <ellipse cx={w / 2} cy={h / 2 + 6} rx={w / 2 - 6} ry={h / 2 - 12} fill="url(#gPlasticSide)" />
      <ellipse cx={w / 2} cy={h / 2 + 2} rx={w / 2 - 6} ry={h / 2 - 14} fill="url(#gPlastic)" stroke="#8b96a2" strokeWidth="0.8" />
      <circle cx={w / 2} cy={h / 2 + 2} r={7} fill="none" stroke="#35d0a4" strokeWidth="1.5" filter="url(#fGlow)" />
      <Label x={w / 2} y={h / 2 + 4.5} text="IoT" color="#4b5560" size={5.5} anchor="middle" />
    </g>
  ),
};

// ─────────────── Portlar ───────────────

export function PortShape({ p }: { p: PortDef }) {
  const { x, y } = p;
  switch (p.media) {
    case 'copper':
      return (
        <g>
          <rect x={x - 5.5} y={y - 4} width={11} height={8} rx={1} fill="#06080b" stroke="#6f7c8b" strokeWidth="0.7" />
          <rect x={x - 3.5} y={p.side === 'top' ? y + 1.5 : y - 3} width={7} height={1.4} fill="#c9a24a" />
          <rect x={x - 1.5} y={p.side === 'top' ? y - 4 : y + 2.6} width={3} height={1.4} fill="#06080b" />
        </g>
      );
    case 'fiber':
      return (
        <g>
          <rect x={x - 7} y={y - 4} width={14} height={8} rx={1} fill="#1b2631" stroke="#8a98a7" strokeWidth="0.7" />
          <circle cx={x - 2.8} cy={y} r={1.7} fill="#f2d43a" />
          <circle cx={x + 2.8} cy={y} r={1.7} fill="#2fd3d8" />
        </g>
      );
    case 'pon':
      return <rect x={x - 4.5} y={y - 4.5} width={9} height={9} rx={1} fill="#2e9e55" stroke="#1d6b39" strokeWidth="0.8" />;
    case 'coax':
      return (
        <g>
          <circle cx={x} cy={y} r={4.4} fill="#c9b072" stroke="#7a6833" strokeWidth="0.7" />
          <circle cx={x} cy={y} r={1.4} fill="#2b2412" />
        </g>
      );
    case 'serial':
      return (
        <g>
          <path d={`M${x - 8},${y - 4} h16 l-2,8 h-12 z`} fill="#202a35" stroke="#8a98a7" strokeWidth="0.7" />
          {[-4.5, -1.5, 1.5, 4.5].map((dx) => <circle key={dx} cx={x + dx} cy={y - 0.5} r={0.7} fill="#c9a24a" />)}
        </g>
      );
    case 'dsl':
      return (
        <g>
          <rect x={x - 4} y={y - 3.5} width={8} height={7} rx={0.8} fill="#06080b" stroke="#a7916a" strokeWidth="0.7" />
          <rect x={x - 2} y={y - 2.6} width={4} height={1.2} fill="#c9a24a" />
        </g>
      );
    case 'radio':
      return (
        <g>
          <circle cx={x} cy={y + 2} r={1.6} fill={p.radio === 'mesh' ? '#35d0a4' : p.radio === 'sta' ? '#b48cff' : '#4ea4ff'} />
          <path d={`M${x - 4},${y - 1} a5.5,5.5 0 0 1 8,0 M${x - 6.5},${y - 3.5} a9,9 0 0 1 13,0`} stroke={p.radio === 'mesh' ? '#35d0a4' : p.radio === 'sta' ? '#b48cff' : '#4ea4ff'} strokeWidth="1.2" fill="none" strokeLinecap="round" />
        </g>
      );
  }
}

export type PortLed = 'up' | 'blocked' | 'transition' | 'down' | 'none' | 'error';
const LED_COLORS: Record<PortLed, string> = { up: '#35d0a4', blocked: '#ffb547', transition: '#ffb547', down: '#ff5d73', none: '#28313b', error: '#ff5d73' };

export function ledPos(p: PortDef) {
  if (p.media === 'radio') return null;
  if (p.side === 'bottom') return { x: p.x, y: p.y - 7.5 };
  if (p.side === 'top') return { x: p.x, y: p.y + 7.5 };
  if (p.side === 'left') return { x: p.x + 9, y: p.y - 5 };
  return { x: p.x - 9, y: p.y - 5 };
}

export function DeviceBody({ type, leds, highlightPorts }: { type: DeviceType; leds?: Record<string, PortLed>; highlightPorts?: Record<string, 'ok' | 'bad' | 'pending'> }) {
  const d = DEVICES[type];
  return (
    <g>
      {BODIES[type](d.w, d.h)}
      {d.ports.map((p) => {
        const led = leds?.[p.id] ?? 'none';
        const lp = ledPos(p);
        const hl = highlightPorts?.[p.id];
        return (
          <g key={p.id} data-port={p.id}>
            <PortShape p={p} />
            {lp && <rect x={lp.x - 2.2} y={lp.y - 1} width={4.4} height={2} rx={0.6} fill={LED_COLORS[led]} className={led === 'transition' ? 'led-blink' : undefined} />}
            {hl && <circle cx={p.x} cy={p.y} r={8.5} fill="none" stroke={hl === 'ok' ? '#35d0a4' : hl === 'pending' ? '#ffb547' : '#ff5d73'} strokeWidth="1.6" strokeDasharray={hl === 'bad' ? '2 2' : undefined} />}
          </g>
        );
      })}
    </g>
  );
}

/** Palet küçük resmi */
export function DeviceThumb({ type, size = 44 }: { type: DeviceType; size?: number }) {
  const d = DEVICES[type];
  const pad = 6;
  return (
    <svg width={size} height={size} viewBox={`${-pad} ${-pad - 4} ${d.w + pad * 2} ${d.h + pad * 2 + 4}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <DeviceBody type={type} />
    </svg>
  );
}
