# How YieldScope calculates

Symbols: `P` measured AC power (kW), `G` irradiance on the module plane (W/m²), `T` module temperature (°C), `v` wind speed (m/s), `Δt` logging interval (h).

## Preparing the data

- Rows go on a regular time grid from the first day to the last. The interval is the median gap between timestamps.
- Missing timestamps stay missing. They are never filled with zeros.
- Irradiance outside -20 to 1600 W/m² and wind speed outside 0 to 60 m/s are discarded.
- A sensor that repeats one exact value for an hour or more (at least four samples) is treated as frozen, and those samples are discarded. This applies above 50 W/m² and 0.5 m/s.
- Performance figures use only samples where both the resource and the device power are valid. Lost communication therefore lowers "Data received", not the performance ratio.

## Solar

The definitions follow the terms used in IEC 61724-1.

| Figure | Formula |
|---|---|
| Reference energy | `E_ref = Σ P_dc × G / 1000 × Δt` |
| Performance ratio | `Σ P × Δt / E_ref` |
| Temperature factor | `C = 1 + γ × (T - 25)` |
| Temperature corrected ratio | `Σ P × Δt / Σ (P_dc × G / 1000 × C × Δt)` |
| Capacity utilisation (CUF) | `Σ P × Δt / (P_ac × hours in the period)` |
| Specific yield | `Σ P × Δt / P_dc` |

`P_dc` is DC capacity in kWp, `P_ac` is AC rating and `γ` is the power temperature coefficient, by default -0.35 % per °C.

**Expected power.** Each device has a healthy level `k`: the median of its temperature corrected ratio while running, unclipped and above 300 W/m². Expected power is `k × P_dc × G / 1000 × C`. Because `k` comes from the same data, a device that was weak for the whole period is compared with its own weak level. Check it against its peers in the device table.

## Wind

**Reference curve.** Samples from all running turbines are grouped into 0.5 m/s bins. The curve is the median output of each bin, as a share of rated power, with straight lines between bins. A bin needs three samples.

**Performance index.** Measured energy divided by the energy the curve gives for the measured wind.

The curve comes from your own data, so an index near 100 % means "consistent with the fleet", not "meets the manufacturer's guarantee". It is not an IEC 61400-12-1 power curve test: there is no air density, turbulence or wake correction, and nacelle wind speed is used as given.

## Availability

A device is stopped when its power is at or below 0.5 % of its rating while the resource is usable: at least 75 W/m² for solar, or from 0.5 m/s above cut-in up to cut-out for wind. Cut-in is 3 m/s and cut-out is 25 m/s by default.

- By time: running samples divided by assessable samples.
- By energy: measured energy divided by measured energy plus downtime losses.

Grid and planned stops count as downtime. Contracts often exclude them, so contractual availability can be higher.

## Findings

| Finding | Rule |
|---|---|
| Whole plant stopped | At least 80 % of three or more devices stopped together for an hour or more |
| Device stopped | One device stopped for an hour or more of usable resource. Nights do not split it |
| Below its peers | At least 5 % (solar) or 8 % (wind) under the peer median for three assessable days in a row, while running. Needs three devices |
| Soiling | Seven days or more with a robust downward trend (Theil-Sen) of at least 0.1 % per day and 2 % in total. The trend restarts when performance recovers by 2 % |
| Sensor frozen | See "Preparing the data" |
| No data received | An hour or more missing during productive time |

Severity is high for a plant stop or a loss of at least 1 % of the energy delivered, medium for other losses, and data for data quality.

## Losses

- **Downtime:** expected energy while stopped, including stops under an hour that are not listed as findings.
- **Weak devices:** the energy needed to bring an underperforming device up to the peer median.
- **Soiling trend:** energy lost relative to the start of each decline.
- **Clipping:** expected power above the output, when output is at least 98.5 % of the AC rating.
- **Other system losses:** the remainder, such as wiring, mismatch, conversion and constant soiling. It closes the balance, so the losses always add up to the measured energy.

## Limits

- Wrong nameplate ratings make the performance ratio wrong by the same share.
- GHI is accepted when no module plane sensor exists, but the ratio is then biased for tilted or tracking plants.
- Curtailment is not separated. A power limit appears as downtime, weak devices or other losses.
- A slow sensor drift, seasonal shading or degradation can look like soiling. Inspect before you pay for cleaning.
- Weak devices and soiling are estimated separately and can overlap slightly.
