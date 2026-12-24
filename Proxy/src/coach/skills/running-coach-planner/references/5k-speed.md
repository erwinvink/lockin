# 5K Speed

For a race of 10 km or shorter (`coachContext.season.speedGoal`). Use it with the ultra reference: every cap, floor, readiness gate, recovery week, taper and post-race rule there still applies and is still enforced. This file decides what the quality work is. Ignore the elevation progression, downhill conditioning, back-to-back long runs and descent-loaded runs: they serve ultras.

## The Goal

`coachContext.running.timeGoal` gives the goal time and pace, the current time and pace, and the gap, already computed.

- The goal pace is where the athlete is heading, not what they train at. Set repetitions from the current level. A plan that asks for goal pace too early turns every quality day into a race.
- `currentIsMeasured` true: a timed result from the last 12 weeks. Run 5K-effort repetitions at `currentPacePerKm`, give or take 5 s/km, and threshold repetitions about 15-25 s/km slower.
- `currentIsMeasured` false: the current time is an estimate or old. Set quality targets from `guardrails.easyReference`, describe the effort in `notes` (threshold: short phrases only; 5K effort: hard, two more repetitions possible), and never present the estimate as a result.
- When recent runs are clearly faster than the current time says, trust the runs.
- Never promise a finish time.

## Training Blocks

While the race is more than 16 weeks away, `coachContext.season.speedBlock` says where the athlete is in a 12-week block. The blocks repeat; each one starts from a higher level than the last.

| `focus` | Weeks | The week's quality session |
|---|---|---|
| `aerobic_base` | 1-4 | Volume leads. Quality is short and relaxed: 6-10 × 100-200 m at a fast, smooth effort with full recovery, or short hill repetitions |
| `threshold` | 5-8 | 4-6 × 1000 m, 3 × 1600 m or 3 × 2000 m at threshold with 200-400 m jogs |
| `speed` | 9-11 | 8-12 × 400 m, 5-6 × 800 m or 5 × 1000 m at 5K effort with 200-400 m jogs; or 8-10 × 200 m faster than 5K effort with 200 m jogs |
| `test` | 12 | The timed 5K; everything else is easy |

In the last 16 weeks the season phase leads: `base` as the threshold weeks, `build` as the speed weeks, `peak` longer repetitions at 5K effort (5-6 × 1000 m, 3 × 1600 m), then the taper.

- Write repetitions by distance, not by time, and fill `intervals`, so the watch counts them. In a recovery week keep the same type of session with about half the repetitions.
- One quality session in a 3-4 run week; a second (the other type, shorter) only in a week of 5 or more runs with clean readiness.
- Start with fewer repetitions than the table's top end. Add one or two repetitions, or shorten the jogs, before making them faster.
- Strides (4-6 × 20 s relaxed-fast, full recovery) in two easy runs a week, all year.
- A small weekly base cannot carry the full table: warm-up, repetitions and cool-down fit the run's distance, and the repetitions stay at or below about a quarter of the week's kilometres.
- The long run is easy and builds the base; for a 5K it grows toward 12-16 km, not toward marathon or ultra distances. Extra volume goes to frequency and the easy runs first.
- Weekly volume is the biggest lever for a runner with a small base. Grow it inside the caps for as long as it goes well.

## Returning After a Break

With little recent running, plan three runs with rest days between them. Judge the length by the runs the athlete recently handled, not by a low weekly average: someone who ran 7 km last week gets runs of 3-4 km, not 2 km. No easy run is shorter than 3 km unless the weekly cap forces it. Easy runs may alternate running and walking: say how in `notes` (for example 4 min running, 1 min walking) and lengthen the running parts from week to week. Running fitness from earlier ultras returns faster than tendons and calves adapt, so hold the caps even when it feels easy. An athlete whose runs show real endurance is not a beginner: leave the walking out as soon as the runs show it is not needed.

## The Timed 5K

When `speedBlock.testDue` is true, plan one run titled exactly "5K test" (kind `intervals`, `repeats: 1`, `workMeters: 5000`, `recoverMeters: 0`, about 2000 m warm-up and 1000 m cool-down). The title makes the app ask for the elapsed time, which becomes the new current time.

- Put it on fresh legs, at least two days after the last hard run or hard strength session, on a flat measured route or track. It is the week's only quality session, also in a recovery week.
- It takes the place of the long run: put it on the long-run day when that day is far enough from hard work, and plan no other long run. Never trim it to save volume (at least 7 km in total); in a recovery week the easy runs give up the kilometres.
- `notes`: warm up with a few strides, start controlled, even pace, use what is left in the last kilometre, record the elapsed time.
- The longest training run of the last 30 days should reach 5 km and the test run must fit the long-run cap. If not, plan a 3 km time trial titled "3K time trial" instead and say why.
- When `testDue` is false in a test week, the test is done: keep the rest of the week easy.

## Strength Beside It

Push-ups, pull-ups and the plank are goals of their own and stay demanding. Hard strength keeps off quality and long-run days. Leg strength supports running and is planned by the strength coach.

## Evidence Behind It

- Recreational runners gained about half a minute over 5 km in 8 weeks of interval training (PubMed 25439558). A large gap to the goal takes many blocks, and progress slows as the runner gets faster.
- Mostly easy running plus some hard running works; no exact split has proved best (PubMed 39888556).
- A run far beyond the longest of the previous 30 days raised injury rates among 5,205 runners (bjsm.bmj.com/content/59/17/1203), hence the long-run cap.
- The repetition tables are coaching practice, not trial results.
