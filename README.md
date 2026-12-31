# YieldScope

**Find where a solar or wind plant is losing energy, from a plain SCADA CSV.**

[Live demo](https://deepakramnivas.github.io/YieldScope/) | [How it calculates](docs/METHODOLOGY.md) | [Contribute](CONTRIBUTING.md)

![YieldScope showing a month of solar plant output with detected faults](docs/screenshot.png)

Most plants log good data that nobody has time to read. YieldScope reads it, calculates the standard performance figures, and lists what went wrong, ranked by lost energy.

- **Private.** Files are processed in your browser and never uploaded.
- **Nothing to install.** It is a static page with no dependencies, no build step and no account.
- **Checkable.** Every formula is documented, and the tests use simulated plants whose faults are known.

## What it does

| | Solar PV | Wind |
|---|---|---|
| Performance | Performance ratio, with and without temperature correction | Performance index against a binned power curve |
| Output | Energy, specific yield, capacity utilisation (CUF) | Energy, specific yield, capacity factor |
| Reliability | Availability by time and by energy | Availability by time and by energy |
| Losses | Temperature, downtime, weak inverters, soiling, clipping | Downtime, weak turbines |

It detects:

- Whole plant trips and single device outages
- Inverters or turbines running below their peers
- A steady decline that looks like soiling, including the recovery after rain or cleaning
- Frozen irradiance and wind sensors
- Missing data, for the plant or one device

Each finding has a time, the energy lost, the cost and a suggested check. You can export findings, daily results, the full report and a PDF.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to `npm install`.

```bash
git clone https://github.com/deepakramnivas/YieldScope.git
cd YieldScope
npm start
```

Open <http://localhost:8080>. A demo plant loads straight away. Opening `index.html` by double-clicking does not work, because browsers block JavaScript modules on `file://` pages. Any static server is fine, for example `python -m http.server 8080`.

## Use your own data

Click **Open CSV**, or drop a file on the page. Use one row per timestamp and one power column per inverter or turbine.

Solar:

```csv
timestamp,poa_wm2,module_temp_c,INV-01_kw,INV-02_kw
2026-03-01 10:00,712.4,48.1,176.2,175.8
```

Wind:

```csv
timestamp,WTG-01_ms,WTG-01_kw,WTG-02_ms,WTG-02_kw
2026-03-01 10:00,8.42,765,8.10,690
```

- Columns are detected from their headers. You can change them in **Settings**.
- Power can be in W, kW or MW when the header says so, such as `INV-01 (MW)`. Otherwise it is read as kW.
- The interval can be 1 to 60 minutes. Commas, semicolons and tabs all work as separators.
- Timestamps are read as plant local time.
- Leave missing values empty. Do not fill them with zeros, because a zero counts as a stop.

Enter the nameplate ratings in Settings. Until you do, they are estimated from peak power and the page says so. **Export > Plant settings** saves everything to a file, which you can drop in with the next CSV.

Complete sample files are in [`examples/`](examples).

## Command line

The same engine runs in Node, which suits scheduled reports:

```bash
node bin/yieldscope.js examples/solar.csv --config examples/solar.settings.json
node bin/yieldscope.js examples/solar.csv --config examples/solar.settings.json --json > report.json
```

## Use the engine in your code

```js
import { parseCsv, detectColumns, buildDataset, analyse } from './src/engine/index.js';

const csv = parseCsv(text);
const dataset = buildDataset(csv, detectColumns(csv.headers));
const result = analyse(dataset, { dcKwp: 2640, acKw: 2000, tariff: 0.05, currency: 'USD' });

console.log(result.summary.performance, result.findings);
```

## Project layout

```text
index.html            The page
assets/               Styles, icon and font
src/engine/           Calculations. No browser code, no dependencies
src/ui/               Charts, settings dialog and page logic
bin/yieldscope.js     Command line tool
scripts/              Local server and sample file generator
test/                 Tests: npm test
docs/METHODOLOGY.md   Formulas, thresholds and limits
```

## Limits

Results are engineering estimates. They follow common definitions, but they are not a certified IEC performance test and should not settle a contract alone. The demo data is simulated. Read [the limits section](docs/METHODOLOGY.md#limits) before relying on a number.

## Ideas for contributors

- Battery storage: round-trip efficiency and state of charge
- Curtailment read from a setpoint column
- Air density correction for wind
- String level data
- Translations

## License

[MIT](LICENSE). The bundled Archivo font is under the [SIL Open Font License](assets/fonts/OFL.txt).
