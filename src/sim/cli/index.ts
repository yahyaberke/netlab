import { DEVICES } from '../catalog';
import type { CliContext, CliSession } from './common';
import { createHostCli } from './host';
import { createIosCli } from './ios';

export type { CliContext, CliSession, OutClass } from './common';

export function createCli(ctx: CliContext): CliSession {
  const node = ctx.net.devices.get(ctx.deviceId)!.node;
  return DEVICES[node.type].kind === 'host' ? createHostCli(ctx) : createIosCli(ctx);
}
