# make-fun-stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/DullVentura/make-fun-stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/DullVentura/make-fun-stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Equal-weight constant-mix trading bot for four tokenized US stocks/ETFs (NVDAX, QQQX, SPYX, TSLAX) on Solana, racing live for 24 hours. It stays ~100% invested at equal weight, rebalances every 20 one-minute bars, and flattens on a 10% drawdown.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout (one JSON line per batch, one reply per batch). Local grade with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process
```

Dev window (kit): net PnL +$2.05, 30 trades, max drawdown 1.47%, guardrails met. House baselines on the same window: buy-and-hold +$1.96, momentum -$36.40, ema-cross -$64.77, rsi-bollinger -$31.87, adx-momentum -$54.51.

---

<sub>Entered on [make.fun](https://make.fun/?ref=39p607f8&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
