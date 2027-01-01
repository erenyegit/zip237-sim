# zip237-sim

A simulator for Zcash's Network Sustainability Mechanism (NSM), as specified in [ZIP 237](https://zips.z.cash/zip-0237).

Since NU7, ZEC that leaves circulation is kept in the NSM balance. From block 8,939,664 (early 2031) that balance is slowly paid back to miners on top of the scheduled block subsidy. This tool runs that rule block by block, with exact zatoshi, for whatever removals you assume.

Website: https://nsm.cash

![Block subsidy, existing schedule and ZIP 237](out/zip-0237-block_subsidy.svg)

![NSM Value Balance over time](out/zip-0237-balance.svg)

## Generate the graphs

You need Node.js (tested with version 26). There is nothing to install.

```bash
node src/cli.js
```

This writes the two graphs above and a summary per halving period to `out/`. By default it assumes 100 ZEC per day removed from NU7 activation, until 2080.

| Option | Meaning |
|---|---|
| `--removal-per-day ZEC` | flat amount removed per day, from NU7 (default 100) |
| `--fees-per-day ZEC` | transaction fees per day, 60% goes to the NSM (ZIP 235) |
| `--burn-per-day ZEC` | voluntary removals per day, from NU8 (ZIP 233) |
| `--event HEIGHT:ZEC` | one-time removal at a block, can be repeated |
| `--end-year YEAR` | last year to simulate (default 2080) |
| `--out DIR` | output folder (default `out`) |

For example, 2 ZEC a day in fees plus the 50,000 ZEC removal from ZIP 1018:

```bash
node src/cli.js --removal-per-day 0 --fees-per-day 2 --event 3788714:50000 --out my-run
```

## Run the website locally

```bash
python3 -m http.server 8237
```

Then open http://127.0.0.1:8237. The page loads its font from Google Fonts, and asks Blockchair (or ZecBlock, if Blockchair does not answer) for chain data only when you choose to start from today's chain.

## How it is checked

```bash
npm test
node tools/parity.js parity-data/zebra.csv
```

- The tests compare the engine with values stated in ZIP 237 and ZIP 259.
- The second command compares it with 61,776 values dumped from Zebra's own subsidy code, commit 6321853. There are no differences. The program that made the dump is in `parity/`.

## Limits

- Future dates assume exactly 25 seconds per block.
- Removal rates are assumptions, not forecasts.
- The graphs cover Mainnet only.

This is an independent project, not affiliated with Shielded Labs or the Zcash Foundation. It was inspired by zooko's [Issuance Simulator](https://zooko.github.io/zcash-network-sustainability-simulator/).

## License

[MIT](LICENSE)
