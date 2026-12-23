// Duel engine — sealed-bid delivery orders, exactly as briefed.
// 30 orders · size 1–5 · ceiling 8–28 · cost 3/unit · 24 capacity per bot
// per playing · lowest valid bid wins · ties to Seat A (fixed priority) ·
// the same order sequence is played twice with seats swapped.

import { seededRandom } from './bot-interface.js';

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const TIE_PRIORITY = 'Seat A';

export function generateOrders(seed) {
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = 1 + Math.floor(seededRandom(seed, i * 7 + 1) * 5);
    const ceiling = 8 + Math.floor(seededRandom(seed, i * 7 + 2) * 21); // 8..28
    orders.push({ index: i, size, ceiling, cost: size * COST_PER_UNIT });
  }
  return orders;
}

function validBid(raw, order, capacity) {
  if (raw === null || raw === undefined) return null;
  const bid = Math.round(raw);
  if (!Number.isFinite(bid)) return null;
  if (bid <= order.cost || bid > order.ceiling || capacity < order.size) return null;
  return bid;
}

// One playing: seatA/seatB are bot objects; returns per-order records.
export function playHalf(seed, orders, seatA, seatB, playing) {
  const state = {
    A: { capacity: START_CAPACITY, score: 0, ordersWon: 0 },
    B: { capacity: START_CAPACITY, score: 0, ordersWon: 0 },
  };
  const records = [];
  for (const order of orders) {
    // Visible state: the current order, your own capacity/score, your seat,
    // and the already-revealed bids of past orders in this playing (the
    // opponent's current bid stays sealed). Records/hash are unaffected.
    const view = (own, seat) => ({
      seed, playing, orderIndex: order.index,
      ordersLeft: ORDERS_PER_DUEL - order.index, seat,
      order: { size: order.size, ceiling: order.ceiling, cost: order.cost },
      own: { capacity: own.capacity, score: own.score, ordersWon: own.ordersWon },
      history: records.map(r => ({
        index: r.index, size: r.size, ceiling: r.ceiling,
        myBid: seat === 'A' ? r.bidA : r.bidB,
        oppBid: seat === 'A' ? r.bidB : r.bidA,
        winner: r.winner === null ? null : r.winner === seat ? 'me' : 'opp',
      })),
    });
    const rawA = seatA.bid(view(state.A, 'A'));
    const rawB = seatB.bid(view(state.B, 'B'));
    const bidA = validBid(rawA, order, state.A.capacity);
    const bidB = validBid(rawB, order, state.B.capacity);
    let winner = null, reason;
    if (bidA !== null && bidB !== null) {
      if (bidA < bidB) { winner = 'A'; reason = `lowest bid ${bidA} < ${bidB}`; }
      else if (bidB < bidA) { winner = 'B'; reason = `lowest bid ${bidB} < ${bidA}`; }
      else { winner = 'A'; reason = `tie at ${bidA} — ${TIE_PRIORITY} priority`; }
    } else if (bidA !== null) { winner = 'A'; reason = 'only valid bid'; }
    else if (bidB !== null) { winner = 'B'; reason = 'only valid bid'; }
    else reason = order.ceiling <= order.cost
      ? `no valid bid possible (ceiling ${order.ceiling} ≤ cost ${order.cost})`
      : 'both passed / no valid bid';
    let profit = 0;
    if (winner) {
      const winBid = winner === 'A' ? bidA : bidB;
      profit = winBid - order.cost;
      state[winner].capacity -= order.size;
      state[winner].score += profit;
      state[winner].ordersWon += 1;
    }
    records.push({
      playing, index: order.index, size: order.size, ceiling: order.ceiling,
      cost: order.cost, bidA, bidB, winner, profit, reason,
      capA: state.A.capacity, capB: state.B.capacity,
      scoreA: state.A.score, scoreB: state.B.score,
    });
  }
  return { records, final: state };
}

// Full duel: same orders twice, seats swapped. Totals decide.
export function runDuel(seed, botX, botY) {
  const orders = generateOrders(seed);
  const half1 = playHalf(seed, orders, botX, botY, 1); // X in Seat A
  const half2 = playHalf(seed, orders, botY, botX, 2); // Y in Seat A
  const totalX = half1.final.A.score + half2.final.B.score;
  const totalY = half1.final.B.score + half2.final.A.score;
  const log = {
    seed, botX: botX.id, botY: botY.id, tiePriority: TIE_PRIORITY,
    orders, half1: half1.records, half2: half2.records, totalX, totalY,
    winner: totalX > totalY ? botX.id : totalY > totalX ? botY.id : 'draw',
  };
  log.hash = hashDuelLog(log);
  return log;
}

// Short stable hash of the whole duel log (shown big on Arena + Replay).
export function hashDuelLog(log) {
  const { hash, ...rest } = log;
  const text = JSON.stringify(rest);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
}

// JSON export / import of a full duel log (Developer screen).
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 1);
}
export function importDuelLogJson(text) {
  const log = JSON.parse(text);
  if (!log || !Array.isArray(log.half1) || !Array.isArray(log.half2) ||
      typeof log.seed !== 'number') throw new Error('Not a BotArena duel log');
  const check = hashDuelLog(log);
  if (log.hash && log.hash !== check) throw new Error('Hash mismatch — log was altered');
  log.hash = check;
  return log;
}

// Leaderboard: round-robin, each pair once as a full duel (both seat orders
// are inside the duel), 3 league points per win, 1 per draw.
export function runLeague(bots, seeds) {
  const table = new Map(bots.map(b => [b.id,
    { bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0 }]));
  const matches = [];
  for (let i = 0; i < bots.length; i++) for (let j = i + 1; j < bots.length; j++) {
    for (const seed of seeds) {
      const log = runDuel(seed, bots[i], bots[j]);
      matches.push(log);
      const a = table.get(bots[i].id), b = table.get(bots[j].id);
      a.played++; b.played++;
      a.scoreSum += log.totalX; b.scoreSum += log.totalY;
      if (log.winner === bots[i].id) { a.wins++; b.losses++; a.points += 3; }
      else if (log.winner === bots[j].id) { b.wins++; a.losses++; b.points += 3; }
      else { a.draws++; b.draws++; a.points++; b.points++; }
    }
  }
  const rows = [...table.values()]
    .map(r => ({ ...r, avgScore: r.scoreSum / Math.max(1, r.played) }))
    .sort((x, y) => y.points - x.points || y.avgScore - x.avgScore);
  return { rows, matches };
}

// Version comparison: X and Y vs the same opponents on the same seeds.
// Lists every order whose winner or profit changed between the versions.
export function compareVersions(botX, botY, opponents, seeds) {
  const perOpponent = [], changedOrders = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0;
  for (const opp of opponents) {
    let sumX = 0, sumY = 0;
    for (const seed of seeds) {
      const logX = runDuel(seed, botX, opp);
      const logY = runDuel(seed, botY, opp);
      sumX += logX.totalX; sumY += logY.totalX;
      if (logX.winner === botX.id) winsX++;
      if (logY.winner === botY.id) winsY++;
      for (const half of ['half1', 'half2']) {
        // Normalise: in half2 the version bot sits in Seat B.
        const seat = half === 'half1' ? 'A' : 'B';
        logX[half].forEach((rx, k) => {
          const ry = logY[half][k];
          const wonX = rx.winner === seat, wonY = ry.winner === seat;
          const profX = wonX ? rx.profit : 0, profY = wonY ? ry.profit : 0;
          if (wonX !== wonY || profX !== profY) {
            changedOrders.push({ opponent: opp.name, seed, playing: rx.playing,
              index: rx.index, size: rx.size, ceiling: rx.ceiling,
              bidX: seat === 'A' ? rx.bidA : rx.bidB,
              bidY: seat === 'A' ? ry.bidA : ry.bidB,
              profitX: profX, profitY: profY });
          }
        });
      }
    }
    perOpponent.push({ opponent: opp, sumX, sumY, diff: sumY - sumX });
    totalX += sumX; totalY += sumY;
  }
  return { perOpponent, changedOrders, totalX, totalY, diff: totalY - totalX, winsX, winsY };
}
