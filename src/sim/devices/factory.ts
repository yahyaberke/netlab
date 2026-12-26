import { DEVICES } from '../catalog';
import type { Network } from '../engine';
import type { DeviceNode } from '../types';
import type { SimDevice } from './base';
import { HubDevice, L2Device, RepeaterDevice } from './l2';
import { L3Device } from './l3';

/** Her cihaz türü için ilgili davranış sınıfını oluşturur */
export function createSimDevice(net: Network, node: DeviceNode): SimDevice {
  const kind = DEVICES[node.type].kind;
  switch (kind) {
    case 'hub': return new HubDevice(net, node);
    case 'repeater': return new RepeaterDevice(net, node);
    case 'host':
    case 'router':
    case 'brouter':
      return new L3Device(net, node);
    default:
      return new L2Device(net, node);
  }
}
