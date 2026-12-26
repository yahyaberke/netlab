import { Network } from '../src/sim/engine';
import type { L3Device, PingEvent, TcpEvent, TraceEventCb } from '../src/sim/devices/l3';
import type { Topology } from '../src/sim/types';

export function boot(topo: Topology, seed = 7) {
  const net = new Network(seed);
  net.load(topo);
  net.runUntilIdle(30000); // STP geçişleri, DHCP vb. otursun
  return net;
}

export function l3(net: Network, id: string) {
  return net.devices.get(id) as unknown as L3Device;
}

export function ping(net: Network, from: string, target: string, count = 2) {
  const events: PingEvent[] = [];
  l3(net, from).ping(target, count, (e) => events.push(e));
  net.runUntilIdle(400000);
  const done = events.find((e) => e.type === 'done') as Extract<PingEvent, { type: 'done' }> | undefined;
  return { events, received: done?.received ?? 0, sent: done?.sent ?? 0 };
}

export function trace(net: Network, from: string, target: string) {
  const events: TraceEventCb[] = [];
  l3(net, from).traceroute(target, (e) => events.push(e));
  net.runUntilIdle(800000);
  return events;
}

export function tcp(net: Network, from: string, target: string, port: number, kind: 'HTTP' | 'TLS' | 'SSH' | 'FTP' = 'HTTP') {
  const events: TcpEvent[] = [];
  l3(net, from).tcpRequest(target, port, { kind, text: 'GET / HTTP/1.1' }, (e) => events.push(e));
  net.runUntilIdle(400000);
  return events;
}

export function protos(net: Network) {
  return net.capture.map((c) => c.frame.payload.kind === 'ARP' ? 'ARP' : (c.frame.payload as any).payload.kind);
}
