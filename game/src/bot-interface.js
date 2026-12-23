// Bot interface: a bot is a plain JavaScript function.
//   bid(visibleState) -> integer bid | null (pass)
// visibleState = {
//   seed, playing (1|2), orderIndex (0..29), ordersLeft, seat ('A'|'B'),
//   order: { size, ceiling, cost },          // cost = 3 * size
//   own:   { capacity, score, ordersWon },   // only your own state is visible
//   history: [{ index, size, ceiling, myBid, oppBid, winner }], // past orders
//            // of this playing, bids already revealed; winner 'me'|'opp'|null
// }
// A bid counts only when cost < bid <= ceiling and capacity >= size.
// Lowest valid bid wins; equal bids go to Seat A (fixed, shown in the UI).
// Determinism rule: never use Math.random or Date inside a bot — derive any
// pseudo-randomness from visibleState.seed, like Zufall-fix does.
//
// Roster note (v3): sixteen built-in bots. The original ten were retuned to
// price as a share of the ceiling with a profit-density floor (bidding
// cost+1 wins crates but earns almost nothing), and six strategy-pack bots
// joined them: Margin Guard, Lowball Raider, Capacity Keeper, Rival Reader,
// Endgame Sprinter and Density Hawk. The pack's Seeded Wildcard lives on as
// the retuned Zufall-fix. Every bot passes trap orders (ceiling <= cost).

export function seededRandom(seed, salt) {
  let h = (seed >>> 0) ^ Math.imul(salt + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const clampBid = (state, bid) => {
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size || ceiling <= cost) return null;
  const b = Math.round(bid);
  return b > cost && b <= ceiling ? b : null;
};

// Shared pricing: bid `factor` of the ceiling, but never below a
// profit-density floor of `density` points per capacity unit. If the order
// cannot pay that floor, pass — capacity is the scarce currency.
function priced(state, factor, density) {
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size || ceiling <= cost) return null;
  const floor = Math.ceil(size * (3 + density));
  if (floor > ceiling) return null;
  return Math.max(floor, Math.min(ceiling, Math.round(factor * ceiling)));
}

// Sprint — volume racer: deep discount, thin floor, bids on almost
// everything and fills its truck before the careful bots wake up.
export function sprintBot(state) {
  return priced(state, 0.66, 1.2);
}

// Marge — margin hunter: the highest ask on the roster (86% of ceiling,
// density floor 2.4). Retuned in v3: the old ceiling−2 ask won uncontested
// crates at huge margin while the field starved — now she fights for them.
export function margeBot(state) {
  return priced(state, 0.86, 2.4);
}

// Taktik v1 — adaptive: demands a bigger share of the headroom when
// capacity is scarce relative to the orders still coming.
export function taktikBot(state) {
  const { size, ceiling, cost } = state.order;
  const scarcity = state.own.capacity / Math.max(1, state.ordersLeft);
  if (size >= 4 && scarcity < 0.7) return null;
  const share = scarcity < 0.8 ? 0.58 : scarcity < 1.4 ? 0.45 : 0.32;
  return clampBid(state, cost + Math.max(2, Math.round((ceiling - cost) * share)));
}

// Taktik v2 — the tuned successor: v1's fixed scarcity tiers replaced by
// a continuous shadow price of capacity (like KEEPER, a shade greedier).
// On the Compare screen it beats v1 by ~400 pts on identical tasks.
export function taktikV2Bot(state) {
  const scarcity = (3 * state.ordersLeft) / Math.max(state.own.capacity, 1);
  const lambda = Math.max(0, Math.min(2.5, (scarcity - 1) * 0.9));
  return priced(state, 0.84 - 0.05 * lambda, 1.4 + lambda);
}

// Zufall-fix — seeded wildcard: factor and density jitter per order from
// the seed only, unpredictable to modelers yet bit-for-bit replayable.
export function zufallFixBot(state) {
  // Salt excludes `playing` so the swapped rematch jitters identically —
  // a mirror match then finishes exactly level, as the swap promises.
  const r1 = seededRandom(state.seed, state.orderIndex * 2);
  const r2 = seededRandom(state.seed, state.orderIndex * 2 + 1);
  return priced(state, 0.62 + 0.26 * r1, 1.3 + 1.4 * r2);
}

// Guardian — hoards capacity for rich profit-per-unit orders only.
export function guardianBot(state) {
  const { size, ceiling, cost } = state.order;
  if ((ceiling - cost) / size < 2.2) return null;
  return priced(state, 0.78, 1.8);
}

// Sniper — only high-ceiling, high-density crates are worth a bullet:
// ceiling >= 18 and profit density >= 1.4, then a firm 74% ask.
export function sniperBot(state) {
  const { size, ceiling } = state.order;
  if (ceiling < 18 || ceiling / size - 3 < 1.4) return null;
  return priced(state, 0.74, 1.6);
}

// Eva — expected-value pricer: a fixed share of the headroom, gated on
// profit per capacity unit.
export function evaBot(state) {
  const { size, ceiling, cost } = state.order;
  const headroom = ceiling - cost;
  if (headroom / size < 1.6) return null;
  return clampBid(state, cost + Math.max(2, Math.round(headroom * 0.55)));
}

// Closer — sleeps through the early orders unless they are rich, then
// spends everything in the final third before capacity strands.
export function closerBot(state) {
  const { ceiling, cost } = state.order;
  const rich = ceiling - cost >= 9;
  if (state.orderIndex < 18 && !rich) return null;
  if (state.orderIndex < 18) return priced(state, 0.80, 2.2);
  return priced(state, 0.66, 0.8);
}

// Penny — the small-crate scalper: size 1–2 only, so its capacity lasts
// all 30 orders and it is still bidding when rivals are full.
export function pennyBot(state) {
  if (state.order.size > 2) return null;
  return priced(state, 0.70, 1.0);
}

// --- strategy-pack bots -------------------------------------------------

// Margin Guard — profit per unit or nothing: density 2.7, 79% of ceiling.
export function marginGuardBot(state) {
  return priced(state, 0.79, 2.7);
}

// Lowball Raider — win the order, worry later: 68% of ceiling with a real
// density floor, fills the truck and starves rivals of volume.
export function lowballRaiderBot(state) {
  return priced(state, 0.68, 1.8);
}

// Capacity Keeper — shadow price of capacity: picky while orders are
// plentiful, permissive as unused space is about to expire worthless.
export function capacityKeeperBot(state) {
  const scarcity = (3 * state.ordersLeft) / Math.max(state.own.capacity, 1);
  const lambda = Math.max(0, Math.min(2.5, (scarcity - 1) * 0.9));
  return priced(state, 0.85 - 0.05 * lambda, 1.5 + lambda);
}

// Rival Reader — prices the opponent, not the order: median rival
// bid/ceiling ratio from revealed history, undercut by the minimum
// (0 from Seat A, where ties win; 1 from Seat B). Exploits shy rivals.
export function rivalReaderBot(state) {
  const ratios = [];
  let passes = 0;
  for (const h of state.history || []) {
    if (h.oppBid == null) passes++;
    else ratios.push(h.oppBid / h.ceiling);
  }
  let factor = 0.78;
  if (ratios.length) {
    ratios.sort((a, b) => a - b);
    factor = ratios[Math.floor(ratios.length / 2)];
  }
  if ((state.history || []).length >= 6 && passes / state.history.length > 0.4)
    factor = Math.max(factor, 0.9);
  const predicted = Math.round(factor * state.order.ceiling);
  const densityNow = state.order.ceiling / state.order.size - 3;
  const target = predicted - (state.seat === 'A' ? 0 : 1) - (densityNow > 2 ? 2 : 0);
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size || ceiling <= cost) return null;
  const floor = Math.ceil(size * 4.6);
  if (floor > ceiling) return null;
  return Math.max(floor, Math.min(ceiling, Math.round(Math.min(target, 0.84 * ceiling))));
}

// Endgame Sprinter — Margin-Guard picky for 20 orders, then the density
// floor collapses and it grabs everything profitable before time expires.
export function endgameSprinterBot(state) {
  const phase = state.orderIndex / 30;
  let density = phase < 0.66 ? 2.6 : Math.max(0.5, 2.6 - (phase - 0.66) * 6.2);
  if (state.own.capacity > 3 * state.ordersLeft) density *= 0.5;
  return priced(state, phase < 0.66 ? 0.80 : 0.68, density);
}

// Density Hawk — small boxes, big ceilings: only top-tier profit density,
// and the richer the order, the deeper the discount to secure it.
export function densityHawkBot(state) {
  const { size, ceiling } = state.order;
  const d = ceiling / size - 3;
  const idleLate = state.ordersLeft <= 5 && state.own.capacity >= size;
  if (d < 1.6 && !idleLate) return null;
  const factor = d >= 3 ? 0.66 : d >= 2 ? 0.72 : 0.78;
  return priced(state, factor, Math.min(2.2, 0.6 * Math.max(d, 0)));
}

// stats are display-only strategy meters (0–100): aggression = how low it
// bids to win, margin = profit demanded, patience = how often it passes.
export const BUILT_IN_BOTS = [
  { id: 'sprint', name: 'SPRINT', tag: 'Volume racer', color: '#22d3ee', glyph: 'S', bid: sprintBot,
    stats: { aggression: 98, margin: 18, patience: 5 },
    blurb: 'Deep discount, thin floor. Fills its truck first.' },
  { id: 'marge', name: 'MARGE', tag: 'Margin hunter', color: '#f472b6', glyph: 'M', bid: margeBot,
    stats: { aggression: 25, margin: 95, patience: 70 },
    blurb: 'Highest ask on the roster: 86% of ceiling, density 2.4.' },
  { id: 'taktik', name: 'TAKTIK', tag: 'Adaptive v1', color: '#facc15', glyph: 'T', bid: taktikBot,
    stats: { aggression: 62, margin: 55, patience: 35 },
    blurb: 'Share of headroom rises as capacity gets scarce.' },
  { id: 'taktik2', name: 'TAKTIK v2', tag: 'Adaptive v2', color: '#fb923c', glyph: 'T2', bid: taktikV2Bot,
    stats: { aggression: 70, margin: 55, patience: 38 },
    blurb: 'Shadow-prices capacity continuously; v1 tiers retired.' },
  { id: 'zufall', name: 'ZUFALL-FIX', tag: 'Seeded wildcard', color: '#a78bfa', glyph: 'Z', bid: zufallFixBot,
    stats: { aggression: 58, margin: 55, patience: 25 },
    blurb: 'Seeded jitter per order — unmodelable, perfectly replayable.' },
  { id: 'guardian', name: 'GUARDIAN', tag: 'Capacity saver', color: '#34d399', glyph: 'G', bid: guardianBot,
    stats: { aggression: 35, margin: 78, patience: 85 },
    blurb: 'Only rich profit-per-unit orders earn its capacity.' },
  { id: 'sniper', name: 'SNIPER', tag: 'High-ceiling sniper', color: '#f87171', glyph: '◎', bid: sniperBot,
    stats: { aggression: 82, margin: 38, patience: 65 },
    blurb: 'Only ceiling ≥18, density ≥1.4 crates earn a bullet.' },
  { id: 'eva', name: 'EVA', tag: 'Expected-value pricer', color: '#38bdf8', glyph: 'Σ', bid: evaBot,
    stats: { aggression: 55, margin: 62, patience: 48 },
    blurb: 'Asks 55% of the headroom, only if profit/unit ≥ 1.6.' },
  { id: 'closer', name: 'CLOSER', tag: 'Late-game spender', color: '#e879f9', glyph: '◷', bid: closerBot,
    stats: { aggression: 78, margin: 45, patience: 78 },
    blurb: 'Sleeps early unless rich, then spends it all late.' },
  { id: 'penny', name: 'PENNY', tag: 'Small-crate scalper', color: '#fbbf24', glyph: '¢', bid: pennyBot,
    stats: { aggression: 72, margin: 35, patience: 55 },
    blurb: 'Size 1–2 only; capacity lasts all 30 orders.' },
  { id: 'guard', name: 'GUARD', tag: 'Margin Guard', color: '#2dd4bf', glyph: '⛨', bid: marginGuardBot,
    stats: { aggression: 38, margin: 88, patience: 72 },
    blurb: 'Profit per unit or nothing: density 2.7, 79% of ceiling.' },
  { id: 'raider', name: 'RAIDER', tag: 'Lowball Raider', color: '#f43f5e', glyph: '⚔', bid: lowballRaiderBot,
    stats: { aggression: 88, margin: 42, patience: 12 },
    blurb: '68% of ceiling with a density floor. Fills the truck fast.' },
  { id: 'keeper', name: 'KEEPER', tag: 'Capacity Keeper', color: '#4ade80', glyph: '⚖', bid: capacityKeeperBot,
    stats: { aggression: 52, margin: 70, patience: 58 },
    blurb: 'Shadow-prices capacity: picky early, permissive late.' },
  { id: 'reader', name: 'READER', tag: 'Rival Reader', color: '#c084fc', glyph: '👁', bid: rivalReaderBot,
    stats: { aggression: 66, margin: 50, patience: 30 },
    blurb: 'Models your bid ratio from history, undercuts by the minimum.' },
  { id: 'sprinter', name: 'SPRINTER', tag: 'Endgame Sprinter', color: '#fda4af', glyph: '⏩', bid: endgameSprinterBot,
    stats: { aggression: 74, margin: 60, patience: 66 },
    blurb: 'Picky for 20 orders, then grabs everything profitable.' },
  { id: 'hawk', name: 'HAWK', tag: 'Density Hawk', color: '#fde047', glyph: '🦅', bid: densityHawkBot,
    stats: { aggression: 80, margin: 58, patience: 62 },
    blurb: 'Small boxes, big ceilings. Everything else is noise.' },
];

// Register a developer-supplied bot function (Developer screen).
export function makeCustomBot(name, bidFunction) {
  return { id: 'custom-' + name.toLowerCase().replace(/\W+/g, '-'), name: name.toUpperCase(),
    tag: 'Your bot', color: '#e2e8f0', glyph: '★', bid: bidFunction,
    blurb: 'Registered live from the Developer page.' };
}
