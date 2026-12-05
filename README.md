# Undervisited Radar

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/YTXOXTY/undervisited-radar/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/YTXOXTY/undervisited-radar/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

A forecaster that reads one snapshot of Roblox game records and ranks the games
under 25,000 visits most likely to pass 100,000 visits within the next 30 days.

## How it works

- **Growth projection.** Each eligible game gets a projected 30-day visit total.
  Its future daily growth rate is calibrated from the log-linear growth rate of
  its post-release daily visits (winsorized so a one-day spike cannot dominate):
  future rate ≈ −0.001 + 0.5 × snapshot rate. Short histories are shrunk toward
  zero, because a 4-day launch ramp is not as trustworthy as a 14-day trend.
- **Spike filter.** A game whose biggest recent day is more than 3.5× the median
  of its last 7 days — a one-day spike that fades — is excluded; in the practice
  data no such game ever broke out.
- **Week kind from platform drift.** The platform-wide drift (total daily
  visits, last 3 days vs first 3 days, all games and established games averaged)
  tells whether the week is quiet, normal, viral, or a no-breakout week. On a
  no-breakout week the answer is the empty list — the only passing answer
  there — and pick counts are capped per kind, since the NDCG denominator grows
  with the list once it exceeds the breakout count.
- **Young launches.** Games with 3 or fewer days of history carry no usable
  growth rate, but in viral weeks the ones with a moderate first-day level, a
  decent favorites share, and a long session break out often enough to fill the
  last slots.

The model was fitted and tuned on the 12 public practice snapshots and passes
all 13 public examples at their dev bars (12/12 practice at ≥ 0.4, ex1 at 1.0).

## Run

Requires Node.js 22 or later (standard library only, no dependencies).

```sh
# explicit paths
node main.ts <snapshot.json> <answer.json>

# grader mode: read the single *.in file under /input,
# write /output/<same id>.out (creating /output if needed)
node main.ts
```

The answer is JSON: `{"ranked": ["g123", "g45", ...]}`, at most 10 ids, each an
eligible game in the snapshot, likeliest first — or `{"ranked": []}` when
nothing looks like a breakout. The program is deterministic: two runs on the
same input write identical bytes.
