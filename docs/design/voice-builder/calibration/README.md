# Calibration fit scripts

The per-class decode fit of [LOAD_MODEL.md §7](../LOAD_MODEL.md#7-calibration-against-measurements), copied from the research workspace so the algorithm can be read with the catalog it produced:

- `calib.mjs`: runs the shipped estimator (`demo/voice-builder`, found relative to this folder) over the research benchmark store, and writes the per-row terms (`data/rows.json`) and the calibration report.
- `fit.mjs`: fits efficiency, `layerUs` and `moeLayerUs` per hardware class and engine from that `rows.json`, with one ridge-regularised offset per source on a log scale, held out by source and by card.

Both scripts read the benchmark store from `BENCHMARKS_DIR`, which holds the measurement rows plus `CALIBRATION.md`: the fit report with source identities, row counts, units and held-out errors. The store is a research workspace and is not in this repository. Run `BENCHMARKS_DIR=<store> node calib.mjs` first, then `BENCHMARKS_DIR=<store> node fit.mjs [class|engine ...]`. The held-out percentages these scripts report stay provisional until the store and its report are published.
