import { normalizeCron } from '../../../../src/tir/autoscale-group/settings.js';

describe('autoscale group cron', () => {
  it.each([
    '0 9 * * 1-5',
    '*/15 0-23/2 1,15 JAN-mar sun',
    '5/10 * * * 7',
    '0 0 31 12 MON-FRI'
  ])('accepts %s', (cron) => {
    expect(normalizeCron(` ${cron} `, '--cron')).toBe(cron);
  });

  it.each([
    '99 9 * * *',
    '0 9 ? * 1',
    '0 24 * * *',
    '0 9 0 * *',
    '0 9 * 13 *',
    '0 9 * * 8',
    '0 9 * * NOPE',
    '0 9 MON * *',
    '0 9 * * 5-1',
    '*/0 * * * *',
    '0 1,,2 * * *',
    '0 9 * *',
    '0 9 * * * *',
    `${Array.from({ length: 30 }, (_, minute) => minute).join(',')} * * * *`
  ])('refuses %s', (cron) => {
    expect(() => normalizeCron(cron, '--cron')).toThrow(/five-field cron/);
  });
});
