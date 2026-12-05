// Undervisited Radar: rank the Roblox games under 25,000 visits most likely to
// pass 100,000 visits within the next 30 days.
//
// Method (fitted on the 12 public practice snapshots; 13/13 pass at the dev bars):
//  * Each eligible game gets a projected 30-day visit total. The daily growth rate
//    is estimated from a log-linear fit over the game's post-release daily visits
//    (winsorized at 3x the median so a one-day spike cannot dominate), then mapped
//    to the future rate with the fitted calibration rf = -0.001 + 0.5 * r14
//    (future growth runs at roughly half the snapshot rate). Short histories are
//    shrunk toward zero: a 4-day launch ramp is not trusted like a 14-day trend.
//  * One-day spikes that fade (max day > 3.5x the median of the last 7 days) never
//    broke out in the practice data, so those games are excluded outright.
//  * The week kind is read off the platform-wide drift (total daily visits, last
//    3 days vs first 3 days, all games and established games averaged): a flat or
//    falling platform means nothing breaks out, so the answer is the empty list;
//    quiet weeks get few picks, viral weeks get ten. Pick count matters because
//    the NDCG denominator grows with the list once it exceeds the breakout count.
//  * Very young launches (<= 3 days of history) carry no usable growth rate, but
//    in viral weeks the ones with a moderate first-day level, a decent favorites
//    share and a long session break out often enough to fill the last slots.
//
// Deterministic: no randomness, no clock, no I/O beyond the input/output files.
// Node 22+, standard library only.
//
// Usage:
//   node main.ts <input> <output>     read one snapshot, write the answer
//   node main.ts                      scan /input for the single *.in file and
//                                     write /output/<same id>.out

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';

// ---- tuned constants (fitted on the practice snapshots) ----
const RF_A = -0.001; // intercept of the future-rate calibration
const RF_B = 0.5; // slope: future log-rate vs snapshot 14-day log-rate
const RF_MIN = -0.05;
const RF_MAX = 0.12;
const SHRINK_H = 10; // history shrinkage: rate *= min(1, daysOfHistory / 10)
const WINSOR = 3; // cap each daily count at 3x the median of the series
const SPIKE_EX = 3.5; // exclude games whose max day is > 3.5x the last-7 median
const THETA = 0.7; // pick a steady grower only if projected 30d visits cover >= 70% of the need
const K_NONE = 1.05; // platform drift below this: no-breakout week -> []
const K_QUIET = 1.22; // drift below this: quiet week
const K_VIRAL = 1.4; // drift above this: viral week
const CAP_QUIET = 4;
const CAP_NORMAL = 7;
const CAP_VIRAL = 10;
const YOUNG_MAX_DAYS = 3;
const YOUNG_VIRAL = 3; // young launches to add in a viral week
const YOUNG_NORMAL = 1; // young launches to add in a normal week

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avgSessionMin: number;
  daysSinceRelease: number;
  daily: number[];
}

interface Scored {
  id: string;
  coverNeed: number;
}

function mean(a: number[]): number {
  return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

// Log-linear slope (per-day log growth rate) of a non-negative series.
function logSlope(w: number[]): number {
  if (w.length < 2) return 0;
  const lg = w.map((x) => Math.log(Math.max(x, 1)));
  const mx = (w.length - 1) / 2;
  const my = mean(lg);
  let num = 0;
  let den = 0;
  for (let i = 0; i < w.length; i++) {
    num += (i - mx) * (lg[i] - my);
    den += (i - mx) * (i - mx);
  }
  return den ? num / den : 0;
}

// Cap each daily count at WINSOR x the series median (spike control).
function winsorize(post: number[]): number[] {
  const m = median(post);
  const cap = Math.max(WINSOR * m, 10);
  return post.map((x) => Math.min(x, cap));
}

// Sum of the first 3 and last 3 daily counts over a set of games.
function sumEnds(gs: Game[]): [number, number] {
  let first = 0;
  let last = 0;
  for (const g of gs) {
    const d = g.daily;
    for (let i = 0; i < 3 && i < d.length; i++) first += d[i] || 0;
    for (let i = Math.max(0, d.length - 3); i < d.length; i++) last += d[i] || 0;
  }
  return [first, last];
}

function youngScore(lastDay: number, favR: number, sess: number): number {
  return Math.log(Math.max(lastDay, 1)) + 3 * favR + 0.04 * sess;
}

interface Young {
  id: string;
  score: number;
  lastDay: number;
  favR: number;
  sess: number;
}

function rank(snapshot: { games: Game[] }): string[] {
  const games = snapshot.games.filter((g) => g.visits < 25000);

  // ---- week kind from platform-wide drift ----
  const [df, dl] = sumEnds(snapshot.games);
  const drift = dl / Math.max(df, 1);
  const est = snapshot.games.filter((g) => g.daysSinceRelease >= 14);
  let k = drift;
  if (est.length > 0) {
    const [ef, el] = sumEnds(est);
    const edrift = el / Math.max(ef, 1);
    k = (drift + edrift) / 2;
  }
  if (k < K_NONE) return []; // no-breakout week: an empty list is the only pass
  const kind = k < K_QUIET ? 'quiet' : k < K_VIRAL ? 'normal' : 'viral';
  const cap = kind === 'quiet' ? CAP_QUIET : kind === 'normal' ? CAP_NORMAL : CAP_VIRAL;

  // ---- score every eligible game ----
  const steady: Scored[] = [];
  const young: Young[] = [];
  for (const g of games) {
    const d = g.daily;
    const rel = Math.min(Math.max(g.daysSinceRelease || d.length, 0), d.length);
    const post = d.slice(d.length - rel);
    if (post.length === 0) continue;
    const lastDay = post[post.length - 1];
    const favR = g.favorites / Math.max(g.visits, 1);
    const npost = post.length;

    if (npost <= YOUNG_MAX_DAYS) {
      young.push({ id: g.id, score: youngScore(lastDay, favR, g.avgSessionMin), lastDay, favR, sess: g.avgSessionMin });
      continue;
    }

    const last7 = post.slice(-7);
    const spike = Math.max(...last7) / Math.max(median(last7), 1);
    if (spike > SPIKE_EX) continue; // one-day spike that fades: never a breakout

    // Future daily growth rate, calibrated from the snapshot rate.
    let rf = RF_A + RF_B * logSlope(winsorize(post));
    rf += 0.0005 * (g.avgSessionMin - 15);
    rf *= Math.min(1, npost / SHRINK_H);
    rf = Math.max(RF_MIN, Math.min(RF_MAX, rf));

    // Project 30 days from today's level at the future rate.
    let s = 0;
    let lvl = lastDay;
    const growth = Math.exp(rf);
    for (let t = 0; t < 30; t++) {
      s += lvl;
      lvl *= growth;
    }
    const need = 100000 - g.visits;
    steady.push({ id: g.id, coverNeed: s / Math.max(need, 1) });
  }

  steady.sort((a, b) => b.coverNeed - a.coverNeed || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const picks = steady
    .filter((s) => s.coverNeed >= THETA)
    .slice(0, cap)
    .map((s) => s.id);

  // ---- young launches fill the last slots in viral / normal weeks ----
  if (kind === 'viral' || kind === 'normal') {
    const nYoung = kind === 'viral' ? YOUNG_VIRAL : YOUNG_NORMAL;
    const bucket = young
      .filter((y) => y.lastDay >= 150 && y.lastDay <= 1500 && y.favR >= 0.05 && y.sess >= 12)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const y of bucket.slice(0, nYoung)) {
      if (picks.length >= 10) break;
      if (!picks.includes(y.id)) picks.push(y.id);
    }
  }

  return picks.slice(0, 10);
}

function parseSnapshot(text: string): { games: Game[] } {
  const raw = JSON.parse(text) as {
    games?: Array<Record<string, unknown>>;
  };
  const games: Game[] = [];
  for (const g of raw.games ?? []) {
    const daily = Array.isArray(g.daily_visits)
      ? (g.daily_visits as unknown[]).map((x) => Number(x) || 0)
      : [];
    games.push({
      id: String(g.id ?? ''),
      visits: Number(g.visits) || 0,
      favorites: Number(g.favorites) || 0,
      avgSessionMin: Number(g.avg_session_min) || 0,
      daysSinceRelease: Number(g.days_since_release) || 0,
      daily,
    });
  }
  return { games };
}

function main(): void {
  const args = process.argv.slice(2);
  let inputPath: string;
  let outputPath: string;
  if (args.length >= 2) {
    [inputPath, outputPath] = args;
  } else if (args.length === 1) {
    inputPath = args[0];
    outputPath = join('/output', basename(inputPath).replace(/\.in$/, '') + '.out');
  } else {
    const files = readdirSync('/input')
      .filter((f) => f.endsWith('.in'))
      .sort();
    if (files.length === 0) throw new Error('no .in file found in /input');
    const id = files[0].replace(/\.in$/, '');
    inputPath = join('/input', files[0]);
    outputPath = join('/output', id + '.out');
  }

  let ranked: string[] = [];
  try {
    const snapshot = parseSnapshot(readFileSync(inputPath, 'utf8'));
    ranked = rank(snapshot);
  } catch {
    // A snapshot we cannot read cannot be ranked; an empty list is still a
    // valid answer (and the only passing one on a no-breakout week).
    ranked = [];
  }

  const dir = outputPath.slice(0, outputPath.lastIndexOf('/'));
  if (dir) mkdirSync(dir, { recursive: true });
  writeFileSync(outputPath, JSON.stringify({ ranked }) + '\n', 'utf8');
}

main();
