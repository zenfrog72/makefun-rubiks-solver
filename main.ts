// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Own two-phase (Kociemba) solver with extended search, multi-view solving and
// deterministic node budgets. Tables are generated at runtime; nothing is read
// from the clock, so two runs write byte-identical outputs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model ----------
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
function compose(a, b) { // cube a then move-cubie b
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const ID = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
const MOVES = [];
for (let f = 0; f < 6; f++) { let c = ID; for (let p = 0; p < 3; p++) { c = compose(c, BASIC[f]); MOVES.push(c); } }
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invMove = (m) => ((m / 3) | 0) * 3 + ((m % 3) === 1 ? 1 : 2 - (m % 3));
function applyMoves(cubie, moves) { let c = cubie; for (const m of moves) c = compose(c, MOVES[m]); return c; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function inverseCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------- facelet parsing ----------
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function parseFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((j) => s[j]);
    let ori = 0;
    while (cols[ori] !== 'U' && cols[ori] !== 'D') ori++;
    co[i] = ori;
    const key = [cols[ori], cols[(ori + 1) % 3], cols[(ori + 2) % 3]].join('');
    cp[i] = CORNER_COLOR.indexOf(key);
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    if (j >= 0) { ep[i] = j; eo[i] = 0; } else { ep[i] = EDGE_COLOR.indexOf(b + a); eo[i] = 1; }
  }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
const C = [];
for (let n = 0; n < 13; n++) { C.push([]); for (let k = 0; k < 13; k++) C[n][k] = (k === 0 || k === n) ? 1 : (k > n ? 0 : 0); }
for (let n = 1; n < 13; n++) for (let k = 1; k < n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
function getTwist(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function getFlip(c) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
function getSlice(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(11 - i);
  pos.sort((a, b) => a - b);
  return C[pos[3]][4] + C[pos[2]][3] + C[pos[1]][2] + C[pos[0]][1];
}
function permRank(p) {
  let r = 0; const n = p.length;
  for (let i = 0; i < n; i++) {
    let cnt = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    let f = 1; for (let k = 2; k <= n - 1 - i; k++) f *= k;
    r += cnt * f;
  }
  return r;
}
function permUnrank(r, n) {
  const p = new Array(n); const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    let f = 1; for (let k = 2; k <= n - 1 - i; k++) f *= k;
    const idx = (r / f) | 0; r -= idx * f;
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}
const getCornerPerm = (c) => permRank(c.cp);
const getEdgePerm = (c) => permRank(c.ep.slice(0, 8));
const getSlicePerm = (c) => permRank(c.ep.slice(8).map((e) => e - 8));

function cubieFromTwist(t) { const c = { cp: ID.cp.slice(), co: new Array(8), ep: ID.ep.slice(), eo: ID.eo.slice() }; let s = 0; for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; return c; }
function cubieFromFlip(t) { const c = { cp: ID.cp.slice(), co: ID.co.slice(), ep: ID.ep.slice(), eo: new Array(12) }; let s = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; s += c.eo[i]; t = (t / 2) | 0; } c.eo[11] = s % 2; return c; }
function cubieFromSlice(r) {
  const c = { cp: ID.cp.slice(), co: ID.co.slice(), ep: new Array(12), eo: ID.eo.slice() };
  const q = [0, 0, 0, 0]; let rem = r;
  for (let k = 4; k >= 1; k--) { let v = k - 1; while (C[v + 1][k] <= rem) v++; q[k - 1] = v; rem -= C[v][k]; }
  const slicePos = new Set(q.map((x) => 11 - x));
  let se = 8, ue = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = slicePos.has(i) ? se++ : ue++;
  return c;
}
function cubieFromCornerPerm(r) { const c = { cp: permUnrank(r, 8), co: ID.co.slice(), ep: ID.ep.slice(), eo: ID.eo.slice() }; return c; }
function cubieFromEdgePerm(r) { const c = { cp: ID.cp.slice(), co: ID.co.slice(), ep: permUnrank(r, 8).concat([8, 9, 10, 11]), eo: ID.eo.slice() }; return c; }
function cubieFromSlicePerm(r) { const c = { cp: ID.cp.slice(), co: ID.co.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(r, 4).map((e) => e + 8)), eo: ID.eo.slice() }; return c; }

function buildMoveTable(size, fromCoord, getCoord) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const cubie = fromCoord(i);
    for (let m = 0; m < 18; m++) table[i * 18 + m] = getCoord(compose(cubie, MOVES[m]));
  }
  return table;
}
const twistMove = buildMoveTable(2187, cubieFromTwist, getTwist);
const flipMove = buildMoveTable(2048, cubieFromFlip, getFlip);
const sliceMove = buildMoveTable(495, cubieFromSlice, getSlice);
const cornerMove = buildMoveTable(40320, cubieFromCornerPerm, getCornerPerm);
const edgeMove = buildMoveTable(40320, cubieFromEdgePerm, getEdgePerm);
const slicePermMove = buildMoveTable(24, cubieFromSlicePerm, getSlicePerm);

// ---------- pruning tables (BFS) ----------
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
function buildPrune(sizeA, tableA, sizeB, tableB, moves) {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  dist[0] = 0;
  let frontier = [0];
  let d = 0;
  while (frontier.length) {
    const next = [];
    for (const idx of frontier) {
      const a = (idx / sizeB) | 0, b = idx % sizeB;
      for (const m of moves) {
        const nidx = tableA[a * 18 + m] * sizeB + tableB[b * 18 + m];
        if (dist[nidx] === -1) { dist[nidx] = d + 1; next.push(nidx); }
      }
    }
    frontier = next; d++;
  }
  return dist;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const pruneTS = buildPrune(2187, twistMove, 495, sliceMove, ALL_MOVES);
const pruneFS = buildPrune(2048, flipMove, 495, sliceMove, ALL_MOVES);
const pruneCS = buildPrune(40320, cornerMove, 24, slicePermMove, PHASE2_MOVES);
const pruneES = buildPrune(40320, edgeMove, 24, slicePermMove, PHASE2_MOVES);
const pruneC = buildPrune(40320, cornerMove, 1, new Int32Array(18), ALL_MOVES);

// Phase-2 exact BFS table from solved state, depth P2_DEPTH: sorted keys with dist + step move.
const P2_DEPTH = 8;
const p2Table = (() => {
  const packed = [0]; // key*512 + step*16 + dist ; solved: key 0, step 0, dist 0
  let visited = new Float64Array([0]);
  let frontier = [0]; // keys
  for (let d = 1; d <= P2_DEPTH; d++) {
    const candArr = new Float64Array(frontier.length * PHASE2_MOVES.length);
    let ci = 0;
    for (const key of frontier) {
      const sp = key % 24; const tmp = (key - sp) / 24; const ep = tmp % 40320; const cp = (tmp - ep) / 40320;
      for (const m of PHASE2_MOVES) {
        const nkey = (cornerMove[cp * 18 + m] * 40320 + edgeMove[ep * 18 + m]) * 24 + slicePermMove[sp * 18 + m];
        candArr[ci++] = nkey * 512 + invMove(m) * 16 + d;
      }
    }
    candArr.sort();
    const newKeys = [];
    let vi = 0;
    let prevKey = -1;
    for (let i = 0; i < candArr.length; i++) {
      const key = Math.floor(candArr[i] / 512);
      if (key === prevKey) continue;
      prevKey = key;
      while (vi < visited.length && visited[vi] < key) vi++;
      if (vi < visited.length && visited[vi] === key) continue;
      newKeys.push(key);
      packed.push(candArr[i]);
    }
    const merged = new Float64Array(visited.length + newKeys.length);
    let a = 0, b = 0, k = 0;
    while (a < visited.length && b < newKeys.length) merged[k++] = visited[a] < newKeys[b] ? visited[a++] : newKeys[b++];
    while (a < visited.length) merged[k++] = visited[a++];
    while (b < newKeys.length) merged[k++] = newKeys[b++];
    visited = merged;
    frontier = newKeys;
  }
  const all = Float64Array.from(packed).sort();
  const keys = new Float64Array(all.length);
  const dists = new Int8Array(all.length);
  const steps = new Int8Array(all.length);
  for (let i = 0; i < all.length; i++) {
    const v = all[i];
    dists[i] = v % 16;
    steps[i] = Math.floor(v / 16) % 32;
    keys[i] = Math.floor(v / 512);
  }
  return { keys, dists, steps };
})();
function p2Lookup(cp, ep, sp) {
  const key = (cp * 40320 + ep) * 24 + sp;
  const keys = p2Table.keys;
  let lo = 0, hi = keys.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] === key) return mid;
    if (keys[mid] < key) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

// ---------- search ----------
const axisOf = (m) => ((m / 3) | 0) % 3; // U/D=0? faces U0 R1 F2 D3 L4 B5 -> axis pairs (0,3)(1,4)(2,5)
function moveAllowed(m, prevFace, prevAxis) {
  const f = (m / 3) | 0;
  if (f === prevFace) return false;
  if (axisOf(m) === prevAxis && f < prevFace) return false;
  return true;
}
const FACE_OF = Array.from({ length: 18 }, (_, m) => (m / 3) | 0);
const AXIS_OF = Array.from({ length: 18 }, (_, m) => axisOf(m));
const ALLOWED1 = []; // per prevFace+1: moves for phase1
const ALLOWED2 = []; // per prevFace+1: moves for phase2
for (let pf = -1; pf < 6; pf++) {
  const pa = pf < 0 ? -1 : pf % 3;
  ALLOWED1.push(ALL_MOVES.filter((m) => moveAllowed(m, pf, pa)));
  ALLOWED2.push(PHASE2_MOVES.filter((m) => moveAllowed(m, pf, pa)));
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function rank8(p, off) {
  let r = 0;
  for (let i = 0; i < 8; i++) { let cnt = 0; const v = p[off + i]; for (let j = i + 1; j < 8; j++) if (p[off + j] < v) cnt++; r += cnt * FACT[7 - i]; }
  return r;
}
function rank4(p, off) {
  let r = 0;
  for (let i = 0; i < 4; i++) { let cnt = 0; const v = p[off + i] - 8; for (let j = i + 1; j < 4; j++) if (p[off + j] - 8 < v) cnt++; r += cnt * FACT[3 - i]; }
  return r;
}

function solveTwoPhase(cubie, nodeBudget, maxTotal) {
  const t0 = getTwist(cubie), f0 = getFlip(cubie), s0 = getSlice(cubie);
  const cp0 = getCornerPerm(cubie);
  let nodes = 0;
  let best = null, bestLen = maxTotal + 1;
  const path2 = [];
  let aborted = false;
  const ep0 = cubie.ep.slice();
  const epScratchA = new Array(12), epScratchB = new Array(12);
  const hBuf = new Int16Array(18 * 48);
  const p2cache = new Map();
  const seenLeaf = new Map(); // state -> min phase1 depth seen

  let leafNodes = 0, leafCap = 0, leafAborted = false;
  const tt2 = new Int8Array(1 << 22);
  function dfs2(cp, ep, sp, depth, limit, prevFace, prevAxis) {
    if (aborted || leafAborted) return false;
    if (++nodes > nodeBudget) { aborted = true; return false; }
    if (++leafNodes > leafCap) { leafAborted = true; return false; }
    const h = Math.max(pruneCS[cp * 24 + sp], pruneES[ep * 24 + sp]);
    if (depth + h > limit) return false;
    if (h === 0) return true;
    const rem = limit - depth;
    if (rem <= P2_DEPTH) {
      const ti = p2Lookup(cp, ep, sp);
      if (ti < 0 || p2Table.dists[ti] > rem) return false;
      let c2 = cp, e2 = ep, s2 = sp, idx = ti;
      while (p2Table.dists[idx] > 0) {
        const st = p2Table.steps[idx];
        path2.push(st);
        c2 = cornerMove[c2 * 18 + st]; e2 = edgeMove[e2 * 18 + st]; s2 = slicePermMove[s2 * 18 + st];
        idx = p2Lookup(c2, e2, s2);
      }
      return true;
    }
    const key = (Math.imul(cp * 40320 + ep, 2654435761) >>> 8) & 0x3fffff;
    const seen = tt2[key];
    if (seen > rem) return false;
    for (const m of ALLOWED2[prevFace + 1]) {
      const ncp = cornerMove[cp * 18 + m], nep = edgeMove[ep * 18 + m], nsp = slicePermMove[sp * 18 + m];
      if (depth + 1 + Math.max(pruneCS[ncp * 24 + nsp], pruneES[nep * 24 + nsp]) > limit) continue;
      path2.push(m);
      if (dfs2(ncp, nep, nsp, depth + 1, limit, FACE_OF[m], AXIS_OF[m])) return true;
      path2.pop();
      if (aborted || leafAborted) return false;
    }
    if (!leafAborted && rem + 1 > seen) tt2[key] = rem + 1;
    return false;
  }
  function phase2(cp, ep, sp, limit, cap) {
    const key = (cp * 40320 + ep) * 24 + sp;
    const cached = p2cache.get(key);
    if (cached) {
      if (cached[1] && cached[1].length <= limit) return cached[1];
      if (!cached[1] && limit <= cached[0]) return null;
    }
    let found = null;
    path2.length = 0;
    leafNodes = 0; leafAborted = false; leafCap = cap;
    if (dfs2(cp, ep, sp, 0, limit, -1, -1)) found = path2.slice();
    if (aborted) return null;
    if (!leafAborted) p2cache.set(key, [found ? found.length - 1 : limit, found]);
    return found;
  }

  const leaves = [];
  const path1 = [];
  function enum1(t, f, s, cp, depth, bound, prevFace, prevAxis, h) {
    if (aborted) return;
    if (++nodes > nodeBudget) { aborted = true; return; }
    if (depth + h > bound) return;
    if (depth + Math.max(h, pruneC[cp]) >= bestLen) return;
    if (t === 0 && f === 0 && s === 0) {
      // reconstruct ep at this leaf from path1 (cheaper than copying per node)
      let epA = epScratchA, epB = epScratchB;
      for (let i = 0; i < 12; i++) epA[i] = ep0[i];
      for (const m of path1) {
        const mv = MOVES[m];
        for (let i = 0; i < 12; i++) epB[i] = epA[mv.ep[i]];
        const tmp = epA; epA = epB; epB = tmp;
      }
      const ep = epA;
      const epCoord = rank8(ep, 0), spCoord = rank4(ep, 8);
      const key = (cp * 40320 + epCoord) * 24 + spCoord;
      const prev = seenLeaf.get(key);
      if (prev === undefined || depth < prev) {
        seenLeaf.set(key, depth);
        let h2 = Math.max(pruneCS[cp * 24 + spCoord], pruneES[epCoord * 24 + spCoord]);
        const ti = p2Lookup(cp, epCoord, spCoord);
        if (ti >= 0) h2 = p2Table.dists[ti];
        leaves.push({ lb: depth + h2, depth, cp, epCoord, spCoord, path: path1.slice() });
      }
      return;
    }
    if (depth === bound) return;
    for (const m of ALLOWED1[prevFace + 1]) {
      const nt = twistMove[t * 18 + m], nf = flipMove[f * 18 + m], ns = sliceMove[s * 18 + m];
      const nh = Math.max(pruneTS[nt * 495 + ns], pruneFS[nf * 495 + ns]);
      if (depth + 1 + nh > bound) continue;
      path1.push(m);
      enum1(nt, nf, ns, cornerMove[cp * 18 + m], depth + 1, bound, FACE_OF[m], AXIS_OF[m], nh);
      path1.pop();
      if (aborted) return;
    }
  }

  const h0 = Math.max(pruneTS[t0 * 495 + s0], pruneFS[f0 * 495 + s0]);
  for (let b1 = h0; b1 <= 16 && !aborted; b1++) {
    if (best && b1 > bestLen - 4) break;
    leaves.length = 0;
    path1.length = 0;
    enum1(t0, f0, s0, cp0, 0, b1, -1, -1, h0);
    leaves.sort((a, b) => a.lb - b.lb || a.depth - b.depth);
    for (const cap of [3000, 40000, 400000]) {
      for (const leaf of leaves) {
        if (leaf.lb >= bestLen) break;
        const sol2 = phase2(leaf.cp, leaf.epCoord, leaf.spCoord, bestLen - 1 - leaf.depth, cap);
        if (sol2) {
          const merged = simplify(leaf.path.concat(sol2));
          if (merged.length < bestLen) { bestLen = merged.length; best = merged; }
        }
        if (aborted) break;
      }
      if (aborted) break;
    }

  }
  return { solution: best, nodes };
}

// ---------- rotations (multi-view) ----------
// Facelet 3D coords derived from cubie tables.
const CORNER_POS = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const EDGE_POS = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const faceletCoord = new Array(54);
for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) {
  const fi = CORNER_FACELET[i][n];
  faceletCoord[fi] = { pos: CORNER_POS[i], normal: FACE_NORMAL[(fi / 9) | 0] };
}
for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) {
  const fi = EDGE_FACELET[i][n];
  faceletCoord[fi] = { pos: EDGE_POS[i], normal: FACE_NORMAL[(fi / 9) | 0] };
}
for (let fc = 0; fc < 6; fc++) faceletCoord[9 * fc + 4] = { pos: FACE_NORMAL[fc], normal: FACE_NORMAL[fc] };
const coordKey = (p, n) => p.join(',') + '|' + n.join(',');
const coordToFacelet = new Map();
faceletCoord.forEach((c, i) => coordToFacelet.set(coordKey(c.pos, c.normal), i));
function rotationPerm(rot) { // rot: [x,y,z] -> [x',y',z']
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const c = faceletCoord[i];
    perm[coordToFacelet.get(coordKey(rot(c.pos), rot(c.normal)))] = i;
  }
  return perm;
}
function faceMapOf(rot) { // rotated-frame face index -> original face index (apply rotation)
  const map = new Array(6);
  for (let fc = 0; fc < 6; fc++) {
    const n = rot(FACE_NORMAL[fc]);
    map[fc] = FACE_NORMAL.findIndex((v) => v[0] === n[0] && v[1] === n[1] && v[2] === n[2]);
  }
  return map;
}
const ROTATIONS = [
  { rot: ([x, y, z]) => [x, y, z] },
  { rot: ([x, y, z]) => [x, z, -y] },   // x 90
  { rot: ([x, y, z]) => [x, -y, -z] },  // x 180
  { rot: ([x, y, z]) => [x, -z, y] },   // x 270
  { rot: ([x, y, z]) => [y, -x, z] },   // z 90
  { rot: ([x, y, z]) => [-y, x, z] },   // z 270
];
for (const r of ROTATIONS) { r.perm = rotationPerm(r.rot); r.faceMap = faceMapOf(r.rot); }

function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0, p = m % 3;
    if (out.length && ((out[out.length - 1] / 3) | 0) === f) {
      const prev = out.pop() % 3;
      const tot = (prev + 1 + p + 1) % 4;
      if (tot !== 0) out.push(f * 3 + (tot - 1));
    } else out.push(m);
  }
  return out;
}

const cubieKey = (c) => String.fromCharCode(...c.cp, ...c.co, ...c.ep, ...c.eo);
const MAP4 = (() => {
  const map = new Map();
  map.set(cubieKey(ID), []);
  let frontier = [{ c: ID, seq: [], pf: -1, pa: -1 }];
  for (let len = 1; len <= 4; len++) {
    const next = [];
    for (const { c, seq, pf, pa } of frontier) {
      for (let m = 0; m < 18; m++) {
        if (!moveAllowed(m, pf, pa)) continue;
        const nc = compose(c, MOVES[m]);
        const nseq = seq.concat(m);
        const k = cubieKey(nc);
        if (!map.has(k)) map.set(k, nseq);
        next.push({ c: nc, seq: nseq, pf: (m / 3) | 0, pa: axisOf(m) });
      }
    }
    frontier = next;
  }
  return map;
})();

const shortenCache = new Map();
function shortenWindow(E, L) {
  // find seq S with effect E and |S| < L, via S = A*B, A in MAP4, B via DFS
  const ck = cubieKey(E) + '|' + L;
  if (shortenCache.has(ck)) return shortenCache.get(ck);
  let moved = 0;
  for (let i = 0; i < 8; i++) if (E.cp[i] !== i || E.co[i] !== 0) moved++;
  for (let i = 0; i < 12; i++) if (E.ep[i] !== i || E.eo[i] !== 0) moved++;
  if (moved > 16) { shortenCache.set(ck, null); return null; }
  const maxB = 3;
  let found = null;
  function dfsB(eB, seqB, pf, pa) {
    if (found) return;
    const eA = compose(inverseCube(eB), E);
    const seqA = MAP4.get(cubieKey(eA));
    if (seqA && seqA.length + seqB.length < L) { found = seqA.concat(seqB); return; }
    if (seqB.length >= maxB) return;
    for (let m = 0; m < 18; m++) {
      if (!moveAllowed(m, pf, pa)) continue;
      seqB.push(m);
      dfsB(compose(eB, MOVES[m]), seqB, (m / 3) | 0, axisOf(m));
      seqB.pop();
      if (found) return;
    }
  }
  dfsB(ID, [], -1, -1);
  shortenCache.set(ck, found);
  return found;
}

function windowOpt(cubie, sol) {
  let cur = sol;
  let improved = true;
  while (improved) {
    improved = false;
    outer: for (const L of [9, 8, 7, 6, 5]) {
      for (let i = 0; i + L <= cur.length; i++) {
        const E = applyMoves(ID, cur.slice(i, i + L));
        const rep = shortenWindow(E, L);
        if (rep) {
          const cand = simplify(cur.slice(0, i).concat(rep, cur.slice(i + L)));
          if (cand.length < cur.length && isSolved(applyMoves(cubie, cand))) { cur = cand; improved = true; break outer; }
        }
      }
    }
  }
  return cur;
}

function solveCube(facelets, budgetPerView) {
  const origCubie = parseFacelets(facelets);
  let best = null;
  const views = [];
  for (const r of ROTATIONS) { views.push({ r, inv: false }); views.push({ r, inv: true }); }
  for (let vi = 0; vi < views.length; vi++) {
    const v = views[vi];
    if (best && best.length <= 14) break;
    const rotated = v.r.perm.map((src) => facelets[src]).join('');
    let cubie = parseFacelets(rotated);
    if (v.inv) cubie = inverseCube(cubie);
    const maxTotal = best ? best.length - 1 : 24;
    if (maxTotal < 0) break;
    const { solution } = solveTwoPhase(cubie, vi < 2 ? budgetPerView * 8 : (budgetPerView >> 1), maxTotal);
    if (!solution) continue;
    let sol = solution;
    if (v.inv) sol = sol.slice().reverse().map(invMove);
    sol = sol.map((m) => v.r.faceMap[(m / 3) | 0] * 3 + (m % 3));
    sol = simplify(sol);
    if (!isSolved(applyMoves(origCubie, sol))) continue;
    if (!best || sol.length < best.length) best = sol;
  }
  if (best) best = windowOpt(origCubie, best);
  return best;
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET_PER_VIEW = 240000;
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cubie = parseFacelets(facelets);
  let sol = solveCube(facelets, BUDGET_PER_VIEW);
  if (!sol || !isSolved(applyMoves(cubie, sol))) {
    // fallback: plain single-view search with a larger budget
    const fb = solveTwoPhase(cubie, 1500000, 30);
    sol = fb.solution;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol.map(moveName).join(' ') + '\n');
}
