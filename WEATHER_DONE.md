# Daily Tower weather, gold, and milestones

December 9, 2026 UTC is the cutoff for daily weather. The server derives conditions from the post date and returns the authoritative landing position, outcome, and quake cue. Wind moves the contact point 0.5–0.8 m and the crane projects that drift marker. Ice raises the support margin on the new joint from 1 to 4 dm. A quake raises it to 2.5 dm across the tower on impact. Reduced motion shows the quake label and highlight. Warm-up uses the post’s conditions on a fresh foundation.

The regression test matches 480 piece assignments, brackets, and full drop results from `2b7951d`, including December 8. An endpoint test also checks December 8’s tower state, preview, and shared receipt.

The gold crown ranks surviving blocks by their exact bracket-center offset as a percentage of the half-bracket width. The displayed grade still rounds the percentage up. Earlier drops win exact ties. The current holder commits in the same Redis transaction as the drop and is read when sharing the receipt.

Treetops (10 m), Rooftops (25 m), Clouds (50 m), and Stratosphere (75 m) mark the tower’s progress. Each first crossing changes the backdrop above that height, records who crossed it in the recent build log, and appears on the builder’s receipt. The highest badge persists through collapses. Gold and milestones use the same December 9 UTC cutoff as weather.

## 28-day simulation

December 8, 2026 through January 4, 2027. Both versions used the shape-set notes’ method of 384 drops per date, split into 16 towers of 24 drops. Each aim targeted the release bracket’s center, or the crown corrected for wind when no bracket was available. The same `t2_builder_0` through `t2_builder_383` IDs and normally distributed 8 dm aim errors were used in both runs. The errors came from Box–Muller draws with a 32-bit LCG seeded by `0xdec82026 + day offset` (multiplier 1664525, increment 1013904223). Net gain includes collapse losses. December 8 is part of the Tuesday aggregate and retains its original physics.

| UTC weekday | Weather | Baseline land | Weather land | Baseline m/drop | Weather m/drop | Baseline topple | Weather topple |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Monday | Calm | 93.0% | 93.0% | +1.015 | +1.015 | 3.3% | 3.3% |
| Tuesday | Wind | 94.2% | 94.2% | +1.079 | +1.079 | 1.6% | 1.6% |
| Wednesday | Calm | 91.0% | 91.0% | +0.747 | +0.747 | 5.5% | 5.5% |
| Thursday | Ice | 89.9% | 88.5% | +0.720 | +0.722 | 7.0% | 7.3% |
| Friday | Calm | 83.7% | 83.7% | +0.984 | +0.984 | 7.8% | 7.8% |
| Saturday | Quake | 83.9% | 80.1% | +0.901 | +0.811 | 8.4% | 11.0% |
| Sunday | Calm | 82.0% | 82.0% | +1.045 | +1.045 | 9.4% | 9.4% |

Across individual weather dates, the lowest land rates were 94.0% in wind, 84.1% on ice, and 78.4% in quakes. With the same daily drop count split into four 96-builder towers, they were 91.1%, 82.3%, and 75.0%. Every weather date gained height in both runs. The busiest test’s lowest daily net gains were +0.219 m/drop in wind, +0.135 on ice, and +0.316 in quakes.

Treetops was reached by builder 10 on 93.1% of the 24-builder towers and by builder 15 on 99.6%. Among the 112 towers with 96 builders, 111 reached 25 m, 75 reached 50 m, and 31 reached 75 m. Only nine reached 100 m, so Stratosphere starts at 75 m.

## Verification

The three commits passed `npm test` with 33, 37, and 41 tests respectively. Chromium fixtures covered the inline splash down to 320 × 180, the crane and Warm-up, the reduced-motion quake label, and the receipt and tour.

`git log --oneline -4` lists these commits, with `HEAD` standing for the commit containing this summary.

```text
HEAD    feat: add tower milestones
35587a7 feat: add the golden block
f44b8f3 feat: add daily weather
2b7951d feat: add daily shape sets
```

Final `npm test` excerpt

```text
> npm run test:types && npm run lint && npm run test:unit && npm run build
> tsc --build
Checked 38 files. No fixes applied.
ℹ tests 41
ℹ pass 41
ℹ fail 0
> npm run build:client -- --metafile=dist/client.meta.json --minify && npm run build:server -- --metafile=dist/server.meta.json --minify
```
