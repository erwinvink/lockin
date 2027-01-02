# 5K speed

For a race of 10 km or shorter (`season.speedGoal`).

## Goal pace and current pace

`coachContext.running.timeGoal` gives the goal, the current time and the gap. Goal pace is where the athlete is heading, not what they train at. Set repetitions from the current level:

- **Measured time** (`currentIsMeasured` true): 5K-effort repetitions at `currentPacePerKm`, give or take 5 s/km; threshold about 15-25 s/km slower.
- **Estimated or old time:** set targets from `easyReference` and describe the effort in `notes` (threshold: short phrases only; 5K effort: hard, with two more repetitions possible).
- **When recent runs are clearly faster than the current time,** trust the runs.

`timed5Ks` lists every timed 5K so far, the oldest first. It shows what each block brought; paces come from the current time, also when an older one was faster.

## The 12-week block

While the race is more than 16 weeks away, `season.speedBlock` says where the athlete is. Each block starts from a higher level than the last. When the half-year outline names the week's hard runs, start from those and use this table to adapt them.

| `focus` | Weeks | Quality session, to choose from and adapt |
|---|---|---|
| `aerobic_base` | 1-4 | Short and relaxed: 6-10 × 100-200 m fast and smooth with full recovery, or short hills. Volume leads |
| `threshold` | 5-8 | 4-6 × 1000 m, 3 × 1600 m or 3 × 2000 m at threshold, jogging 200-400 m |
| `speed` | 9-11 | 8-12 × 400 m, 5-6 × 800 m or 5 × 1000 m at 5K effort, jogging 200-400 m; or 8-10 × 200 m faster than 5K effort |
| `test` | 12 | The timed 5K; everything else easy |

In the last 16 weeks the season phase leads: `base` as threshold weeks, `build` as speed weeks, `peak` with longer repetitions at 5K effort, then the taper.

- Match the dose to the runner. In the first weeks back, take the low end or less. After about three steady weeks that were handled well, an experienced runner takes a dose from the middle of the range, and from the upper half once those sessions go well too. The repetitions stay at or below about a quarter of the week's kilometres.
- In the base and threshold weeks, prefer threshold to very fast running when both would fit. As the athlete gets back to a competitive level, shift some of it to 5K effort and faster.
- Add repetitions or shorten the jogs before running them faster. Look at what the last weeks held, so the sessions build on each other.
- In a recovery week, keep the type of session with about half the repetitions.
- For a runner with a small base, weekly volume is the biggest lever. Add it to the easy runs and the number of runs first; the long run grows toward 12-16 km, not further.

## Back after a break

Plan three runs, with rest days between them where the available days allow. Judge their length by the runs the athlete recently handled: someone who ran 7 km last week gets runs of 3-4 km, not 2 km, and none under 3 km unless the weekly limit forces it. Fitness from earlier years returns faster than tendons and calves adapt, so keep growth steady even when it feels easy. Walking breaks help a runner who cannot yet keep an easy pace (repetitions of `run`, with the walk as the jog); leave them out when the runs show they are not needed.

## The timed 5K

When `speedBlock.testDue` is true, plan one run titled exactly "5K test" on `speedBlock.testFromDayOffset` or a later day: kind `intervals`, with about 2000 m `warmup`, one `run` of 5000 m and 1000 m `cooldown`. The title makes the app ask for the elapsed time, which becomes the new current time.

It is due in week 12, and in week 4 as well while the current time is an estimate: threshold and speed work need a measured pace.

- Put it on fresh legs, with the two days before it without hard running or strength, on a flat measured route. It is the only quality session of its week, so the runs before it are easy.
- It replaces the long run, on the long-run day when that is far enough from hard work. Keep it at 7 km or more in total, also in a recovery week; the easy runs give up the kilometres.
- It is run on feel: the app and the watch show "Best effort" and leave out the `target` you fill in, so nothing you write points at a pace. `notes`: start controlled, run evenly, use what is left in the last kilometre, record the time.
- When the athlete has not run 5 km in the last 30 days, or the test does not fit the long-run limit, plan "3K time trial" instead and say why.
- After the test, or when it is set for today, keep the next two days and the rest of that training week easy (`speedBlock.reason` says so).

## Basis

Recreational runners took 38 seconds off their 5 km in 8 weeks with short fast intervals in two of three weekly runs (https://pubmed.ncbi.nlm.nih.gov/25439558/), so a large gap takes many blocks. Different ways to divide the hard running gave similar results; for aerobic capacity, recreational athletes may gain more when most of it is threshold, and competitive athletes when more of it is very fast (13 studies: https://pubmed.ncbi.nlm.nih.gov/39888556/). In non-elite runners, 5 km performance goes with aerobic capacity and threshold, and 10 km performance also with maximal strength (https://www.mdpi.com/2411-5142/11/1/124). The session table is coaching practice.
