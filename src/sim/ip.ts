// IPv4 yardımcıları
export function ipToInt(ip: string): number {
  const p = ip.split('.').map(Number);
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
export function intToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}
export function isValidIp(ip: string | undefined | null): ip is string {
  if (!ip) return false;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return false;
  return m.slice(1).every((x) => Number(x) <= 255);
}
export function isValidMask(mask: string | undefined | null): mask is string {
  if (!isValidIp(mask)) return false;
  const n = ipToInt(mask);
  // ardışık 1'ler + ardışık 0'lar
  const inv = (~n) >>> 0;
  return ((inv + 1) & inv) === 0;
}
export function maskToPrefix(mask: string): number {
  let n = ipToInt(mask);
  let c = 0;
  while (n & 0x80000000) {
    c++;
    n = (n << 1) >>> 0;
  }
  return c;
}
export function prefixToMask(prefix: number): string {
  return intToIp(prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0));
}
export function networkOf(ip: string, mask: string): string {
  return intToIp((ipToInt(ip) & ipToInt(mask)) >>> 0);
}
export function broadcastOf(ip: string, mask: string): string {
  return intToIp(((ipToInt(ip) & ipToInt(mask)) | (~ipToInt(mask) >>> 0)) >>> 0);
}
export function sameSubnet(a: string, b: string, mask: string): boolean {
  return ((ipToInt(a) & ipToInt(mask)) >>> 0) === ((ipToInt(b) & ipToInt(mask)) >>> 0);
}
export function inNet(ip: string, net: string, mask: string): boolean {
  return ((ipToInt(ip) & ipToInt(mask)) >>> 0) === ((ipToInt(net) & ipToInt(mask)) >>> 0);
}
/** "10.0.0.0/24" → {net, mask}; "any" → 0.0.0.0/0 */
export function parseCidr(c: string): { net: string; mask: string } | null {
  if (!c || c === 'any') return { net: '0.0.0.0', mask: '0.0.0.0' };
  const [ip, pfx] = c.trim().split('/');
  if (!isValidIp(ip)) return null;
  const p = pfx === undefined ? 32 : Number(pfx);
  if (!(p >= 0 && p <= 32)) return null;
  const mask = prefixToMask(p);
  return { net: networkOf(ip, mask), mask };
}
export function inCidr(ip: string, cidr: string): boolean {
  const c = parseCidr(cidr);
  if (!c) return false;
  return inNet(ip, c.net, c.mask);
}
export function isHostAddress(ip: string, mask: string): boolean {
  if (maskToPrefix(mask) >= 31) return true;
  return ip !== networkOf(ip, mask) && ip !== broadcastOf(ip, mask);
}
export function cidrOf(ip: string, mask: string) {
  return `${networkOf(ip, mask)}/${maskToPrefix(mask)}`;
}
export function parseVlanList(s: string | undefined): (v: number) => boolean {
  if (!s || s.trim() === '' || s.trim().toLowerCase() === 'all') return () => true;
  const set = new Set<number>();
  for (const part of s.split(',')) {
    const [a, b] = part.trim().split('-').map(Number);
    if (Number.isFinite(a)) {
      const end = Number.isFinite(b) ? b : a;
      for (let i = a; i <= end && i - a < 4096; i++) set.add(i);
    }
  }
  return (v) => set.has(v);
}
