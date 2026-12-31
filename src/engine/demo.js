/**
 * Simulated plants with known faults. They power the live demo and act as
 * ground truth for the tests: every planted fault must be found.
 */

/** Seeded random numbers, so the demo is identical on every run. */
function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, normal };
}

const STEP_MIN = 10;
const PER_DAY = 1440 / STEP_MIN;
const START = Date.UTC(2026, 2, 1);
const at = (day, hour) => Math.round(day * PER_DAY + (hour * 60) / STEP_MIN);
const stamp = (i) => new Date(START + i * STEP_MIN * 60000).toISOString().slice(0, 16).replace('T', ' ');

export function demoPlant(type = 'solar', days = 30) {
  return type === 'wind' ? windDemo(days) : solarDemo(days);
}

function solarDemo(days) {
  const rnd = random(7);
  const names = Array.from({ length: 8 }, (_, i) => `INV-0${i + 1}`);
  const AC = 250;
  const DC = 330;
  const quality = names.map(() => 0.89 + rnd.normal() * 0.004);
  const lines = [['timestamp', 'poa_wm2', 'module_temp_c', ...names.map((n) => `${n}_kw`)].join(',')];
  let cloud = 0;
  let clearness = 1;
  let frozen = 0;
  for (let i = 0; i < days * PER_DAY; i++) {
    const day = Math.floor(i / PER_DAY);
    const hour = ((i % PER_DAY) * STEP_MIN) / 60;
    if (i % PER_DAY === 0) clearness = [4, 11, 20, 26].includes(day) ? 0.45 : 0.9 + rnd.next() * 0.1;
    cloud = 0.85 * cloud + rnd.normal() * (clearness < 0.6 ? 0.12 : 0.025);
    const sun = Math.max(0, Math.sin(((hour - 6.2) / 12) * Math.PI)) * (hour > 6.2 && hour < 18.2 ? 1 : 0);
    const G = Math.max(0, 1010 * sun ** 1.15 * Math.min(1.05, Math.max(0.12, clearness + cloud)));
    const ambient = 27 + 7 * Math.sin(((hour - 9) / 24) * 2 * Math.PI);
    const T = ambient + G * 0.028 + rnd.normal() * 0.4;
    // Dust builds up until rain cleans the modules at the end of day 20.
    const dust = 1 - 0.0028 * (day <= 20 ? day : day - 21);

    if (i === at(23, 10.5)) frozen = G;
    const sensor = i >= at(23, 10.5) && i < at(23, 13) ? frozen : G * (1 + rnd.normal() * 0.004);
    const power = names.map((name, d) => {
      if (i >= at(14, 10) && i < at(14, 12)) return 0; // grid trip
      if (name === 'INV-06' && i >= at(7, 10.5) && i < at(8, 14)) return 0; // inverter fault
      if (name === 'INV-08' && i >= at(26, 9) && i < at(26, 15)) return NaN; // communications loss
      let p = DC * (G / 1000) * (1 - 0.0035 * (T - 25)) * quality[d] * dust * (1 + rnd.normal() * 0.006);
      if (name === 'INV-03' && day >= 11 && day < 18) p *= 0.9; // open strings
      return G < 25 ? 0 : Math.min(AC, p);
    });
    lines.push([stamp(i), sensor.toFixed(1), T.toFixed(1), ...power.map((p) => (Number.isFinite(p) ? p.toFixed(1) : ''))].join(','));
  }
  return {
    csv: lines.join('\n'),
    config: { name: 'Demo solar plant', dcKwp: DC * 8, acKw: AC * 8, tariff: 0.05, currency: 'USD', tempCoefficient: -0.0035 },
    faults: [
      { type: 'plant_outage', device: null, start: stamp(at(14, 10)) },
      { type: 'outage', device: 'INV-06', start: stamp(at(7, 10.5)) },
      { type: 'underperformance', device: 'INV-03', start: stamp(at(11, 0)) },
      { type: 'soiling', device: null, start: stamp(0) },
      { type: 'stuck_sensor', device: null, start: stamp(at(23, 10.5)) },
      { type: 'data_gap', device: 'INV-08', start: stamp(at(26, 9)) },
    ],
  };
}

function windDemo(days) {
  const rnd = random(21);
  const names = Array.from({ length: 6 }, (_, i) => `WTG-0${i + 1}`);
  const RATED = 2000;
  const curve = (v) => (v < 3 || v >= 25 ? 0 : v >= 12 ? 1 : ((v ** 3 - 27) / (1728 - 27)) ** 0.92);
  const lines = [['timestamp', ...names.flatMap((n) => [`${n}_ms`, `${n}_kw`])].join(',')];
  let slow = 0;
  for (let i = 0; i < days * PER_DAY; i++) {
    const day = Math.floor(i / PER_DAY);
    const hour = ((i % PER_DAY) * STEP_MIN) / 60;
    slow = 0.992 * slow + rnd.normal() * 0.3;
    const site = Math.max(0.3, 8.2 + slow + 1.1 * Math.sin(((hour - 15) / 24) * 2 * Math.PI));
    const cells = names.flatMap((name) => {
      const v = Math.max(0.2, site + rnd.normal() * 0.55);
      let share = curve(v) * (1 + rnd.normal() * 0.025);
      if (name === 'WTG-04' && day >= 9 && day < 17) share *= 0.86; // pitch misalignment
      if (i >= at(20, 13) && i < at(20, 16)) share = 0; // grid trip
      if (name === 'WTG-02' && i >= at(5, 8) && i < at(6, 14)) share = 0; // gearbox alarm
      return [v.toFixed(2), Math.max(0, Math.min(1.01, share) * RATED).toFixed(0)];
    });
    lines.push([stamp(i), ...cells].join(','));
  }
  return {
    csv: lines.join('\n'),
    config: { name: 'Demo wind farm', acKw: RATED * 6, tariff: 0.05, currency: 'USD' },
    faults: [
      { type: 'plant_outage', device: null, start: stamp(at(20, 13)) },
      { type: 'outage', device: 'WTG-02', start: stamp(at(5, 8)) },
      { type: 'underperformance', device: 'WTG-04', start: stamp(at(9, 0)) },
    ],
  };
}
