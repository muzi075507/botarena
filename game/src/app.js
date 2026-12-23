// BOTARENA app — Arena / Replay / Leaderboard / Compare / Developer screens.
// All screens are driven by the real duel engine (duel-engine.js); nothing
// is mocked: stepping, replay, league and comparison recompute from seeds.
// Presentation layer only — the engine and its hashes are untouched.

import { BUILT_IN_BOTS, makeCustomBot, seededRandom } from './bot-interface.js';
import { runDuel, runLeague, compareVersions, exportDuelLogJson, importDuelLogJson } from './duel-engine.js';

const $ = id => document.getElementById(id);
const bots = [...BUILT_IN_BOTS];
const botById = id => bots.find(b => b.id === id) || BUILT_IN_BOTS[0];

// Optional AI art slot: game/assets/arena-bg.jpg (title/arena backdrop).
// If the file is absent the hand-drawn warehouse is used — no placeholder art.
const arenaBg = new Image();
let arenaBgReady = false;
arenaBg.onload = () => { arenaBgReady = true; drawAll(); };
arenaBg.src = 'assets/arena-bg.jpg';
// v5 art: auction hall behind Replay, wooden paddle disc for revealed bids.
// Both optional — absent files fall back to warehouse / hand-drawn paddle.
const auctionBg = new Image();
let auctionBgReady = false;
auctionBg.onload = () => { auctionBgReady = true; drawAll(); };
auctionBg.src = 'assets/auction-bg.jpg';
const paddleImg = new Image();
let paddleReady = false;
paddleImg.onload = () => { paddleReady = true; drawAll(); };
paddleImg.src = 'assets/bid-paddle.png';

// ---------- tiny synth blips (no audio files, no network) ----------
let audioCtx = null;
function blip(freq, dur = 0.09, type = 'square', gain = 0.04) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* audio is decoration only */ }
}

// ---------- duel playback state (shared by Arena + Replay) ----------
function makePlayer() {
  return { log: null, botX: null, botY: null, step: 0, timer: null,
           revealAt: 0, particles: [], highlights: [] };
}
const arena = makePlayer(), replay = makePlayer();
const recordsOf = log => [...log.half1, ...log.half2];
const xSeatOf = r => r.playing === 1 ? 'A' : 'B';

// State after `step` orders (0..60), expressed from X/Y point of view.
function stateAt(player, step) {
  const recs = recordsOf(player.log);
  const s = { scoreX: 0, scoreY: 0, capX: 24, capY: 24, wonX: 0, wonY: 0, last: null };
  const half1Final = recs[29];
  for (let i = 0; i < step; i++) {
    const r = recs[i];
    const xSeat = xSeatOf(r);
    // Scores accumulate across both playings; capacity resets each playing.
    s.scoreX = (xSeat === 'A' ? r.scoreA : r.scoreB) + (r.playing === 2 ? half1Final.scoreA : 0);
    s.scoreY = (xSeat === 'A' ? r.scoreB : r.scoreA) + (r.playing === 2 ? half1Final.scoreB : 0);
    s.capX = xSeat === 'A' ? r.capA : r.capB;
    s.capY = xSeat === 'A' ? r.capB : r.capA;
    if (r.winner === xSeat) s.wonX++; else if (r.winner) s.wonY++;
    s.last = r;
  }
  return s;
}

// ---------- highlights: the orders a replay viewer actually cares about ----------
function computeHighlights(player) {
  const recs = recordsOf(player.log);
  const out = [];
  let best = null, tie = null, leadChange = null, prevLeader = null, maxDeficit = 0, comeback = null;
  recs.forEach((r, i) => {
    if (r.winner && (!best || r.profit > best.r.profit)) best = { i, r };
    if (r.reason.includes('tie at') && !tie) tie = { i, r };
    const s = stateAt(player, i + 1);
    const leader = s.scoreX > s.scoreY ? 'X' : s.scoreY > s.scoreX ? 'Y' : null;
    if (leader && prevLeader && leader !== prevLeader && i > 4 && !leadChange)
      leadChange = { i, r, leader };
    if (leader) prevLeader = leader;
    const deficit = Math.abs(s.scoreX - s.scoreY);
    if (deficit > maxDeficit) { maxDeficit = deficit; }
  });
  // Comeback: eventual winner trailed by the most at some point.
  const winnerSide = player.log.winner === player.botX.id ? 'X'
    : player.log.winner === player.botY.id ? 'Y' : null;
  if (winnerSide) {
    let worst = 0;
    recs.forEach((r, i) => {
      const s = stateAt(player, i + 1);
      const behind = winnerSide === 'X' ? s.scoreY - s.scoreX : s.scoreX - s.scoreY;
      if (behind > worst) { worst = behind; comeback = { i, r, behind }; }
    });
    if (worst < 8) comeback = null;
  }
  const name = r => !r.winner ? 'nobody'
    : r.winner === xSeatOf(r) ? player.botX.name : player.botY.name;
  if (best) out.push({ step: best.i + 1, icon: '💰', label: 'Biggest haul',
    detail: `${name(best.r)} +${best.r.profit} on P${best.r.playing} #${best.r.index + 1}` });
  if (tie) out.push({ step: tie.i + 1, icon: '⚖', label: 'Tie-break',
    detail: `equal bids, Seat A takes P${tie.r.playing} #${tie.r.index + 1}` });
  if (leadChange) out.push({ step: leadChange.i + 1, icon: '🔀', label: 'Lead change',
    detail: `${leadChange.leader === 'X' ? player.botX.name : player.botY.name} goes in front` });
  if (comeback) out.push({ step: comeback.i + 1, icon: '📈', label: 'Comeback trail',
    detail: `winner trailed by ${comeback.behind} here` });
  out.push({ step: 30, icon: '🔄', label: 'Seats swap',
    detail: 'same 30 orders again, Seat A changes hands' });
  out.push({ step: 60, icon: '🏁', label: 'Final order',
    detail: `ends ${player.log.totalX}–${player.log.totalY}` });
  return out.sort((a, b) => a.step - b.step);
}

// What-if counterfactual for one order: how much margin the winner left
// on the table, and what the loser would have needed to steal it.
// Seat A wins ties, so the thresholds differ by seat.
function whatIf(player, r, compact = false) {
  const xSeat = xSeatOf(r);
  const bidX = xSeat === 'A' ? r.bidA : r.bidB;
  const bidY = xSeat === 'A' ? r.bidB : r.bidA;
  if (!r.winner) {
    if (r.ceiling <= r.cost)
      return compact ? 'What-if: no legal bid existed (ceiling ≤ cost).'
        : 'What-if: no legal bid existed — ceiling ≤ cost, and a bid must ' +
          'exceed cost, so passing was forced for both.';
    return compact
      ? `What-if: either could take it at ${r.cost + 1}–${r.ceiling} (capacity permitting).`
      : `What-if: either bot could have taken it at ${r.cost + 1}–${r.ceiling} ` +
        `(up to +${r.ceiling - r.cost}) if it had ${r.size} capacity free; ` +
        `both left it on the belt.`;
  }
  const winnerIsX = r.winner === xSeat;
  const winner = winnerIsX ? player.botX : player.botY;
  const loser = winnerIsX ? player.botY : player.botX;
  const winBid = winnerIsX ? bidX : bidY;
  const loseBid = winnerIsX ? bidY : bidX;
  const loserSeat = r.winner === 'A' ? 'B' : 'A';
  // Tie asymmetry: Seat A wins ties, so an A winner may match the loser's
  // bid and still win; a B winner must stay one point below it. Uncontested
  // wins are capped by the ceiling instead.
  const maxWin = loseBid === null ? r.ceiling
    : r.winner === 'A' ? loseBid : loseBid - 1;
  const left = maxWin - winBid;
  const seatNote = loseBid === null ? 'capped by the ceiling'
    : r.winner === 'A' ? `Seat A wins ties, so matching ${loseBid} still wins`
    : `Seat B must undercut — matching ${loseBid} would lose the tie to Seat A`;
  const need = loserSeat === 'A' ? winBid : winBid - 1;
  const loserCap = loserSeat === 'A' ? r.capA : r.capB;
  let loserPart;
  if (r.size > loserCap)
    loserPart = compact ? `${loser.name} had no room (capacity ${loserCap} < size ${r.size})`
      : `${loser.name} had no room — capacity ${loserCap} < size ${r.size}, ` +
        `so no bid could count`;
  else if (need <= r.cost)
    loserPart = compact ? `${loser.name} had no profitable winning bid`
      : `${loser.name} had no profitable winning bid (needed ≤${need}, ` +
        `but a bid must exceed cost ${r.cost})`;
  else if (loseBid === null)
    loserPart = `${loser.name} passed — ≤${need} would have stolen it` +
      (loserSeat === 'A' ? ' (Seat A tie edge)' : '');
  else
    loserPart = `${loser.name} needed ≤${need} to win` +
      (loserSeat === 'A' ? ` (matching ${winBid} wins the tie from Seat A)` : '');
  return compact
    ? `What-if: ${winner.name} could bid up to ${maxWin}, still win (${left} left; ${seatNote}); ${loserPart}.`
    : `What-if: ${winner.name} could have bid up to ${maxWin} and still won ` +
      `(${left} left on the table; ${seatNote}); ${loserPart}.`;
}

// Vivid per-order commentary for banner + log.
function commentary(player, r, includeWhatIf = true) {
  const xSeat = xSeatOf(r);
  const bidX = xSeat === 'A' ? r.bidA : r.bidB;
  const bidY = xSeat === 'A' ? r.bidB : r.bidA;
  const head = `P${r.playing} #${r.index + 1} 📦×${r.size} (ceil ${r.ceiling}, cost ${r.cost})`;
  const tail = includeWhatIf ? ' ' + whatIf(player, r, true) : '';
  if (!r.winner)
    return `${head} — ${r.ceiling <= r.cost ? 'impossible order: ceiling ≤ cost, no legal bid exists'
      : 'both bots pass; the crate rolls away unsold'}.${tail}`;
  const winner = r.winner === xSeat ? player.botX : player.botY;
  const loserBid = r.winner === xSeat ? bidY : bidX;
  const winBid = r.winner === xSeat ? bidX : bidY;
  if (r.reason.includes('tie at'))
    return `${head} — dead heat at ${winBid}! Seat A priority hands it to ${winner.name} (+${r.profit}).${tail}`;
  if (loserBid === null)
    return `${head} — only ${winner.name} bids (${winBid}); uncontested +${r.profit}.${tail}`;
  const gap = loserBid - winBid;
  return `${head} — ${winner.name} undercuts ${winBid} vs ${loserBid}` +
    `${gap === 1 ? ' by a single point' : ` by ${gap}`}, banks +${r.profit}.${tail}`;
}

function meter(label, v, color) {
  return `<div class="meter"><span>${label}</span>
    <span class="meter-bar"><i style="width:${v}%;background:${color}"></i></span><b>${v}</b></div>`;
}

function botCard(el, bot, seatLabel, score, cap, won, bid, isWinner, flip, side) {
  const st = bot.stats || { aggression: 50, margin: 50, patience: 50 };
  el.innerHTML = `
    <div class="seat">${seatLabel}</div>
    <div class="bot-avatar" style="background:${bot.color}">
      <img src="assets/robot-${side === 'Y' ? 'y' : 'x'}.jpg" alt="" onerror="this.remove()">
      <span class="glyph-badge" style="background:${bot.color}">${bot.glyph}</span></div>
    <div class="bot-name" style="color:${bot.color}">${bot.name}</div>
    <div class="bot-tag">${bot.tag}</div>
    <div class="bot-blurb">${bot.blurb}</div>
    <div class="meters">${meter('attack', st.aggression, bot.color)}
      ${meter('margin', st.margin, bot.color)}${meter('patience', st.patience, bot.color)}</div>
    <div class="bigscore"><span class="score-num" data-score="${score}">${score}</span><span class="dim" style="font-size:13px"> pts</span></div>
    <div class="bar-label"><span>capacity</span><span>${cap} / 24</span></div>
    <div class="bar"><i style="width:${cap / 24 * 100}%;background:${bot.color}"></i></div>
    <div class="bar-label"><span>orders won</span><span>${won}</span></div>
    <div class="bidbox ${flip ? 'flip' : ''} ${isWinner ? 'won' : ''}">${bid === undefined ? '<span class="dim">sealed bid…</span>'
      : bid === null ? '<div class="bid dim">PASS</div>'
      : `<div class="dim">sealed bid revealed</div><div class="bid" style="color:${bot.color}">${bid}</div>`}
      ${isWinner ? '<div style="color:#facc15;font-weight:900">★ WINS ORDER</div>' : ''}</div>`;
}

function strip(el, player) {
  const recs = recordsOf(player.log);
  const hlSteps = new Set(player.highlights.map(h => h.step));
  el.innerHTML = recs.map((r, i) => {
    const xSeat = xSeatOf(r);
    const cls = i < player.step
      ? (r.winner === xSeat ? 'doneX' : r.winner ? 'doneY' : 'none') : '';
    const now = i === player.step - 1 ? ' now' : '';
    const hl = hlSteps.has(i + 1) ? ' hl' : '';
    return `<span class="tick ${cls}${now}${hl}" title="P${r.playing} #${r.index + 1} size ${r.size} ceiling ${r.ceiling}${hl ? ' ★ highlight' : ''}">${r.size}</span>`;
  }).join('');
}

function logTable(el, player) {
  const recs = recordsOf(player.log);
  const rows = recs.slice(0, Math.max(player.step, 0)).map((r, i) => {
    const xSeat = xSeatOf(r);
    const winnerName = !r.winner ? '—' : r.winner === xSeat ? player.botX.name : player.botY.name;
    const cls = !r.winner ? '' : r.winner === xSeat ? 'winX' : 'winY';
    return `<tr class="${i === player.step - 1 ? 'now' : ''}"><td>P${r.playing} #${r.index + 1}</td>
      <td>📦×${r.size}</td><td>ceil ${r.ceiling}</td><td>cost ${r.cost}</td>
      <td>${player.botX.name} ${xSeat === 'A' ? (r.bidA ?? 'pass') : (r.bidB ?? 'pass')}</td>
      <td>${player.botY.name} ${xSeat === 'A' ? (r.bidB ?? 'pass') : (r.bidA ?? 'pass')}</td>
      <td class="${cls}">${winnerName}${r.winner ? ' +' + r.profit : ''}</td>
      <td class="dim">${commentary(player, r, false).split(' — ')[1] || r.reason}</td>
      <td class="whatif">${whatIf(player, r).replace('What-if: ', '')}</td></tr>`;
  }).join('');
  el.innerHTML = `<table><tr><th>order</th><th>size</th><th>ceiling</th><th>cost</th>
    <th>bid X</th><th>bid Y</th><th>winner</th><th>why — commentary</th><th>what-if — margin ladder</th></tr>${rows ||
    '<tr><td colspan="9" class="dim">No orders played yet — press Play or Step.</td></tr>'}</table>`;
  el.scrollTop = el.scrollHeight;
}


// ---------- Monte Carlo win projection (lightweight) ----------
// From the current step, resample the orders still to come (same size /
// ceiling distribution, seat swap preserved) and replay both bots over
// 120 sampled futures. This is a PROJECTION only: the seeded duel itself
// is exact and its log/hash never change. Projection seed derives from
// duel seed + step, so the projection itself is reproducible too.
const MC_TRIALS = 120;
const mcCache = new Map();
function mcValidBid(bot, state, order, capacity) {
  let raw;
  try { raw = bot.bid(state); } catch (e) { return null; }
  if (raw === null || raw === undefined) return null;
  const bid = Math.round(raw);
  if (!Number.isFinite(bid) || bid <= order.cost || bid > order.ceiling ||
      capacity < order.size) return null;
  return bid;
}
function mcHalf(player, orders, startIndex, playing, capA, capB, scoreA, scoreB, prior) {
  const seatA = playing === 1 ? player.botX : player.botY;
  const seatB = playing === 1 ? player.botY : player.botX;
  const recs = [...prior];
  let cA = capA, cB = capB, sA = scoreA, sB = scoreB;
  orders.forEach((order, k) => {
    const index = startIndex + k;
    const view = (ownCap, ownScore, seat) => ({
      seed: player.log.seed, playing, orderIndex: index,
      ordersLeft: 30 - index, seat,
      order: { size: order.size, ceiling: order.ceiling, cost: order.cost },
      own: { capacity: ownCap, score: ownScore, ordersWon: 0 },
      history: recs.map(r => ({
        index: r.index, size: r.size, ceiling: r.ceiling,
        myBid: seat === 'A' ? r.bidA : r.bidB,
        oppBid: seat === 'A' ? r.bidB : r.bidA,
        winner: r.winner === null ? null : r.winner === seat ? 'me' : 'opp',
      })),
    });
    const bidA = mcValidBid(seatA, view(cA, sA, 'A'), order, cA);
    const bidB = mcValidBid(seatB, view(cB, sB, 'B'), order, cB);
    let winner = null;
    if (bidA !== null && bidB !== null) winner = bidB < bidA ? 'B' : 'A';
    else if (bidA !== null) winner = 'A';
    else if (bidB !== null) winner = 'B';
    if (winner === 'A') { cA -= order.size; sA += bidA - order.cost; }
    if (winner === 'B') { cB -= order.size; sB += bidB - order.cost; }
    recs.push({ index, size: order.size, ceiling: order.ceiling, bidA, bidB, winner });
  });
  return { scoreA: sA, scoreB: sB };
}
function projectWin(player) {
  const step = player.step;
  const key = player.log.hash + ':' + step + ':' + player.botX.id + ':' + player.botY.id;
  if (mcCache.has(key)) return mcCache.get(key);
  const recs = recordsOf(player.log);
  const cur = stateAt(player, step);
  let result;
  if (step >= 60) {
    result = { trials: 0, pX: cur.scoreX > cur.scoreY ? 1 : 0,
      pDraw: cur.scoreX === cur.scoreY ? 1 : 0,
      pY: cur.scoreY > cur.scoreX ? 1 : 0, expX: cur.scoreX, expY: cur.scoreY };
  } else {
    const projSeed = (player.log.seed ^ Math.imul(step + 1, 2654435761)) >>> 0;
    let winX = 0, draw = 0, winY = 0, sumX = 0, sumY = 0;
    for (let t = 0; t < MC_TRIALS; t++) {
      // One fresh 30-order sequence per future; its tail finishes the
      // current playing and the whole sequence is the swapped rematch,
      // mirroring the real duel structure.
      const seq = Array.from({ length: 30 }, (_, i) => {
        const size = 1 + Math.floor(seededRandom(projSeed, t * 1000 + i * 7 + 1) * 5);
        const ceiling = 8 + Math.floor(seededRandom(projSeed, t * 1000 + i * 7 + 2) * 21);
        return { size, ceiling, cost: size * 3 };
      });
      let totalX, totalY;
      if (step < 30) {
        const last = step ? recs[step - 1] : null;
        const prior = recs.slice(0, step).map(r => ({
          index: r.index, size: r.size, ceiling: r.ceiling,
          bidA: r.bidA, bidB: r.bidB, winner: r.winner }));
        const h1 = mcHalf(player, seq.slice(step), step, 1,
          last ? last.capA : 24, last ? last.capB : 24,
          last ? last.scoreA : 0, last ? last.scoreB : 0, prior);
        const h2 = mcHalf(player, seq, 0, 2, 24, 24, 0, 0, []);
        totalX = h1.scoreA + h2.scoreB;
        totalY = h1.scoreB + h2.scoreA;
      } else {
        const last = recs[step - 1];
        const prior = recs.slice(30, step).map(r => ({
          index: r.index, size: r.size, ceiling: r.ceiling,
          bidA: r.bidA, bidB: r.bidB, winner: r.winner }));
        const h2 = mcHalf(player, seq.slice(step - 30), step - 30, 2,
          last.capA, last.capB, last.scoreA, last.scoreB, prior);
        totalX = recs[29].scoreA + h2.scoreB;
        totalY = recs[29].scoreB + h2.scoreA;
      }
      if (totalX > totalY) winX++; else if (totalY > totalX) winY++; else draw++;
      sumX += totalX; sumY += totalY;
    }
    result = { trials: MC_TRIALS, pX: winX / MC_TRIALS, pDraw: draw / MC_TRIALS,
      pY: winY / MC_TRIALS, expX: sumX / MC_TRIALS, expY: sumY / MC_TRIALS };
  }
  mcCache.set(key, result);
  return result;
}
function renderProjection(player) {
  const el = $('projection');
  if (!el || !player.log) return;
  const p = projectWin(player);
  const pct = v => Math.round(v * 100) + '%';
  const label = p.trials === 0
    ? `🏁 Final — no projection needed`
    : `🔮 Win projection · Monte Carlo ×${p.trials} futures`;
  el.innerHTML = `<div class="proj-head"><span>${label}</span>
    <span class="proj-nums"><b style="color:${player.botX.color}">${player.botX.name} ${pct(p.pX)}</b>
    · draw ${pct(p.pDraw)} ·
    <b style="color:${player.botY.color}">${player.botY.name} ${pct(p.pY)}</b>
    <span class="dim">· exp. final ${p.expX.toFixed(0)}–${p.expY.toFixed(0)}</span></span></div>
    <div class="proj-bar"><i style="width:${p.pX * 100}%;background:${player.botX.color}"></i><i style="width:${p.pDraw * 100}%;background:#64748b"></i><i style="width:${p.pY * 100}%;background:${player.botY.color}"></i></div>
    <div class="proj-note">Projection only — remaining orders are resampled (seat swap kept); the seeded duel and its hash stay exact.</div>`;
}

// ---------- canvas stage: warehouse, conveyor, delivery robots, bid paddles ----------
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawWarehouse(ctx, W, H, t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#131f47'); g.addColorStop(0.62, '#0c1531'); g.addColorStop(1, '#0a1126');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // back-wall shelving with stored crates
  for (const sx of [18, W - 118]) {
    ctx.fillStyle = '#16224a'; ctx.fillRect(sx, 128, 100, 150);
    ctx.strokeStyle = '#2b3d75'; ctx.strokeRect(sx, 128, 100, 150);
    for (let row = 0; row < 3; row++) {
      ctx.fillStyle = '#22315e'; ctx.fillRect(sx, 166 + row * 44, 100, 5);
      for (let c = 0; c < 3; c++) {
        const bx = sx + 8 + c * 32, by = 136 + row * 44;
        ctx.fillStyle = ['#8a6d1a', '#7c4a12', '#5b4a1a'][(row + c) % 3];
        ctx.fillRect(bx, by, 26, 28);
        ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.strokeRect(bx, by, 26, 28);
        ctx.beginPath(); ctx.moveTo(bx + 13, by); ctx.lineTo(bx + 13, by + 28); ctx.stroke();
      }
    }
  }
  // hanging lamps with warm glow
  for (const lx of [W * 0.16, W / 2, W * 0.84]) {
    const glow = ctx.createRadialGradient(lx, 58, 4, lx, 58, 95);
    glow.addColorStop(0, 'rgba(250,204,21,.30)'); glow.addColorStop(1, 'rgba(250,204,21,0)');
    ctx.fillStyle = glow; ctx.fillRect(lx - 95, 0, 190, 160);
    ctx.strokeStyle = '#3b4f8f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, 40); ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.beginPath(); ctx.moveTo(lx - 16, 58); ctx.lineTo(lx + 16, 58); ctx.lineTo(lx + 7, 40);
    ctx.lineTo(lx - 7, 40); ctx.closePath(); ctx.fill();
  }
  // warehouse floor with perspective seams
  ctx.fillStyle = '#0d1734'; ctx.fillRect(0, H - 92, W, 92);
  ctx.strokeStyle = 'rgba(80,120,255,.16)'; ctx.lineWidth = 1;
  for (let i = -6; i <= 6; i++) {
    ctx.beginPath(); ctx.moveTo(W / 2 + i * 34, H - 92); ctx.lineTo(W / 2 + i * 92, H); ctx.stroke();
  }
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.moveTo(0, H - 92 + i * 30); ctx.lineTo(W, H - 92 + i * 30); ctx.stroke();
  }
  // hazard stripe along the floor edge
  for (let x = 0; x < W; x += 28) {
    ctx.fillStyle = (x / 28) % 2 ? '#facc15' : '#111827';
    ctx.save(); ctx.translate(x, H - 96); ctx.transform(1, 0, -0.6, 1, 0, 0);
    ctx.fillRect(0, 0, 28, 6); ctx.restore();
  }
}

function drawCrate(ctx, x, y, w, h, size, lit) {
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, lit ? '#d97706' : '#92600f'); g.addColorStop(1, lit ? '#92400e' : '#5f3d08');
  ctx.fillStyle = g; roundRect(ctx, x, y, w, h, 5); ctx.fill();
  ctx.strokeStyle = lit ? '#facc15' : '#3f2a06'; ctx.lineWidth = lit ? 3 : 1.5;
  roundRect(ctx, x, y, w, h, 5); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,247,214,.55)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w / 2, y + h); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, y + h / 2); ctx.lineTo(x + w, y + h / 2); ctx.stroke();
  ctx.fillStyle = '#fff7d6'; ctx.font = `900 ${Math.round(h * 0.42)}px sans-serif`;
  ctx.textAlign = 'center'; ctx.fillText('×' + size, x + w / 2, y + h * 0.68);
}

function drawRobot(ctx, x, y, bot, celebrating, bid, flipP, side) {
  ctx.save(); ctx.translate(x, y); ctx.scale(0.84, 0.84);
  if (celebrating) ctx.translate(0, -Math.abs(Math.sin(Date.now() / 160)) * 10);
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.beginPath(); ctx.ellipse(0, 78, 54, 12, 0, 0, Math.PI * 2); ctx.fill();
  // tread base
  ctx.fillStyle = '#1e293b'; roundRect(ctx, -46, 52, 92, 24, 12); ctx.fill();
  ctx.fillStyle = '#475569';
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(-32 + i * 16, 64, 6, 0, Math.PI * 2); ctx.fill(); }
  // body with gradient + chest light
  const g = ctx.createLinearGradient(0, -20, 0, 54);
  g.addColorStop(0, bot.color); g.addColorStop(1, shade(bot.color, -45));
  ctx.fillStyle = g; roundRect(ctx, -42, -18, 84, 74, 16); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.beginPath(); ctx.arc(0, 2, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#071018'; ctx.font = '900 28px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(bot.glyph, 0, 44);
  // head + visor eyes (happy arcs when celebrating)
  ctx.fillStyle = g; roundRect(ctx, -34, -74, 68, 58, 14); ctx.fill();
  ctx.fillStyle = '#071018'; roundRect(ctx, -26, -60, 52, 28, 8); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  if (celebrating) {
    for (const ex of [-12, 12]) {
      ctx.beginPath(); ctx.arc(ex, -42, 6, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.arc(-12, -46, 5.5, 0, Math.PI * 2); ctx.arc(12, -46, 5.5, 0, Math.PI * 2); ctx.fill();
  }
  // antenna
  ctx.strokeStyle = bot.color; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(0, -74); ctx.lineTo(0, -94); ctx.stroke();
  ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(0, -100, 7, 0, Math.PI * 2); ctx.fill();
  // far arm
  ctx.strokeStyle = shade(bot.color, -25); ctx.lineWidth = 10;
  const dir = side === 'X' ? 1 : -1;
  ctx.beginPath(); ctx.moveTo(-dir * 42, 4);
  ctx.lineTo(-dir * 66, celebrating ? -36 : 32); ctx.stroke();
  // near arm holding the sealed-bid paddle (flips open on reveal)
  const px = dir * 78, py = celebrating ? -44 : -6;
  ctx.strokeStyle = bot.color;
  ctx.beginPath(); ctx.moveTo(dir * 42, 4); ctx.lineTo(px - dir * 8, py + 26); ctx.stroke();
  ctx.save(); ctx.translate(px, py);
  const flipScale = Math.max(0.08, Math.abs(Math.cos(flipP * Math.PI)));
  ctx.scale(flipScale, 1);
  if (flipP >= 0.5 && paddleReady) {
    // revealed bid written on the wooden auction paddle
    ctx.drawImage(paddleImg, -34, -40, 68, 68);
    ctx.strokeStyle = bot.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, -6, 33, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#5b3a12'; roundRect(ctx, -4, 24, 8, 22, 3); ctx.fill();
  } else {
    ctx.fillStyle = flipP < 0.5 ? '#1e293b' : '#fff7d6';
    roundRect(ctx, -27, -34, 54, 62, 8); ctx.fill();
    ctx.strokeStyle = bot.color; ctx.lineWidth = 3; roundRect(ctx, -27, -34, 54, 62, 8); ctx.stroke();
  }
  ctx.textAlign = 'center';
  if (flipP < 0.5) {
    ctx.fillStyle = '#facc15'; ctx.font = '900 24px sans-serif'; ctx.fillText('?', 0, 8);
    ctx.font = 'bold 9px sans-serif'; ctx.fillStyle = '#a9bce8'; ctx.fillText('SEALED', 0, 22);
  } else if (bid === null || bid === undefined) {
    ctx.fillStyle = '#64748b'; ctx.font = '900 15px sans-serif'; ctx.fillText('PASS', 0, 0);
  } else {
    ctx.fillStyle = '#071018'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('BID', 0, -18);
    ctx.font = '900 30px sans-serif'; ctx.fillText(String(bid), 0, 14);
  }
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.font = '900 17px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(bot.name, 0, 104);
  ctx.restore();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const c = v => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

// Price ladder: cost ── bids ── ceiling, winner ringed. Rules at a glance.
function drawLadder(ctx, W, y, r, player) {
  const x0 = W / 2 - 140, x1 = W / 2 + 140, max = Math.max(r.ceiling, 28);
  const px = v => x0 + (v / max) * (x1 - x0);
  ctx.strokeStyle = '#2b3d75'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  ctx.strokeStyle = 'rgba(52,211,153,.65)';
  ctx.beginPath(); ctx.moveTo(px(r.cost), y); ctx.lineTo(px(r.ceiling), y); ctx.stroke();
  const mark = (v, color, label, dy) => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px(v), y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, px(v), y + dy);
  };
  mark(r.cost, '#cbd5e1', 'cost ' + r.cost, 20);
  mark(r.ceiling, '#f87171', 'ceiling ' + r.ceiling, 20);
  const xSeat = xSeatOf(r);
  const bidX = xSeat === 'A' ? r.bidA : r.bidB, bidY = xSeat === 'A' ? r.bidB : r.bidA;
  // stagger bid labels when the bids are close so they never overlap
  const close = bidX !== null && bidY !== null && Math.abs(px(bidX) - px(bidY)) < 78;
  if (bidX !== null) mark(bidX, player.botX.color, player.botX.name + ' ' + bidX, -13);
  if (bidY !== null) mark(bidY, player.botY.color, player.botY.name + ' ' + bidY, close ? -29 : -13);
  if (r.winner) {
    const wv = r.winner === xSeat ? bidX : bidY;
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(px(wv), y, 11, 0, Math.PI * 2); ctx.stroke();
  }
}

function spawnConfetti(player, x, y, color) {
  const palette = [color, '#facc15', '#fff7d6', '#22d3ee', '#f472b6'];
  for (let i = 0; i < 78; i++) {
    player.particles.push({
      x, y, vx: (Math.random() - 0.5) * 6.4, vy: -Math.random() * 5.4 - 1.6,
      life: 1, size: 3 + Math.random() * 5,
      color: palette[i % palette.length],
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
      shape: i % 4, // 0 rect · 1 circle · 2 star · 3 ribbon
    });
  }
}
// Spark burst when a sealed paddle flips open.
function spawnFlipSparks(player, x, y, color) {
  for (let i = 0; i < 22; i++) {
    const a = Math.random() * Math.PI * 2, sp = 1.2 + Math.random() * 2.6;
    player.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6,
      life: 0.75, size: 1.8 + Math.random() * 2.4,
      color: i % 3 ? color : '#fff7d6',
      rot: a, vr: 0.2, shape: 1,
    });
  }
}
function drawParticles(ctx, player) {
  player.particles = player.particles.filter(p => p.life > 0);
  for (const p of player.particles) {
    p.x += p.vx; p.y += p.vy; p.vy += 0.15; p.vx *= 0.985;
    p.life -= 0.02; p.rot += p.vr || 0.12;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color; ctx.shadowBlur = 8;
    if (p.shape === 1) {
      ctx.beginPath(); ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2); ctx.fill();
    } else if (p.shape === 2) {
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const rr = k % 2 ? p.size * 0.45 : p.size, aa = k * Math.PI / 5;
        ctx[k ? 'lineTo' : 'moveTo'](Math.cos(aa) * rr, Math.sin(aa) * rr);
      }
      ctx.closePath(); ctx.fill();
    } else if (p.shape === 3) {
      ctx.fillRect(-p.size * 1.3, -p.size * 0.22, p.size * 2.6, p.size * 0.44);
    } else {
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.62);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// Momentum: cumulative-score lines for both bots plus the 60-order
// ownership dot strip (X colour / Y colour / grey unsold / dim future).
function drawMomentum(ctx, W, H, player) {
  const recs = recordsOf(player.log);
  const x0 = 52, x1 = W - 52, yTop = H - 96, yBot = H - 44;
  ctx.fillStyle = 'rgba(10,17,38,.88)';
  roundRect(ctx, 30, H - 112, W - 60, 106, 10); ctx.fill();
  ctx.strokeStyle = '#2b3d75'; ctx.lineWidth = 1.5;
  roundRect(ctx, 30, H - 112, W - 60, 106, 10); ctx.stroke();
  ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#5f74ad';
  ctx.fillText('MOMENTUM = running total pts after each order', 42, H - 100);
  ctx.textAlign = 'right';
  ctx.fillStyle = player.botX.color;
  ctx.fillText('— ' + player.botX.name, W - 118, H - 100);
  ctx.fillStyle = player.botY.color;
  ctx.fillText('— ' + player.botY.name, W - 42, H - 100);
  const cur = stateAt(player, player.step);
  const maxScore = Math.max(20, cur.scoreX, cur.scoreY) * 1.12;
  const px = i => x0 + (i / 60) * (x1 - x0);
  const py = v => yBot - (v / maxScore) * (yBot - yTop);
  // seat-swap divider + baseline
  ctx.strokeStyle = 'rgba(250,204,21,.4)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(px(30), yTop - 2); ctx.lineTo(px(30), yBot); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#8a6d1a'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('swap', px(30), yTop - 5);
  ctx.strokeStyle = '#22315e';
  ctx.beginPath(); ctx.moveTo(x0, yBot); ctx.lineTo(x1, yBot); ctx.stroke();
  const line = (key, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(px(0), py(0));
    for (let i = 1; i <= player.step; i++) {
      const st = stateAt(player, i);
      ctx.lineTo(px(i), py(key === 'X' ? st.scoreX : st.scoreY));
    }
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px(player.step), py(key === 'X' ? cur.scoreX : cur.scoreY), 3.6, 0, Math.PI * 2);
    ctx.fill();
  };
  line('X', player.botX.color);
  line('Y', player.botY.color);
  // 60-order ownership dots
  for (let i = 0; i < 60; i++) {
    const r = recs[i];
    const cx = x0 + ((i + 0.5) / 60) * (x1 - x0), cy = H - 24;
    ctx.fillStyle = i >= player.step ? '#1b2952'
      : !r.winner ? '#475569'
      : r.winner === xSeatOf(r) ? player.botX.color : player.botY.color;
    ctx.beginPath(); ctx.arc(cx, cy, 3.4, 0, Math.PI * 2); ctx.fill();
    if (i === player.step - 1) {
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx, cy, 5.4, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.fillStyle = '#5f74ad'; ctx.font = 'bold 9px sans-serif';
  ctx.textAlign = 'left'; ctx.fillText('orders 1–30', x0, H - 12);
  ctx.textAlign = 'right'; ctx.fillText('31–60 · seats swapped', x1, H - 12);
}

function drawStage(canvas, player, t, bgKind) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  const s = stateAt(player, player.step);
  const recs = recordsOf(player.log);
  const next = recs[player.step];
  const last = s.last;
  const bgImg = bgKind === 'auction' && auctionBgReady ? auctionBg
    : arenaBgReady ? arenaBg : null;
  if (bgImg) { ctx.drawImage(bgImg, 0, 0, W, H);
    const shadeG = ctx.createLinearGradient(0, 0, 0, H);
    shadeG.addColorStop(0, 'rgba(7,11,24,.42)'); shadeG.addColorStop(0.55, 'rgba(7,11,24,.30)');
    shadeG.addColorStop(1, 'rgba(7,11,24,.62)');
    ctx.fillStyle = shadeG; ctx.fillRect(0, 0, W, H); }
  else drawWarehouse(ctx, W, H, t);
  // conveyor belt of upcoming crates (animated rollers)
  ctx.fillStyle = 'rgba(16,26,58,.88)'; roundRect(ctx, 118, 52, W - 236, 52, 8); ctx.fill();
  ctx.strokeStyle = '#2b3d75'; ctx.lineWidth = 2; roundRect(ctx, 118, 52, W - 236, 52, 8); ctx.stroke();
  ctx.fillStyle = '#334155';
  const rollOff = (t / 28) % 18;
  for (let x = 128 - rollOff; x < W - 128; x += 18) {
    ctx.beginPath(); ctx.arc(x, 96, 4, 0, Math.PI * 2); ctx.fill();
  }
  for (let i = 0; i < 6; i++) {
    const r = recs[player.step + i]; if (!r) break;
    const x = 140 + i * 62;
    drawCrate(ctx, x, 60, 40, 32, r.size, i === 0);
    ctx.fillStyle = '#a9bce8'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('ceil ' + r.ceiling, x + 20, 104);
  }
  ctx.fillStyle = '#5f74ad'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('NEXT ORDERS →', 122, 46);
  // score + playing line
  ctx.fillStyle = '#fff'; ctx.font = '900 32px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(s.scoreX + '  —  ' + s.scoreY, W / 2, 132);
  const playing = player.step < 30 ? 1 : 2;
  ctx.font = 'bold 13px sans-serif'; ctx.fillStyle = '#a9bce8';
  ctx.fillText(`PLAYING ${playing}/2 · ties → Seat A`, W / 2, 150);
  // robots + centre crate
  const flipP = player.step === 0 ? 0
    : Math.min(1, (performance.now() - player.revealAt) / 520);
  const bob = Math.sin(t / 300) * 4;
  const xSeat = last ? xSeatOf(last) : 'A';
  const bidX = last ? (xSeat === 'A' ? last.bidA : last.bidB) : undefined;
  const bidY = last ? (xSeat === 'A' ? last.bidB : last.bidA) : undefined;
  drawRobot(ctx, 140, 184 + bob, player.botX,
    !!last && last.winner === xSeat, bidX, flipP, 'X');
  drawRobot(ctx, W - 140, 184 - bob, player.botY,
    !!last && !!last.winner && last.winner !== xSeat, bidY, flipP, 'Y');
  const r = last || next;
  if (r) {
    drawCrate(ctx, W / 2 - 36, 156, 72, 58, r.size, true);
    ctx.font = 'bold 11px sans-serif'; ctx.fillStyle = '#fff7d6'; ctx.textAlign = 'center';
    ctx.fillText(`ceil ${r.ceiling} · cost ${r.cost}`, W / 2, 208);
    if (last) drawLadder(ctx, W, 258, last, player);
    else {
      ctx.fillStyle = '#a9bce8'; ctx.font = 'bold 12px sans-serif';
      ctx.fillText('lowest valid bid wins · bid must beat cost, fit capacity, stay ≤ ceiling', W / 2, 266);
    }
  }
  drawMomentum(ctx, W, H, player);
  drawParticles(ctx, player);
  if (player.step >= 60) {
    ctx.fillStyle = 'rgba(7,11,24,.72)'; ctx.fillRect(0, H / 2 - 52, W, 104);
    ctx.fillStyle = '#facc15'; ctx.font = '900 40px sans-serif'; ctx.textAlign = 'center';
    const w = player.log.winner === 'draw' ? 'DRAW' :
      (player.log.winner === player.botX.id ? player.botX.name : player.botY.name) + ' WINS';
    ctx.fillText('🏆 ' + w + `  ${player.log.totalX}–${player.log.totalY}`, W / 2, H / 2 + 14);
  }
}

function banner(player) {
  if (player.step === 0) return 'Sealed bids ready — 30 orders, then seats swap and play again.';
  return commentary(player, recordsOf(player.log)[player.step - 1], false);
}
function whatIfLine(player) {
  if (player.step === 0)
    return 'What-if ladder appears after the first order: margin left on the table, and what the loser needed.';
  return whatIf(player, recordsOf(player.log)[player.step - 1], true);
}


// ---------- v6 FX helpers: typewriter banner, score count-up ----------
const SHOT_MODE = new URLSearchParams(location.search).has('shot');
const typeTimers = new WeakMap();
function typeBanner(el, text) {
  if (!el || el.dataset.full === text) return;
  el.dataset.full = text;
  clearInterval(typeTimers.get(el));
  if (SHOT_MODE || text.length < 8) { el.textContent = text; return; }
  let i = 0; el.textContent = '';
  typeTimers.set(el, setInterval(() => {
    i += 3; el.textContent = text.slice(0, i);
    if (i >= text.length) clearInterval(typeTimers.get(el));
  }, 14));
}
function countScores(player, ids, s) {
  const prev = player._shown || { x: s.scoreX, y: s.scoreY };
  const anim = (cardId, from, to) => {
    const el = $(cardId).querySelector('.score-num');
    if (!el || from === to || SHOT_MODE) return;
    const t0 = performance.now();
    const tick = now => {
      const k = Math.min(1, (now - t0) / 450);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1 && el.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  anim(ids.cardX, prev.x, s.scoreX);
  anim(ids.cardY, prev.y, s.scoreY);
  player._shown = { x: s.scoreX, y: s.scoreY };
}

function renderPlayer(player, ids) {
  const s = stateAt(player, player.step);
  const r = s.last;
  const xSeat = r ? xSeatOf(r) : 'A';
  const flip = performance.now() - player.revealAt < 600 && player.step > 0;
  botCard($(ids.cardX), player.botX, 'BOT X · ' + (player.step < 30 ? 'SEAT A ★tie priority' : 'SEAT B'),
    s.scoreX, s.capX, s.wonX, r ? (xSeat === 'A' ? r.bidA : r.bidB) : undefined,
    !!r && r.winner === xSeat, flip, 'X');
  botCard($(ids.cardY), player.botY, 'BOT Y · ' + (player.step < 30 ? 'SEAT B' : 'SEAT A ★tie priority'),
    s.scoreY, s.capY, s.wonY, r ? (xSeat === 'A' ? r.bidB : r.bidA) : undefined,
    !!r && !!r.winner && r.winner !== xSeat, flip, 'Y');
  typeBanner($(ids.banner), banner(player));
  countScores(player, ids, s);
  if (ids.whatif) $(ids.whatif).textContent = whatIfLine(player);
  if (ids.projection) renderProjection(player);
  $(ids.label).textContent = `order ${player.step} / 60`;
  if (ids.strip) strip($(ids.strip), player);
  logTable($(ids.log), player);
  drawStage($(ids.canvas), player, performance.now(), ids.canvas === 'replayStage' ? 'auction' : 'arena');
}
const ARENA_IDS = { cardX: 'cardX', cardY: 'cardY', banner: 'orderBanner', whatif: 'whatifLine', projection: 'projection', label: 'stepLabel', log: 'duelLog', canvas: 'stage' };
const REPLAY_IDS = { cardX: 'replayCardX', cardY: 'replayCardY', banner: 'replayBanner', whatif: 'replayWhatif', label: 'rStepLabel', strip: 'replayStrip', log: 'replayLog', canvas: 'replayStage' };
function drawAll() {
  if (arena.log) renderPlayer(arena, ARENA_IDS);
  if (replay.log) renderPlayer(replay, REPLAY_IDS);
}

function setStep(player, step, ids) {
  const prev = player.step;
  player.step = Math.max(0, Math.min(60, step));
  if (player.step !== prev) {
    player.revealAt = performance.now();
    const r = stateAt(player, player.step).last;
    if (r && player.step > prev) {
      spawnFlipSparks(player, 218, 178, player.botX.color);
      spawnFlipSparks(player, 422, 178, player.botY.color);
      if (r.winner) {
        const xWon = r.winner === xSeatOf(r);
        spawnConfetti(player, xWon ? 148 : 492, 176,
          xWon ? player.botX.color : player.botY.color);
      }
    }
  }
  if (ids === REPLAY_IDS) $('rScrub').value = player.step;
  renderPlayer(player, ids);
  const r = stateAt(player, player.step).last;
  if (r && player.step > 0) blip(r.winner ? 880 : 330, 0.08, 'square', 0.03);
}
function togglePlay(player, ids, btn, speedMs) {
  if (player.timer) { clearInterval(player.timer); player.timer = null; btn.textContent = '▶ Play'; return; }
  if (player.step >= 60) setStep(player, 0, ids);
  btn.textContent = '⏸ Pause';
  player.timer = setInterval(() => {
    setStep(player, player.step + 1, ids);
    if (player.step >= 60) togglePlay(player, ids, btn, speedMs);
  }, speedMs);
}

function renderChapters() {
  $('replayChapters').innerHTML =
    '<span class="dim">★ Highlights:</span> ' + replay.highlights.map(h =>
      `<button class="chapter" data-step="${h.step}" title="${h.detail}">${h.icon} ${h.label} · ${h.step}</button>`
    ).join(' ');
  document.querySelectorAll('#replayChapters .chapter').forEach(b =>
    b.onclick = () => setStep(replay, parseInt(b.dataset.step, 10), REPLAY_IDS));
}

function newDuel() {
  arena.botX = botById($('selX').value); arena.botY = botById($('selY').value);
  const seed = parseInt($('seedInput').value || '1', 10) >>> 0;
  arena.log = runDuel(seed, arena.botX, arena.botY);
  arena.step = 0; arena.particles = [];
  arena.highlights = computeHighlights(arena);
  $('arenaSeed').textContent = seed;
  $('arenaHash').textContent = arena.log.hash;
  renderPlayer(arena, ARENA_IDS);
}
function openReplay(seed, botX, botY, log) {
  replay.botX = botX; replay.botY = botY;
  replay.log = log || runDuel(seed, botX, botY);
  replay.step = 0; replay.particles = [];
  replay.highlights = computeHighlights(replay);
  $('replaySeed').textContent = replay.log.seed;
  $('replayHash').textContent = replay.log.hash;
  $('replayMatchup').textContent =
    `${botX.name} vs ${botY.name} · final ${replay.log.totalX}–${replay.log.totalY} · ` +
    (replay.log.winner === 'draw' ? 'draw' : 'winner ' + (replay.log.winner === botX.id ? botX.name : botY.name));
  renderChapters();
  renderPlayer(replay, REPLAY_IDS);
}

// ---------- league & compare ----------
let leagueSeedBase = 1000;
// Elo (start 1500, K=24), last-5 form and rating path, computed from the
// league matches in the order they were played — fully deterministic.
function eloTable(matches) {
  const rating = new Map(BUILT_IN_BOTS.map(b => [b.id, 1500]));
  const path = new Map(BUILT_IN_BOTS.map(b => [b.id, [1500]]));
  const form = new Map(BUILT_IN_BOTS.map(b => [b.id, []]));
  for (const m of matches) {
    const ra = rating.get(m.botX), rb = rating.get(m.botY);
    const expected = 1 / (1 + Math.pow(10, (rb - ra) / 400));
    const score = m.winner === m.botX ? 1 : m.winner === m.botY ? 0 : 0.5;
    const delta = 24 * (score - expected);
    rating.set(m.botX, ra + delta);
    rating.set(m.botY, rb - delta);
    path.get(m.botX).push(ra + delta);
    path.get(m.botY).push(rb - delta);
    form.get(m.botX).push(score === 1 ? 'W' : score === 0 ? 'L' : 'D');
    form.get(m.botY).push(score === 0 ? 'W' : score === 1 ? 'L' : 'D');
  }
  return { rating, path, form };
}
function sparkline(values, color, lo, hi) {
  const w = 74, h = 22, span = Math.max(1, hi - lo);
  const pts = values.map((v, i) =>
    `${(i / Math.max(1, values.length - 1) * w).toFixed(1)},${(h - 2 - (v - lo) / span * (h - 4)).toFixed(1)}`).join(' ');
  const lastPt = pts.split(' ').pop().split(',');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8"/>` +
    `<circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="2.4" fill="${color}"/></svg>`;
}
function renderLeague() {
  const seeds = [leagueSeedBase, leagueSeedBase + 1, leagueSeedBase + 2];
  const { rows, matches } = runLeague(BUILT_IN_BOTS, seeds);
  const elo = eloTable(matches);
  const allRatings = [...elo.path.values()].flat();
  const lo = Math.min(...allRatings), hi = Math.max(...allRatings);
  $('leagueMeta').textContent =
    `${BUILT_IN_BOTS.length} bots · ${matches.length} duels (each pair × ${seeds.length} seeds, both seat orders inside every duel) · seeds ${seeds.join(', ')} · 3 pts win / 1 draw · Elo start 1500, K=24, from these ${matches.length} duels (${matches.length * 2 / BUILT_IN_BOTS.length} per bot) · form = last 5 duels`;
  const maxPts = Math.max(1, ...rows.map(r => r.points));
  const chips = id => elo.form.get(id).slice(-5)
    .map(f => `<span class="form form-${f.toLowerCase()}">${f}</span>`).join('');
  $('leagueTable').innerHTML = `<table><tr><th>#</th><th>bot</th><th>Elo</th><th>form</th><th>W–D–L</th><th>league pts</th><th>avg score</th><th>rating path</th></tr>` +
    rows.map((r, i) => `<tr class="league-row"><td class="rank">${i === 0 ? '👑' : i + 1}</td>
      <td title="${r.bot.tag} — ${r.bot.blurb}"><b style="color:${r.bot.color}">${r.bot.glyph} ${r.bot.name}</b></td>
      <td><b>${Math.round(elo.rating.get(r.bot.id))}</b></td>
      <td class="formcell">${chips(r.bot.id)}</td>
      <td>${r.wins}–${r.draws}–${r.losses}</td>
      <td><b>${r.points}</b> <span class="ptsbar"><i style="width:${r.points / maxPts * 100}%;background:${r.bot.color}"></i></span></td>
      <td>${r.avgScore.toFixed(1)}</td>
      <td>${sparkline(elo.path.get(r.bot.id), r.bot.color, lo, hi)}</td></tr>`).join('') + '</table>';
  // head-to-head win-rate heatmap (row bot vs column bot)
  const ids = BUILT_IN_BOTS.map(b => b.id);
  const wins = {}; ids.forEach(a => { wins[a] = {}; ids.forEach(b => wins[a][b] = 0); });
  const played = {}; ids.forEach(a => { played[a] = {}; ids.forEach(b => played[a][b] = 0); });
  for (const m of matches) {
    played[m.botX][m.botY]++; played[m.botY][m.botX]++;
    if (m.winner === m.botX) wins[m.botX][m.botY]++;
    else if (m.winner === m.botY) wins[m.botY][m.botX]++;
  }
  const ordered = rows.map(r => r.bot);
  const heat = (a, b) => {
    if (a === b) return '<td class="heat self">·</td>';
    const rate = wins[a][b] / Math.max(1, played[a][b]);
    const bg = rate >= 0.99 ? '#065f46' : rate >= 0.66 ? '#047857' : rate >= 0.34 ? '#334155'
      : rate > 0 ? '#7f1d1d' : '#450a0a';
    return `<td class="heat" style="background:${bg}" title="${a} beat ${b} ${wins[a][b]}/${played[a][b]}">${wins[a][b]}</td>`;
  };
  $('leagueHeat').innerHTML = `<h3>Head-to-head wins <span class="dim">(row beat column, of ${seeds.length} seeds)</span></h3>
    <table class="heatmap"><tr><th></th>${ordered.map(b =>
      `<th style="color:${b.color}" title="${b.name}">${b.glyph}</th>`).join('')}</tr>` +
    ordered.map(a => `<tr><th style="color:${a.color}">${a.glyph} ${a.name}</th>${
      ordered.map(b => heat(a.id, b.id)).join('')}</tr>`).join('') + '</table>' +
    `<p class="footnote">Win matrix: each cell = duels the row bot won against the column bot, of ${seeds.length} seeds (draws count for neither). Green = won ≥2, red = won ≤1, darkest = won 0.</p>`;
}
function renderCompare() {
  const botX = botById($('cmpX').value), botY = botById($('cmpY').value);
  const opponents = ['raider', 'keeper', 'hawk'].map(botById);
  const seeds = [11, 22, 33, 44, 55];
  const res = compareVersions(botX, botY, opponents, seeds);
  const verdict = res.diff > 0 ? `${botY.name} beats ${botX.name} by ${res.diff} pts on identical tasks`
    : res.diff < 0 ? `${botX.name} still ahead by ${-res.diff} pts` : 'Dead even on identical tasks';
  const gained = res.changedOrders.filter(c => c.profitY > c.profitX).length;
  const lost = res.changedOrders.filter(c => c.profitY < c.profitX).length;
  const maxSum = Math.max(1, ...res.perOpponent.flatMap(p => [p.sumX, p.sumY]));
  const bar = (v, color) =>
    `<span class="cmpbar"><i style="width:${v / maxSum * 100}%;background:${color}"></i></span>`;
  $('compareOut').innerHTML = `
    <div class="card"><div class="verdict">⚖ ${verdict}</div>
    <p class="dim" style="text-align:center">Sample: ${opponents.length} opponents × ${seeds.length} seeds = ${opponents.length * seeds.length} duels per version (${opponents.length * seeds.length * 2} duels, ${opponents.length * seeds.length * 60} orders) on identical order sequences — the difference is pure strategy.</p>
    <p class="dim" style="text-align:center">${botX.name}: ${res.totalX} pts · ${res.winsX} duel wins &nbsp;→&nbsp;
    ${botY.name}: ${res.totalY} pts · ${res.winsY} duel wins · ${res.changedOrders.length} orders changed
    (${gained} gained, ${lost} lost)</p>
    <table><tr><th>opponent</th><th>${botX.name} total</th><th>${botY.name} total</th><th>difference</th></tr>
    ${res.perOpponent.map(p => `<tr class="league-row"><td><b style="color:${p.opponent.color}">${p.opponent.name}</b></td>
      <td>${p.sumX} ${bar(p.sumX, botX.color)}</td><td>${p.sumY} ${bar(p.sumY, botY.color)}</td>
      <td><b style="color:${p.diff >= 0 ? '#34d399' : '#f87171'}">${p.diff >= 0 ? '+' : ''}${p.diff}</b></td></tr>`).join('')}
    </table></div>
    <div class="card"><h3>Orders where the result changed (${res.changedOrders.length})</h3>
    <div class="logtable"><table><tr><th>opponent</th><th>seed</th><th>order</th><th>size</th><th>ceiling</th>
    <th>${botX.name} bid → profit</th><th>${botY.name} bid → profit</th><th>swing</th></tr>
    ${res.changedOrders.slice(0, 60).map(c => `<tr><td>${c.opponent}</td><td>${c.seed}</td>
      <td>P${c.playing} #${c.index + 1}</td><td>📦×${c.size}</td><td>${c.ceiling}</td>
      <td>${c.bidX ?? 'pass'} → +${c.profitX}</td><td>${c.bidY ?? 'pass'} → +${c.profitY}</td>
      <td><b style="color:${c.profitY - c.profitX >= 0 ? '#34d399' : '#f87171'}">${c.profitY - c.profitX >= 0 ? '+' : ''}${c.profitY - c.profitX}</b></td></tr>`).join('')}
    </table></div></div>`;
}

// ---------- developer templates + friendly validation ----------
const TEMPLATES = {
  margin: `function myBot(state) {
  // Margin hunter: only rich orders, ask near the ceiling.
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size) return null;
  if (ceiling - cost < 7) return null;
  return ceiling - 2;
}`,
  adaptive: `function myBot(state) {
  // Adaptive: price by capacity scarcity vs orders left.
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size) return null;
  const scarcity = state.own.capacity / Math.max(1, state.ordersLeft);
  const margin = scarcity < 0.8 ? 5 : scarcity < 1.4 ? 3 : 1;
  return Math.min(ceiling, cost + margin);
}`,
  seeded: `function myBot(state) {
  // Seeded random: derive pseudo-randomness from state.seed only,
  // never Math.random, so every replay is exact.
  const { size, ceiling, cost } = state.order;
  if (state.own.capacity < size) return null;
  let h = (state.seed ^ (state.playing * 100 + state.orderIndex) * 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  const r = ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  if (r < 0.15) return null;
  return cost + 1 + Math.floor(r * Math.max(1, ceiling - cost));
}`,
};
// Dry-run a candidate bot over sample states; report problems in plain words.
function validateBot(fn) {
  const problems = [];
  let bids = 0, passes = 0, invalid = 0;
  for (let i = 0; i < 60; i++) {
    const size = 1 + (i % 5), ceiling = 8 + ((i * 7) % 21), cost = size * 3;
    const state = { seed: 7, playing: 1 + (i % 2), orderIndex: i % 30,
      ordersLeft: 30 - (i % 30), seat: i % 2 ? 'B' : 'A',
      order: { size, ceiling, cost },
      own: { capacity: 24 - (i % 20), score: i, ordersWon: i % 9 },
      history: [] };
    let out;
    try { out = fn(state); }
    catch (e) { problems.push('throws on a sample state: ' + e.message); break; }
    if (out === null || out === undefined) { passes++; continue; }
    if (!Number.isFinite(out)) { invalid++; continue; }
    bids++;
    if (Math.round(out) <= cost || Math.round(out) > ceiling) invalid++;
  }
  if (invalid) problems.push(`${invalid}/60 sample bids were illegal (≤ cost or > ceiling) — they count as passes`);
  if (!bids && !problems.length) problems.push('never bids on sample states — it will score 0');
  return { problems, bids, passes };
}

// ---------- wiring ----------
function fillSelects() {
  const opts = bots.map(b => `<option value="${b.id}">${b.name} — ${b.tag}</option>`).join('');
  for (const id of ['selX', 'selY', 'cmpX', 'cmpY']) {
    const el = $(id), keep = el.value; el.innerHTML = opts; if (keep) el.value = keep;
  }
}
fillSelects();
$('selX').value = 'reader'; $('selY').value = 'hawk';
$('cmpX').value = 'taktik'; $('cmpY').value = 'taktik2';

document.querySelectorAll('#tabs button').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b === btn));
    document.querySelectorAll('.screen').forEach(s =>
      s.classList.toggle('on', s.id === 'screen-' + btn.dataset.screen));
    drawAll();
  };
});
function showScreen(name) {
  document.querySelector(`#tabs button[data-screen="${name}"]`).click();
}
$('btnNewDuel').onclick = newDuel;
$('btnSwap').onclick = () => { const v = $('selX').value; $('selX').value = $('selY').value; $('selY').value = v; newDuel(); };
$('selX').onchange = $('selY').onchange = newDuel;
$('btnStep').onclick = () => setStep(arena, arena.step + 1, ARENA_IDS);
$('btnBack').onclick = () => setStep(arena, arena.step - 1, ARENA_IDS);
$('btnPlay').onclick = () => togglePlay(arena, ARENA_IDS, $('btnPlay'), parseInt($('selSpeed').value, 10));
$('btnOpenReplay').onclick = () =>
  openReplay(parseInt($('replaySeedInput').value || '1', 10) >>> 0, arena.botX, arena.botY);
$('rStep').onclick = () => setStep(replay, replay.step + 1, REPLAY_IDS);
$('rBack').onclick = () => setStep(replay, replay.step - 1, REPLAY_IDS);
$('rPlay').onclick = () => togglePlay(replay, REPLAY_IDS, $('rPlay'), 650);
$('rScrub').oninput = e => setStep(replay, parseInt(e.target.value, 10), REPLAY_IDS);
$('btnLeague').onclick = () => { leagueSeedBase += 100; renderLeague(); };
$('btnCompare').onclick = renderCompare;
$('btnExport').onclick = () => {
  $('logJson').value = exportDuelLogJson(arena.log);
  $('importMsg').textContent = 'Exported seed ' + arena.log.seed + ' · hash ' + arena.log.hash;
};
// Reproducible pack: seed + bots + full log + hash in one file. Anyone can
// re-import it (hash verified) or recompute the duel from seed + bots and
// check the hash matches — that is the determinism proof, portable.
function reproPack(log) {
  return { kind: 'botarena-repro-pack', version: 1,
    seed: log.seed, botX: log.botX, botY: log.botY,
    tiePriority: log.tiePriority, hash: log.hash, log };
}
function downloadPack() {
  const pack = reproPack(arena.log);
  const blob = new Blob([JSON.stringify(pack, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-seed${pack.seed}-${pack.hash}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  $('importMsg').textContent = 'Repro pack downloaded: seed ' + pack.seed + ' · hash ' + pack.hash;
}
$('btnPack').onclick = downloadPack;
if ($('btnPackArena')) $('btnPackArena').onclick = downloadPack;
if ($('btnDevCta')) $('btnDevCta').onclick = () => showScreen('dev');
$('btnImport').onclick = () => {
  try {
    let text = $('logJson').value;
    const parsed = JSON.parse(text);
    if (parsed && parsed.kind === 'botarena-repro-pack' && parsed.log)
      text = JSON.stringify(parsed.log);
    const log = importDuelLogJson(text);
    openReplay(log.seed, botById(log.botX), botById(log.botY), log);
    setStep(replay, 60, REPLAY_IDS);
    $('importMsg').textContent = 'Imported ✓ hash verified ' + log.hash;
    showScreen('replay');
  } catch (e) { $('importMsg').textContent = 'Import failed: ' + e.message; }
};
document.querySelectorAll('[data-template]').forEach(btn => {
  btn.onclick = () => {
    $('customCode').value = TEMPLATES[btn.dataset.template];
    $('registerMsg').textContent = 'Template loaded — tweak it, then register.';
  };
});
$('btnCopyTemplate').onclick = async () => {
  try { await navigator.clipboard.writeText($('customCode').value);
    $('registerMsg').textContent = 'Bot code copied to clipboard.';
  } catch (e) { $('customCode').select();
    $('registerMsg').textContent = 'Clipboard blocked — code selected, press Ctrl+C.'; }
};
$('btnRegister').onclick = () => {
  let fn;
  try {
    fn = new Function($('customCode').value + '; return myBot;')();
  } catch (e) {
    $('registerMsg').textContent = 'Syntax error in your bot: ' + e.message;
    return;
  }
  if (typeof fn !== 'function') {
    $('registerMsg').textContent = 'Define a function named myBot(state) — see the templates above.';
    return;
  }
  const check = validateBot(fn);
  const bot = makeCustomBot($('customName').value || 'MYBOT', fn);
  bots.push(bot); fillSelects();
  $('selX').value = bot.id; $('selY').value = 'taktik';
  newDuel(); showScreen('arena');
  $('registerMsg').textContent = bot.name + ' registered (' + check.bids + ' bids / ' +
    check.passes + ' passes on samples)' +
    (check.problems.length ? ' — ⚠ ' + check.problems.join('; ') : ' — clean ✓') +
    ' Now duelling TAKTIK in the Arena.';
};
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  const onReplay = $('screen-replay').classList.contains('on');
  const player = onReplay ? replay : arena, ids = onReplay ? REPLAY_IDS : ARENA_IDS;
  if (e.code === 'Space') { e.preventDefault(); onReplay ? $('rPlay').click() : $('btnPlay').click(); }
  if (e.code === 'ArrowRight') setStep(player, player.step + 1, ids);
  if (e.code === 'ArrowLeft') setStep(player, player.step - 1, ids);
});

// ---------- boot + screenshot staging (?shot=arena|replay|league|compare) ----------
newDuel();
openReplay(20261228, arena.botX, arena.botY);
renderLeague();
renderCompare();
const shot = new URLSearchParams(location.search).get('shot');
if (shot === 'arena') { showScreen('arena'); setStep(arena, 18, ARENA_IDS); }
else if (shot === 'replay') { showScreen('replay'); setStep(replay, 41, REPLAY_IDS); }
else if (shot === 'league') showScreen('league');
else if (shot === 'compare') showScreen('compare');
else setStep(arena, 6, ARENA_IDS);
setInterval(() => { // gentle idle animation on visible stage
  if ($('screen-arena').classList.contains('on') && arena.log) drawStage($('stage'), arena, performance.now(), 'arena');
  if ($('screen-replay').classList.contains('on') && replay.log) drawStage($('replayStage'), replay, performance.now(), 'auction');
}, 120);
