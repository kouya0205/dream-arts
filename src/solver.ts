export type Edge = { to: number; w: number };
export type Graph = Edge[][];

export type RawEdge = { a: number; b: number; w: number };

export type SolveResult = {
  pathIdx: number[]; // indices 0..n-1
  bestDist: number;
};

/**
 * 標準入力（文字列）を `(始点ID, 終点ID, 距離)` の列としてパースする。
 *
 * - **入力例**: `1, 2, 8.54`
 * - 数値の前後にスペースがあっても許容
 * - 空行は無視
 *
 * @throws フォーマット不正、数値不正、駅IDが正の整数でない場合
 */
export function parseInput(text: string): RawEdge[] {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const edges: RawEdge[] = [];
  for (const line of lines) {
    const parts = line.split(",").map((p) => p.trim());
    if (parts.length !== 3) {
      throw new Error(`Invalid line (expected 3 comma-separated fields): "${line}"`);
    }
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    const w = Number(parts[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(w)) {
      throw new Error(`Invalid number in line: "${line}"`);
    }
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0) {
      throw new Error(`Station IDs must be positive integers: "${line}"`);
    }
    edges.push({ a, b, w });
  }
  return edges;
}

/**
 * 駅ID（任意の正の整数）を 0..n-1 に圧縮し、計算しやすい形に変換する。
 *
 * - `ids[i]` は「圧縮後インデックス i に対応する元の駅ID」
 * - `idToIdx` は「元の駅ID → 圧縮後インデックス」
 * - `wMat[u][v]` は「u→v の距離」（存在しない場合は -Infinity）
 * - `g` は隣接リスト（`wMat` から生成）
 *
 * なお同一 (u,v) が複数回与えられる場合は **最大距離のみを採用**する。
 */
export function buildGraph(
  rawEdges: RawEdge[],
): { ids: number[]; idToIdx: Map<number, number>; g: Graph; wMat: number[][] } {
  const idSet = new Set<number>();
  for (const e of rawEdges) {
    idSet.add(e.a);
    idSet.add(e.b);
  }
  const ids = Array.from(idSet).sort((x, y) => x - y);
  const idToIdx = new Map<number, number>();
  ids.forEach((id, i) => idToIdx.set(id, i));
  const n = ids.length;

  const g: Graph = Array.from({ length: n }, () => []);
  const wMat: number[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => -Infinity));
  for (let i = 0; i < n; i++) wMat[i][i] = 0;

  for (const { a, b, w } of rawEdges) {
    const u = idToIdx.get(a)!;
    const v = idToIdx.get(b)!;
    // 同じ2点間に複数路線がある場合は、より長い距離を採用（最長経路のため）
    if (w > wMat[u][v]) {
      wMat[u][v] = w;
    }
  }

  for (let u = 0; u < n; u++) {
    for (let v = 0; v < n; v++) {
      const w = wMat[u][v];
      if (u !== v && Number.isFinite(w) && w > -Infinity) {
        g[u].push({ to: v, w });
      }
    }
  }

  return { ids, idToIdx, g, wMat };
}

/**
 * トポロジカル順を返す。サイクルがある場合は null を返す。
 * （DAG最長路DPを使えるかどうかの判定用）
 */
function topologicalOrderOrNull(g: Graph): number[] | null {
  const n = g.length;
  const indeg = new Int32Array(n);
  for (let u = 0; u < n; u++) for (const e of g[u]) indeg[e.to]++;

  const q: number[] = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) q.push(i);

  const topo: number[] = [];
  for (let qi = 0; qi < q.length; qi++) {
    const u = q[qi];
    topo.push(u);
    for (const e of g[u]) {
      const v = e.to;
      indeg[v]--;
      if (indeg[v] === 0) q.push(v);
    }
  }

  return topo.length === n ? topo : null;
}

/**
 * DAG（有向非巡回）前提で、最長路をトポロジカル順DPで求める
 * - 始点/終点は自由
 * - 始点=終点（長さ0）も許容
 * - サイクルがあれば例外（DAGではない）
 *
 * 計算量: O(N+M)
 *
 * 実装のポイント:
 * - Kahn法でトポロジカル順を作る（入次数0の頂点を順に取り出す）
 * - `dp[v]` を「vで終わる最長距離」として、トポロ順に緩和する
 * - `prev[v]` を保持して最終的に経路を復元する
 */
export function solveLongestPathDAG(g: Graph): SolveResult {
  const n = g.length;
  if (n === 0) return { pathIdx: [], bestDist: 0 };

  const topo = topologicalOrderOrNull(g);
  if (!topo) throw new Error("Graph has a cycle (not a DAG).");

  // --- 2) 最長路DP ---
  // dp[v] = v で終わる最長距離（始点をどこにしてもよいので初期値は 0）
  const dp = new Float64Array(n);
  dp.fill(0); // start=end path allowed
  const prev = new Int32Array(n);
  prev.fill(-1);

  let bestEnd = 0;
  let bestDist = 0;

  for (const u of topo) {
    const cur = dp[u];
    if (cur > bestDist) {
      bestDist = cur;
      bestEnd = u;
    }
    for (const e of g[u]) {
      const v = e.to;
      const cand = cur + e.w;
      // トポロ順なので、u の dp は確定済み。u→v を使って v を改善できるなら更新する。
      if (cand > dp[v]) {
        dp[v] = cand;
        prev[v] = u;
        if (cand > bestDist) {
          bestDist = cand;
          bestEnd = v;
        }
      }
    }
  }

  const pathIdx: number[] = [];
  // --- 3) 経路復元（bestEnd から prev を辿る） ---
  for (let v = bestEnd; v !== -1; v = prev[v]) pathIdx.push(v);
  pathIdx.reverse();

  return { pathIdx, bestDist };
}

/**
 * 一般の有向グラフ向け（サイクルがあってもOK）の厳密解。
 *
 * 制約:
 * - **同じ頂点は2回通れない**
 * - ただし **始点=終点** のみ例外として許可（=「単純閉路」を許可）
 *
 * つまり許されるのは:
 * - 単純パス: v1→v2→...→vk（全頂点が一意）
 * - 単純サイクル: v1→v2→...→vk→v1（v1だけ最初と最後で2回現れる）
 *
 * 計算量が指数なので、駅数が小さい場合のみ使う。
 */
export function solveLongestTripExactBitmask(g: Graph, wMat: number[][], maxN = 20): SolveResult {
  const n = g.length;
  if (n === 0) return { pathIdx: [], bestDist: 0 };
  if (n > maxN) {
    throw new Error(`Too many stations for exact solver with cycles: n=${n} (expected <= ${maxN})`);
  }

  const size = 1 << n;
  const idx = (mask: number, v: number) => mask * n + v;

  // --- (A) 最長「単純パス」: 始点は自由（dpAny[mask][v] = maskを使いvで終わる最大距離） ---
  const dpAny = new Float64Array(size * n);
  dpAny.fill(-Infinity);
  const prevAny = new Int16Array(size * n);
  prevAny.fill(-1);
  for (let v = 0; v < n; v++) dpAny[idx(1 << v, v)] = 0;

  let bestPathDist = 0;
  let bestPathMask = 1;
  let bestPathEnd = 0;

  for (let mask = 1; mask < size; mask++) {
    for (let u = 0; u < n; u++) {
      const cur = dpAny[idx(mask, u)];
      if (cur === -Infinity) continue;

      if (cur > bestPathDist) {
        bestPathDist = cur;
        bestPathMask = mask;
        bestPathEnd = u;
      }

      for (const e of g[u]) {
        const v = e.to;
        if (mask & (1 << v)) continue;
        const nmask = mask | (1 << v);
        const cand = cur + e.w;
        const at = idx(nmask, v);
        if (cand > dpAny[at]) {
          dpAny[at] = cand;
          prevAny[at] = u;
        }
      }
    }
  }

  // --- (B) 最長「単純サイクル」: 始点=最小頂点（maskの最下位bit）に正規化して重複計上を防ぐ ---
  // dpCan[mask][v] = start(mask)=lsb(mask) から始まり mask を使って v で終わる最大距離
  const dpCan = new Float64Array(size * n);
  dpCan.fill(-Infinity);
  const prevCan = new Int16Array(size * n);
  prevCan.fill(-1);

  for (let s = 0; s < n; s++) dpCan[idx(1 << s, s)] = 0;

  const lsbIndex = (mask: number): number => {
    // mask & -mask は32bit signedだが n<=20 なので安全
    const lsb = mask & -mask;
    return Math.clz32(lsb) ^ 31; // index of bit
  };

  let bestCycleDist = 0;
  let bestCycleMask = 0;
  let bestCycleEnd = -1;
  let bestCycleStart = -1;

  for (let mask = 1; mask < size; mask++) {
    const s = lsbIndex(mask);
    for (let u = 0; u < n; u++) {
      const cur = dpCan[idx(mask, u)];
      if (cur === -Infinity) continue;
      for (const e of g[u]) {
        const v = e.to;
        if (mask & (1 << v)) continue;
        const nmask = mask | (1 << v);
        // startは最小頂点固定なので、vを追加しても start が変わるケース（v<s）は無効
        if (v < s) continue;
        const cand = cur + e.w;
        const at = idx(nmask, v);
        if (cand > dpCan[at]) {
          dpCan[at] = cand;
          prevCan[at] = u;
        }
      }
    }
  }

  // サイクル閉じ（end→start の1辺を追加）。startは mask の最小頂点。
  for (let mask = 1; mask < size; mask++) {
    const s = lsbIndex(mask);
    if ((mask & (1 << s)) === 0) continue;
    for (let end = 0; end < n; end++) {
      if (end === s) continue;
      if ((mask & (1 << end)) === 0) continue;
      const base = dpCan[idx(mask, end)];
      if (base === -Infinity) continue;
      const back = wMat[end][s];
      if (!Number.isFinite(back) || back === -Infinity) continue;
      const cand = base + back;
      if (cand > bestCycleDist) {
        bestCycleDist = cand;
        bestCycleMask = mask;
        bestCycleEnd = end;
        bestCycleStart = s;
      }
    }
  }

  // --- 復元 ---
  const restorePathAny = (mask: number, end: number): number[] => {
    const out: number[] = [];
    let m = mask;
    let v = end;
    while (true) {
      out.push(v);
      const p = prevAny[idx(m, v)];
      if (p === -1) break;
      m ^= 1 << v;
      v = p;
    }
    out.reverse();
    return out;
  };

  const restorePathCan = (mask: number, end: number, start: number): number[] => {
    const out: number[] = [];
    let m = mask;
    let v = end;
    while (true) {
      out.push(v);
      const p = prevCan[idx(m, v)];
      if (p === -1) break;
      m ^= 1 << v;
      v = p;
    }
    out.reverse();
    // out は start→...→end になっているはず
    if (out.length === 0 || out[0] !== start) {
      // 念のため（理論上ここには来ない）
      throw new Error("Failed to restore cycle path.");
    }
    return out;
  };

  if (bestCycleDist > bestPathDist) {
    const path = restorePathCan(bestCycleMask, bestCycleEnd, bestCycleStart);
    // 始点=終点の例外を反映して「最後に始点を追加」して閉路にする
    return { pathIdx: [...path, bestCycleStart], bestDist: bestCycleDist };
  }

  return { pathIdx: restorePathAny(bestPathMask, bestPathEnd), bestDist: bestPathDist };
}

/**
 * 入力グラフに応じて解法を選ぶ高レベルAPI。
 *
 * - DAGなら `solveLongestPathDAG`（高速・厳密）
 * - サイクルがあるなら `solveLongestTripExactBitmask`（駅数が小さい場合のみ厳密）
 */
export function solveLongestTrip(g: Graph, wMat: number[][]): SolveResult {
  const topo = topologicalOrderOrNull(g);
  if (topo) return solveLongestPathDAG(g);
  return solveLongestTripExactBitmask(g, wMat);
}

/**
 * 圧縮インデックス列（0..n-1）を、元の駅ID列に戻す。
 */
export function pathToIds(pathIdx: number[], ids: number[]): number[] {
  return pathIdx.map((i) => ids[i]);
}

/**
 * `pathIdx` が表す経路の総距離を計算する。
 *
 * @returns 経路が `wMat` 上で成立していない場合は NaN
 */
export function computeDistanceFromPath(pathIdx: number[], wMat: number[][]): number {
  let sum = 0;
  for (let i = 0; i + 1 < pathIdx.length; i++) {
    const u = pathIdx[i];
    const v = pathIdx[i + 1];
    const w = wMat[u][v];
    if (!Number.isFinite(w) || w === -Infinity) return NaN;
    sum += w;
  }
  return sum;
}


