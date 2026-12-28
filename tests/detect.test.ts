import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const script = path.resolve(__dirname, '../deploy/detect.sh');

function classify(model: string): Record<string, string> {
  const out = execFileSync('bash', [script], { env: { ...process.env, LOOKOUT_MODEL: model }, encoding: 'utf8' });
  const facts: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) facts[line.slice(0, eq)] = line.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return facts;
}

describe('deploy/detect.sh board classification', () => {
  it('treats the Pi 2/3/4/5 Model B boards as hubs', () => {
    expect(classify('Raspberry Pi 3 Model B Rev 1.2').CLASS).toBe('hub');
    expect(classify('Raspberry Pi 3 Model B Plus Rev 1.3').CLASS).toBe('hub');
    expect(classify('Raspberry Pi 4 Model B Rev 1.4').CLASS).toBe('hub');
    expect(classify('Raspberry Pi 5 Model B Rev 1.0').CLASS).toBe('hub');
    expect(classify('Raspberry Pi 2 Model B Rev 1.1').CLASS).toBe('hub-light');
  });

  it('treats small boards as camera nodes only', () => {
    expect(classify('Raspberry Pi Zero W Rev 1.1').CLASS).toBe('node-only');
    expect(classify('Raspberry Pi Zero 2 W Rev 1.0').CLASS).toBe('node-only');
    expect(classify('Raspberry Pi 3 Model A Plus Rev 1.0').CLASS).toBe('node-only');
    expect(classify('Raspberry Pi Model B Rev 2').CLASS).toBe('node-only');
    expect(classify('Raspberry Pi Model B Plus Rev 1.2').CLASS).toBe('node-only');
  });

  it('flags the Pi 5 as having no hardware H.264 encoder', () => {
    expect(classify('Raspberry Pi 5 Model B Rev 1.0')).toMatchObject({ IS_PI: '1', IS_PI5: '1', HW_H264: '0' });
    expect(classify('Raspberry Pi 3 Model B Rev 1.2')).toMatchObject({ IS_PI: '1', IS_PI5: '0', HW_H264: '1' });
  });
});
