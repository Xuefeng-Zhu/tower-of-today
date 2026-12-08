# Daily Tower

One Reddit post holds one community tower for one UTC day. Starting December 9, 2026 UTC, each signed-in builder gets one ranked run. Start the crane and release when the pointer reaches the green bracket. Keep stacking until a block misses, slips, or topples part of the tower. Your score is the number of blocks you landed before that fall, including any of your blocks that fell later. A first-drop miss scores zero and counts toward your streak. The December 8, 2026 edition and earlier editions use one ranked drop.

After each landing, the crane follows the top and shows your current score and next piece. You can leave and resume your run before midnight UTC. The post and receipt show the three highest finished runs and your own rank. Higher scores come first, with ties going to the builder who finished first. An unfinished run counts toward your streak when you make the first drop.

Starting December 8, 2026 UTC, each tower deals pieces from a daily set of two or three shapes. Monday starts with steady pieces, and the sets get trickier toward Sunday. Select **Warm-up** to try pieces from that day's set on a fresh foundation without using your ranked attempt.

Starting December 9, 2026 UTC, the post also shows its daily weather. On Tuesday, lead against the wind using the direction and drift distance on the crane screen. On Thursday, ice makes off-center blocks more likely to slip. On Saturday, a quake shakes the tower after contact. Other days are calm. Warm-up uses the same weather, and ranked receipts and comments include it.

The surviving drop closest to the center of its bracket wears the gold crown. Earlier drops win ties. The crown moves when a builder beats that precision or when the leader falls and another block survives. The post names the current holder, and you can tap or hover over the crowned block in the tour to see their name.

Run-mode towers climb through Treetops (15 m), Rooftops (40 m), Clouds (80 m), and Stratosphere (150 m). The post and crane show how far there is to the next milestone. Each milestone adds a new backdrop tint above its height. The first builder to cross it gets credit on their receipt and in the build log. A collapse leaves the highest reached badge in place. [Run rules and simulation](RUN_DONE.md)

Select **Post to comments** on your receipt to share your score and streak without revealing the drop position or whose blocks fell. If Reddit declines permission or fails to post, the game copies the receipt or selects the text for manual copying. The speaker button remembers your preference in the browser, and the game respects reduced motion.

## Taking turns

In run-mode editions, select **Start crane** or **Resume crane** to take a turn. When the crane is free, you can aim right away. Otherwise the game lists the builders ahead of you. Each builder gets 10 seconds to drop. A successful drop puts you behind anyone already waiting. The first missed turn sends you to the back of the queue. After two consecutive timeouts, start the crane again to resume your run. Inactive builders expire from the queue.

While you wait, you can see the current builder swing and drop, and the aim bracket follows the shared tower. The post shows how many builders are currently taking turns. The game uses a per-post Devvit realtime channel and checks for updates about every two seconds if the connection is unavailable.

## Architecture

- `public/splash.html` is the inline post view. It fetches the height, builder count, and a small crown preview, then opens `public/game.html` in Devvit’s expanded mode on click.
- `src/client` contains the Canvas 2D renderer, crane timing, sound, tour, and receipt. It sends `{x, dropIndex, lease}` for a run drop and animates the returned outcome against the server’s pre-drop tower. Older editions send `{x}`.
- `src/shared/tower.ts` computes piece geometry, contact, stability, and collapses in decimeters. The UTC date, Reddit user ID, and run drop index seed each piece. The date also sets the blue and slate tones of the two anchored foundation blocks.
- `src/server` uses the post and user supplied by Reddit and resolves each drop against the current tower. If another drop commits first, it rereads the tower and checks the turn again. The tower, four-entry build log, run progress, saved drop response, crane handoff, and any streak or leaderboard update commit together. Repeating an index returns the saved response. Past posts remain available to tour.
- The midnight job, install trigger, and **Open today’s Daily Tower** moderator action all use the same publication routine. Editions start at 1 and advance with UTC calendar days. A Redis lease coordinates creation, and a retry checks for a recent post with the expected title and post data if the prior publish stalled. [Devvit scheduler](https://developers.reddit.com/docs/capabilities/server/scheduler) · [Custom posts](https://developers.reddit.com/docs/capabilities/creating_custom_post)

## Redis keys

Keys are scoped to the subreddit installation.

| Key | Value |
| --- | --- |
| `tower:{postId}:date` | The post’s immutable UTC date in `YYYY-MM-DD` format |
| `tower:{postId}:blocks` | Surviving blocks, height, builder and failed-drop counts, current gold holder, highest milestone reached, and the recent build log |
| `played:{postId}:{userId}` | The builder’s ranked receipt in one-drop editions |
| `run:{postId}:{userId}` | The active or ended run, score, next index, streak, and earned milestones |
| `run:{postId}:{userId}:drop:{index}` | The saved response for one run drop |
| `tower:{postId}:runs` | Finished runs, ordered by score and finish order |
| `tower:{postId}:crane` | Current lease, FIFO queue, presence deadlines, timeout counts, and the last live drop |
| `streak:{userId}` | The builder’s last played UTC date and consecutive-day count |
| `shared:{postId}:{userId}` | A short-lived comment claim or a completed share |
| `tower:post:{date}` | Publication in progress, or the resulting post ID and URL |
| `tower:publish-lock:{date}` | Short-lived lease for coordinating publication |
| `tower:first-date` | First UTC edition date for this installation |

## Develop and playtest

Use Node 24 and Devvit CLI 0.15.6. In the provided workspace, run `export PATH=/workspace/tools/node24/bin:$PATH` first.

```sh
npm install
npm test
```

`npm test` runs type checking, lint, the Node unit tests, and both esbuild bundles. The tests run locally with simulated Devvit context, Reddit API, and Redis transactions.

With a Reddit developer account and a test subreddit you moderate, run the following commands.

```sh
npx devvit login
npm run dev -- r/<sub>
```

`npm run dev` invokes `devvit playtest`. You can also run `npx devvit playtest r/<sub>` directly. The install trigger opens the first edition. If the app is already installed, use the subreddit moderator menu to create or open the current edition.

Test the inline preview, expanded game, a logged-out tour, and simultaneous drops from two accounts. For the comment flow, use the app owner during playtest. Reddit enables user-attributed comments for other users after app approval. [Devvit user actions](https://developers.reddit.com/docs/capabilities/server/userActions)
