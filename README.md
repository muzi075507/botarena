# BOTARENA — Replayable Sealed-Bid Bot Duels

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/muzi075507/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/muzi075507/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Autonomous bot strategies duel over **sealed-bid delivery orders**: watch a
duel live, replay a loss order by order, and compare two versions of your
own bot on identical tasks. Same seed + same bots ⇒ exactly the same duel
log, hash and all.

## The discipline

- A duel has exactly **30 delivery orders** — size 1–5 capacity units,
  price ceiling 8–28 points, cost 3 points per unit.
- Each bot starts each playing with **24 capacity units**.
- Every order, both bots see the size, the ceiling and their own remaining
  capacity, then submit one hidden integer bid — or pass.
- A bid is valid only above cost, at or below the ceiling, with enough
  capacity left. **Lowest valid bid wins**; equal bids go to **Seat A**
  (fixed priority, shown in the UI and called out in the log).
- The winner spends the capacity and earns `bid − cost`.
- The same order sequence is played **twice with seats swapped**; higher
  total score wins, equal totals draw. No valid bid ⇒ nobody takes it.

## Screens

1. **⚔ Arena** — pick Bot X, Bot Y and a seed; play / pause / step forward
   and back through all 60 orders (both playings) in a warehouse arena:
   conveyor of upcoming crates, delivery robots flipping open their sealed
   bid paddles, a price ladder (cost → bids → ceiling, winner ringed),
   strategy meters, capacity and running score, seed + log hash, a
   **momentum chart** (momentum = running total points after each order,
   plus 60-order ownership dots), a **Monte Carlo win projection**
   (120 resampled futures from the current step — projection only, the
   seeded duel stays exact), and a **what-if margin ladder** on every
   order: how much higher the winner could have bid and still won, and
   what the loser needed. The ladder is seat-aware: Seat A wins ties, so
   an A winner may match the loser's bid, while a B winner must stay one
   point below it; thresholds are capped by the ceiling, floored by cost,
   and void when capacity < size.
2. **↺ Replay** — open any finished duel from its seed, scrub the timeline,
   jump by highlight chapters (biggest haul, tie-break, lead change,
   comeback trail, seat swap, final order), and read play-by-play commentary
   on why every order was won or lost. Seed and log hash in large type.
3. **🏆 Leaderboard** — round-robin of all sixteen built-in bots (each
   pair × 3 seeds = 360 duels, both seat orders inside every duel):
   **Elo ratings** (start 1500, K=24, computed from those 360 duels —
   45 per bot) with rating-path sparklines, last-5 **form chips**, W–D–L,
   league points (3/1) with bars, average score, and a head-to-head
   **win matrix** (cell = duels the row bot won against the column bot,
   of 3 seeds; draws count for neither).
4. **⚖ Compare** — version X vs version Y against the same three opponents
   on the same five seeds (15 duels per version, 30 duels / 900 orders,
   identical order sequences): totals with bars, difference, gained/lost
   order counts, and every order whose result changed, with its point
   swing. Default pairing: TAKTIK v2 beats TAKTIK by exactly 400 points
   on that sample.
5. **</> Developer** — the bot interface, three one-click starter templates
   (margin / adaptive / seeded-random) with copy button, friendly dry-run
   validation when you register a bot live, JSON export / import of a
   full duel log (hash-verified on import), and a one-click **reproducible
   pack** download (seed + bots + log + hash in a single JSON file).

Built-in bots — sixteen, all deterministic, each with
attack/margin/patience meters, pricing as a share of the ceiling behind a
profit-density floor (capacity is the scarce currency; trap orders with
ceiling ≤ cost are always passed): **SPRINT** (volume), **MARGE** (highest
ask), **TAKTIK** + **TAKTIK v2** (adaptive), **ZUFALL-FIX** (seeded
wildcard), **GUARDIAN** (capacity saver), **SNIPER** (high-ceiling),
**EVA** (expected-value), **CLOSER** (late-game spender), **PENNY**
(small-crate scalper), **GUARD** (Margin Guard), **RAIDER** (Lowball
Raider), **KEEPER** (Capacity Keeper, shadow-prices capacity), **READER**
(Rival Reader, models your bid ratio from revealed history), **SPRINTER**
(Endgame Sprinter), **HAWK** (Density Hawk).

## Determinism, exactly

Everything that decides a duel is a pure function of **seed + the two
bots**:

- Orders are generated from the seed alone (`generateOrders`); the same
  30-order sequence is played twice with seats swapped.
- Bots see only visible state and must derive any pseudo-randomness from
  `state.seed` — no `Math.random`, no `Date`, no network anywhere in the
  engine or the built-in roster.
- The duel log (orders, every bid, winner, reason, running scores) is
  hashed with a stable 12-hex digest shown on Arena and Replay. Same seed
  + same bots ⇒ byte-identical log and hash, on any machine.
- **Verify it yourself:** export the reproducible pack (Arena duel-log
  card or Developer screen), re-import it — the hash is checked on
  import — or recompute the duel from the pack's seed + bot ids and
  compare hashes. Tampering with any bid breaks the hash.
- The Monte Carlo win projection is the one deliberately non-exact
  display: it resamples the orders still to come (seat swap preserved)
  over 120 futures to estimate win probability. It is labelled
  "projection only", seeded from duel seed + step so it is itself
  reproducible, and it never feeds back into the duel or its hash.

## Open it

Serve `game/` with any static server and open `index.html` in desktop
Chrome (ES modules need http, not file://):

```sh
npx serve game        # or: python3 -m http.server -d game
```

No build step, no network requests. AI-generated warehouse/robot art
ships as local files under `game/assets/`; delete them and the
hand-drawn arena and glyph avatars render instead. Keyboard:
**Space** play/pause, **←/→** step.

## Bot interface

A bot is a JavaScript function receiving only the visible state:

```js
function myBot(state) {
  // state.seed, state.playing (1|2), state.seat ('A'|'B')
  // state.orderIndex 0..29, state.ordersLeft
  // state.order = { size, ceiling, cost }
  // state.own   = { capacity, score, ordersWon }
  // state.history = past orders, bids revealed:
  //   [{ index, size, ceiling, myBid, oppBid, winner }]
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size) return null;  // pass
  return cost + 2;                              // valid iff cost < bid ≤ ceiling
}
```

Add a bot permanently in `game/src/bot-interface.js` (export the function,
add an entry to `BUILT_IN_BOTS`), or paste it into the Developer screen to
try it live. Never use `Math.random` — derive randomness from `state.seed`
(see `zufallFixBot`) so replays stay exact.

## Layout

- `game/src/bot-interface.js` — bot contract + the sixteen built-in bots
- `game/src/duel-engine.js` — orders, duel, log hash, league, comparison,
  JSON export/import
- `game/src/app.js` — the five screens, canvas arena, playback controls
- `game/assets/` — local AI art (`arena-bg.jpg`, `robot-x.jpg`,
  `robot-y.jpg`, `robot-hero.jpg`, `auction-bg.jpg`, `crate.jpg`,
  `bid-paddle.png`; absent = hand-drawn fallback)
- `main.ts` — stages `game/` + `screenshots/` and writes `dossier.json`

MIT licensed. Built for the make.fun BotArena bounty:
https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b
