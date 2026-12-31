/** Writes the demo plants to examples/ as files. */
import { writeFileSync } from 'node:fs';
import { demoPlant } from '../src/engine/index.js';

for (const type of ['solar', 'wind']) {
  const demo = demoPlant(type);
  const base = new URL(`../examples/${type}`, import.meta.url);
  writeFileSync(new URL(`${base}.csv`), `${demo.csv}\n`);
  writeFileSync(new URL(`${base}.settings.json`), `${JSON.stringify(demo.config, null, 2)}\n`);
}
console.log('Wrote examples/');
