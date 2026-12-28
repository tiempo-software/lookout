import fs from 'node:fs';
import os from 'node:os';

export interface PlatformInfo {
  os: 'linux' | 'darwin' | 'other';
  arch: string;
  isRaspberryPi: boolean;
  model: string;
  /** True on Pi 2/3/4/Zero (VideoCore IV/VI hardware H.264). Pi 5 has no hardware encoder. */
  hasHwH264: boolean;
  hostname: string;
}

let cached: PlatformInfo | undefined;

export function platform(): PlatformInfo {
  if (cached) return cached;
  const plat = process.platform === 'linux' ? 'linux' : process.platform === 'darwin' ? 'darwin' : 'other';
  let model = '';
  try {
    model = fs.readFileSync('/proc/device-tree/model', 'utf8').replace(/\0/g, '').trim();
  } catch {
    /* not a Pi */
  }
  const isPi = /raspberry pi/i.test(model);
  const isPi5 = /raspberry pi 5/i.test(model);
  cached = {
    os: plat,
    arch: process.arch,
    isRaspberryPi: isPi,
    model: model || (plat === 'darwin' ? `macOS ${os.release()}` : os.type()),
    hasHwH264: isPi && !isPi5,
    hostname: os.hostname(),
  };
  return cached;
}

/** Interfaces that never carry viewer traffic: container bridges, virtual-machine bridges, veth pairs. */
const VIRTUAL_IFACE = /^(docker|br-|veth|virbr|lxc|lxd|cni|flannel|podman)/;

/** Non-loopback IPv4 addresses, used as default WebRTC advertised hosts. VPN interfaces (tailscale0, wg0) are kept on purpose. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_IFACE.test(name)) continue;
    for (const i of ifaces ?? []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}
