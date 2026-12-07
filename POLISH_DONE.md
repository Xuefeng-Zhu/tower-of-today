# Daily Tower shape sets

Starting December 8, 2026 UTC, each post deals pieces from its seeded set of two or three shapes. Tee, Hook, and Sliver join the rotation as the week gets harder. The inline post and receipt name the set, and Warm-up draws from that post's set. December 7 and earlier retain their v1 pieces and seeds. A comparison against the previous source matched 7,320 legacy assignments, brackets, and drop resolutions.

`npm test` passed all 27 tests, lint, type checks, and builds. Local Chromium checks with a fixture covered the inline preview and all three shapes in Warm-up, ranked drops, receipts, and the tour.

## 28-day simulation

December 8, 2026 through January 4, 2027. Each version ran 384 drops per date across 16 towers of 24 drops each. Both used the same builder IDs and aim errors. Aim targeted the bracket center, or the crown if no bracket was available, with normally distributed error of 8 dm standard deviation. That is about 55 ms of timing error at the middle of the swing. The simulation uses each version's actual pieces and physics. Net gain includes height lost to collapses.

| Weekday | v1 land rate | Daily set land rate | v1 net gain (m/drop) | Daily set net gain (m/drop) | v1 topple rate | Daily set topple rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Monday | 90.7% | 93.0% | +0.879 | +1.044 | 4.4% | 2.7% |
| Tuesday | 90.2% | 92.5% | +0.928 | +1.047 | 4.0% | 2.5% |
| Wednesday | 91.3% | 90.3% | +0.937 | +0.841 | 3.7% | 4.5% |
| Thursday | 90.6% | 89.3% | +0.909 | +0.770 | 4.3% | 6.7% |
| Friday | 89.7% | 86.1% | +0.870 | +0.994 | 4.6% | 6.4% |
| Saturday | 90.0% | 83.5% | +0.762 | +0.915 | 5.0% | 8.9% |
| Sunday | 91.4% | 81.4% | +0.931 | +1.022 | 4.0% | 9.6% |

All seven weekdays also gained height when the same 384 daily drops were spread across four towers of 96 drops. In that run, Sunday landed 77.7% of drops, toppled on 12.0%, and gained 41.41 m per tower on average.
