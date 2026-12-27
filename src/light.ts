import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { logger } from './logger.js';
import { getSettings } from './settings.js';
import { platform } from './platform.js';

const run = promisify(execFile);
const log = logger.child({ component: 'light' });

let state = false;

export function lightState(): boolean {
  return state;
}

/**
 * Switch the IR illuminator through a GPIO pin (via a MOSFET or relay).
 * Uses `pinctrl` (Raspberry Pi OS Bookworm+) and falls back to `raspi-gpio`.
 * On non-Pi hosts this only records the state so the UI can be developed.
 */
export async function setLight(on: boolean): Promise<boolean> {
  const ir = getSettings().baby.irLight;
  if (!ir.enabled) throw new Error('IR light is disabled in settings');
  const level = (on ? ir.activeHigh : !ir.activeHigh) ? 'dh' : 'dl';

  if (!platform().isRaspberryPi) {
    log.info({ on, pin: ir.gpioPin }, 'simulated light switch (not a Raspberry Pi)');
    state = on;
    return state;
  }

  const attempts: [string, string[]][] = [
    ['pinctrl', ['set', String(ir.gpioPin), 'op', level]],
    ['raspi-gpio', ['set', String(ir.gpioPin), 'op', level]],
  ];
  let lastErr: unknown;
  for (const [cmd, args] of attempts) {
    try {
      await run(cmd, args, { timeout: 3000 });
      state = on;
      log.info({ on, pin: ir.gpioPin, cmd }, 'IR light switched');
      return state;
    } catch (err) {
      lastErr = err;
    }
  }
  log.error({ err: lastErr }, 'failed to switch IR light');
  throw new Error('Could not drive GPIO (is pinctrl or raspi-gpio installed, and is the user in the gpio group?)');
}
