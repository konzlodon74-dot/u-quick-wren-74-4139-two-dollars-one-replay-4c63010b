# Momentum Rotation Bot

A deterministic paper-trading bot for the make.fun replay bounty
[Two Dollars, One Replay: Paper Bots, Thirty Minutes](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b).

![bounty](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b.svg)
![rank](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/konzlodon74-dot/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/rank.svg)
![reward](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/konzlodon74-dot/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/reward.svg)

Strategy: buy a small fixed stake (0.06 SOL) on coins whose price is up at least 25% from
their first trade with buy volume dominating, at most 5 positions open, one buy per coin.
Exit at +45% take-profit, -28% stop-loss, after 5000 slots, or when a coin goes quiet.
Runs on Node 22 with the vendored agent-fun/replay/v2 shim; standard library only, no
network, no randomness.
