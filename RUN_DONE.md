# Daily Tower ranked runs

Starting December 9, 2026 UTC, each signed-in builder gets one run per edition of the shared tower. A run scores one point per consecutive placement and ends on its first miss, slip, or collapse. A later collapse can remove those blocks from the tower while leaving the score earned by placing them. A run starts counting toward the daily streak on its first resolved drop, including a zero-score run. Builders who leave can resume with the same next piece before midnight UTC. At midnight an unfinished run closes without a finished score on the leaderboard.

Each request carries an aim and a zero-based drop index. The server seeds the piece from the edition date, Reddit user ID, and index, then resolves the drop against the current shared tower and daily weather. An optimistic Redis transaction commits tower changes, the run, the response for that index, and any streak or leaderboard update. Other builders' drops can interleave. A replay returns the saved response, including the original animation state. New indices are rejected after the run ends. The splash and receipt show the top three finished runs and the signed-in builder's rank. Equal scores are ordered by the ending drop's commit order.

The crane resumes automatically after a successful placement and follows the crown. The current run count and the next piece stay visible while aiming. A failed block gets its fall animation before the receipt. Reduced motion removes the camera easing and the shake. The receipt includes the score, rank, streak, milestones earned during the run, and gold if the builder currently holds it. The share starts with “I stacked N blocks on today's tower 🏗️” and keeps drop positions and fallen builders private.

December 8, 2026 UTC and earlier retain one ranked drop, their original piece assignment and bracket, and their original API and Redis shapes. Warm-up remains a standalone client-side drop on a fresh foundation using the day's shapes and weather.

## Simulation

Run `node scripts/simulate-runs.mjs` with Node 24. Add `--old-bracket` to compare the same run model using the old bracket. The simulation covers December 9, 2026 through January 5, 2027, with four towers for each date and traffic level. Each tower serves 10, 20, 30, or 40 builders. Up to four builders take turns dropping until all finish, then the next group starts. Each aims at the release bracket center, accounting for wind. When there is no safe bracket, they aim at the crown corrected for wind. Aim errors are independent normal draws with an 8 dm standard deviation, rounded to the crane's integer positions and clamped to its travel. Both simulations use the same seeded error sequence for each builder.

| Weather | Finished runs | Median with old bracket | Median | 75th percentile | 90th percentile | Longest |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Calm | 6,400 | 4 | 3 | 6 | 11 | 43 |
| Wind | 1,600 | 7 | 4 | 8 | 13 | 43 |
| Ice | 1,600 | 4 | 4 | 7 | 13 | 43 |
| Quake | 1,600 | 2 | 2 | 5 | 8 | 23 |
| All | 11,200 | 4 | 3 | 6 | 11 | 43 |

With the old bracket, the 99th percentile was 31 blocks and the longest run was 69. The tuned curve brings those figures to 23 and 43. The ordinary height trim applies through the first 15 m built above the foundation. Above that, the trim grows twice as fast and the target's width floor drops by 1 dm per additional 5.5 m, down to 18 dm. A physically safe window narrower than the floor is used at its existing width. The weather rules stay the same for every drop. Quake remains the shortest weather day in the simulation, with the middle half of runs landing 1–5 blocks. Wind and ice each have a median of four.

| Builders | Towers | Median peak | 90th-percentile peak | Treetops 15 m | Rooftops 40 m | Clouds 80 m | Stratosphere 150 m |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 112 | 46.8 m | 90.8 m | 112 | 71 | 17 | 0 |
| 20 | 112 | 63.5 m | 111.5 m | 112 | 99 | 35 | 0 |
| 30 | 112 | 78.3 m | 145.9 m | 112 | 108 | 54 | 10 |
| 40 | 112 | 91.6 m | 156.2 m | 112 | 105 | 69 | 17 |

Milestone columns count towers that crossed each threshold at any point in the day. Stratosphere was reached on 15% of 40-builder towers. The first crossing records credit even if a later collapse drops the tower below that height.

## Verification

`npm test` passes all 47 tests, including the December 8 response and Redis regression, interleaving and retries, each run-ending outcome, leaderboard ties, and share text. Local Chromium fixtures covered the 320 × 180 splash, continuing and resuming a run, the ending drop with reduced motion, the receipt, and the build log.
