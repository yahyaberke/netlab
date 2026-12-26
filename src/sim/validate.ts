// Statik yapılandırma denetimleri (topoloji + motor durumu)
import { CABLES, DEVICES } from './catalog';
import type { Network } from './engine';
import { L3Device } from './devices/l3';
import { broadcastOf, isValidIp, isValidMask, maskToPrefix, networkOf, sameSubnet } from './ip';
import type { LogLevel } from './types';

export interface Issue {
  key: string;
  level: LogLevel;
  text: string;
  deviceIds: string[];
  linkId?: string;
}

export function validate(net: Network): Issue[] {
  const out: Issue[] = [];
  const ipOwners = new Map<string, { dev: string; ifName: string }[]>();

  for (const d of net.devices.values()) {
    if (!(d instanceof L3Device)) continue;
    for (const s of d.ipSummary()) {
      const c = s.ifc.cfg;
      if (c.addressing !== 'dhcp' && (c.ip || c.mask)) {
        if (!isValidIp(c.ip)) out.push({ key: `badip-${d.node.id}-${s.ifc.id}`, level: 'error', text: `${d.name} ${s.ifc.name}: geçersiz IP adresi "${c.ip ?? ''}"`, deviceIds: [d.node.id] });
        else if (!isValidMask(c.mask)) out.push({ key: `badmask-${d.node.id}-${s.ifc.id}`, level: 'error', text: `${d.name} ${s.ifc.name}: geçersiz alt ağ maskesi "${c.mask ?? ''}"`, deviceIds: [d.node.id] });
        else if (maskToPrefix(c.mask) < 31 && (c.ip === networkOf(c.ip, c.mask) || c.ip === broadcastOf(c.ip, c.mask))) {
          out.push({ key: `netaddr-${d.node.id}-${s.ifc.id}`, level: 'error', text: `${d.name} ${s.ifc.name}: ${c.ip} bir ${c.ip === networkOf(c.ip, c.mask) ? 'ağ' : 'yayın'} adresidir, cihaza atanamaz`, deviceIds: [d.node.id] });
        }
      }
      if (s.ip) {
        const arr = ipOwners.get(s.ip) ?? [];
        arr.push({ dev: d.node.id, ifName: s.ifc.name });
        ipOwners.set(s.ip, arr);
      }
      for (const sub of c.subifs ?? []) {
        if (sub.ip) { const arr = ipOwners.get(sub.ip) ?? []; arr.push({ dev: d.node.id, ifName: `${s.ifc.name}.${sub.vlan}` }); ipOwners.set(sub.ip, arr); }
      }
    }
    // Ağ geçidi denetimi (uç cihaz)
    if (!d.forwarding) {
      const gw = d.node.config.gateway;
      const statics = d.ipSummary().filter((s) => !s.dhcp && s.ip && s.mask);
      if (gw && !isValidIp(gw)) out.push({ key: `gwbad-${d.node.id}`, level: 'error', text: `${d.name}: varsayılan ağ geçidi geçersiz (${gw})`, deviceIds: [d.node.id] });
      else if (gw && statics.length && !statics.some((s) => sameSubnet(gw, s.ip!, s.mask!))) {
        out.push({ key: `gwsub-${d.node.id}`, level: 'warn', text: `${d.name}: ağ geçidi ${gw}, cihazın alt ağında değil (${statics.map((s) => `${networkOf(s.ip!, s.mask!)}/${maskToPrefix(s.mask!)}`).join(', ')}) — farklı ağlara erişilemez`, deviceIds: [d.node.id] });
      } else if (gw && statics.some((s) => s.ip === gw)) {
        out.push({ key: `gwself-${d.node.id}`, level: 'warn', text: `${d.name}: ağ geçidi kendi IP adresi olarak ayarlanmış`, deviceIds: [d.node.id] });
      }
      if (gw && isValidIp(gw)) {
        const owner = net.findDeviceByIp(gw);
        if (owner && owner instanceof L3Device && !owner.forwarding) out.push({ key: `gwhost-${d.node.id}`, level: 'warn', text: `${d.name}: ağ geçidi ${gw} bir yönlendirici değil (${owner.name})`, deviceIds: [d.node.id, owner.node.id] });
      }
      const dns = d.node.config.dns;
      if (dns && !isValidIp(dns)) out.push({ key: `dnsbad-${d.node.id}`, level: 'error', text: `${d.name}: DNS sunucusu adresi geçersiz`, deviceIds: [d.node.id] });
    } else {
      // Yönlendirici: çakışan alt ağlar
      const nets = d.ipSummary().filter((s) => s.ip && s.mask);
      for (let i = 0; i < nets.length; i++) for (let j = i + 1; j < nets.length; j++) {
        const a = nets[i], b = nets[j];
        const m = maskToPrefix(a.mask!) < maskToPrefix(b.mask!) ? a.mask! : b.mask!;
        if (sameSubnet(a.ip!, b.ip!, m)) out.push({ key: `ovl-${d.node.id}-${i}-${j}`, level: 'warn', text: `${d.name}: ${a.ifc.name} ve ${b.ifc.name} çakışan alt ağlarda`, deviceIds: [d.node.id] });
      }
      for (const r of d.node.config.routes ?? []) {
        if (!isValidIp(r.network) || !isValidMask(r.mask) || !isValidIp(r.nextHop)) { out.push({ key: `rtbad-${d.node.id}-${r.network}`, level: 'error', text: `${d.name}: geçersiz statik yol ${r.network}/${r.mask} → ${r.nextHop}`, deviceIds: [d.node.id] }); continue; }
        if (!nets.some((s) => sameSubnet(r.nextHop, s.ip!, s.mask!))) out.push({ key: `rtnh-${d.node.id}-${r.network}`, level: 'warn', text: `${d.name}: statik yolun sonraki atlaması ${r.nextHop} doğrudan bağlı bir ağda değil — yol kullanılmıyor`, deviceIds: [d.node.id] });
      }
      if (d.node.config.natEnabled) {
        const ins = d.ifs().some((i) => i.cfg.nat === 'inside'), outs = d.ifs().some((i) => i.cfg.nat === 'outside');
        if (!ins || !outs) out.push({ key: `nat-${d.node.id}`, level: 'warn', text: `${d.name}: NAT açık ama ${!ins ? '"inside"' : '"outside"'} arayüzü tanımlı değil`, deviceIds: [d.node.id] });
      }
      const vpn = d.node.config.vpn;
      if (vpn?.enabled && (!isValidIp(vpn.peerIp) || !vpn.localNet || !vpn.remoteNet)) out.push({ key: `vpn-${d.node.id}`, level: 'warn', text: `${d.name}: VPN etkin ama karşı uç/ağlar eksik`, deviceIds: [d.node.id] });
    }
    for (const s of d.ipSummary()) {
      const pool = s.ifc.cfg.dhcpPool;
      if (pool?.enabled && s.ip && s.mask && (!sameSubnet(pool.start, s.ip, s.mask) || !sameSubnet(pool.end, s.ip, s.mask))) {
        out.push({ key: `pool-${d.node.id}-${s.ifc.id}`, level: 'warn', text: `${d.name}: DHCP havuzu (${pool.start}–${pool.end}) ${s.ifc.name} alt ağıyla uyuşmuyor`, deviceIds: [d.node.id] });
      }
    }
  }

  for (const [ip, owners] of ipOwners) {
    if (owners.length > 1) {
      out.push({ key: `dup-${ip}`, level: 'error', text: `IP adresi çakışması: ${ip} → ${owners.map((o) => `${net.deviceName(o.dev)} (${o.ifName})`).join(', ')}`, deviceIds: owners.map((o) => o.dev) });
    }
  }

  // Bağlantılar
  for (const l of net.links.values()) {
    const st = net.linkStatus.get(l.id);
    if (!st) continue;
    const names = `${net.deviceName(l.a.device)} ↔ ${net.deviceName(l.b.device)}`;
    if (!st.up) out.push({ key: `link-${l.id}`, level: l.up ? 'warn' : 'info', text: `${names}: ${st.reason}`, deviceIds: [l.a.device, l.b.device], linkId: l.id });
    else if (st.lossExtra > 0) out.push({ key: `att-${l.id}`, level: 'warn', text: `${names}: ${st.reason}`, deviceIds: [l.a.device, l.b.device], linkId: l.id });
    else if (l.cable === 'cat6' && l.lengthM > 55 && st.speedMbps === 1000) {
      const pa = net.devices.get(l.a.device)?.portDef(l.a.port);
      if (pa && pa.speed > 1000) out.push({ key: `cat6-${l.id}`, level: 'info', text: `${names}: Cat6 kablo 55 m üzerinde 10G’yi desteklemez, 1G’ye düştü (Cat6a önerilir)`, deviceIds: [l.a.device, l.b.device], linkId: l.id });
    }
  }

  // PoE bütçesi
  for (const d of net.devices.values()) {
    if (d.node.type !== 'switch') continue;
    const fn = (d as unknown as { poeDraw?: () => { watts: number }[] }).poeDraw;
    if (!fn) continue;
    const total = fn.call(d).reduce((a, b) => a + b.watts, 0);
    if (total > (d.node.config.poeBudgetW ?? 370)) out.push({ key: `poe-${d.node.id}`, level: 'warn', text: `${d.name}: PoE bütçesi aşıldı (${total.toFixed(1)} W)`, deviceIds: [d.node.id] });
  }

  // Bağlantısız cihazlar
  for (const d of net.devices.values()) {
    const any = d.def.ports.some((p) => net.linksOf(d.node.id, p.id).length > 0);
    if (!any) out.push({ key: `iso-${d.node.id}`, level: 'info', text: `${d.name}: hiçbir bağlantısı yok`, deviceIds: [d.node.id] });
  }

  for (const a of net.alerts.values()) out.push({ key: `rt-${a.key}`, level: a.level, text: a.text, deviceIds: a.deviceIds });
  void CABLES; void DEVICES;
  return out;
}
