import { parentPort, workerData } from "node:worker_threads";
import {
  buildGraph,
  computeDistanceFromPath,
  Graph,
  parseInput,
  pathToIds,
  solveLongestTrip,
} from "./solver";

type WorkerInput = {
  name: string;
  input: string;
};

type WorkerOutput =
  | {
      ok: true;
      outIds: number[];
      bestDist: number;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * 最低限のアサーションヘルパ。
 * テスト失敗時は例外を投げ、親スレッドへ error として返す。
 */
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

/**
 * 浮動小数点の誤差を考慮した比較。
 * 入力の距離が小数のため、完全一致ではなく許容誤差で見る。
 */
function almostEqual(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * 総当たりで最長単純路（同じ頂点を2回通らない）を求める。
 *
 * - テストの正当性確認用（小さいグラフのみ）
 * - 本番向けではない（指数時間）
 */
function bruteForceLongest(
  g: Graph,
  wMat: number[][],
): { bestDist: number; oneBestPath: number[] } {
  const n = g.length;
  let bestDist = 0;
  let oneBestPath = n > 0 ? [0] : [];

  const used = new Array<boolean>(n).fill(false);
  const path: number[] = [];

  const dfs = (u: number, dist: number) => {
    if (dist > bestDist + 1e-12) {
      bestDist = dist;
      oneBestPath = path.slice();
    }
    for (const e of g[u]) {
      const v = e.to;
      if (used[v]) continue;
      used[v] = true;
      path.push(v);
      dfs(v, dist + e.w);
      path.pop();
      used[v] = false;
    }
  };

  for (let s = 0; s < n; s++) {
    used.fill(false);
    used[s] = true;
    path.length = 0;
    path.push(s);
    dfs(s, 0);
  }

  const d = computeDistanceFromPath(oneBestPath, wMat);
  if (!Number.isFinite(d)) throw new Error("bruteforce path invalid");
  return { bestDist, oneBestPath };
}

/**
 * 総当たりで「問題定義どおり」の最長値を求める（テスト検証用）。
 *
 * - 単純パス（頂点重複なし）
 * - 単純サイクル（始点=終点のみ例外でOK）
 */
function bruteForceLongestTrip(
  g: Graph,
  wMat: number[][],
): { bestDist: number; oneBestPath: number[] } {
  const n = g.length;
  let bestDist = 0;
  let oneBestPath = n > 0 ? [0] : [];

  const used = new Array<boolean>(n).fill(false);
  const path: number[] = [];

  const dfs = (start: number, u: number, dist: number) => {
    // 単純パスとしての更新
    if (dist > bestDist + 1e-12) {
      bestDist = dist;
      oneBestPath = path.slice();
    }

    // 「始点=終点のみ例外」を使って閉路にできるなら更新
    const back = wMat[u][start];
    if (Number.isFinite(back) && back > -Infinity) {
      const cand = dist + back;
      if (cand > bestDist + 1e-12) {
        bestDist = cand;
        oneBestPath = [...path, start];
      }
    }

    for (const e of g[u]) {
      const v = e.to;
      if (used[v]) continue;
      used[v] = true;
      path.push(v);
      dfs(start, v, dist + e.w);
      path.pop();
      used[v] = false;
    }
  };

  for (let s = 0; s < n; s++) {
    used.fill(false);
    used[s] = true;
    path.length = 0;
    path.push(s);
    dfs(s, s, 0);
  }

  const d = computeDistanceFromPath(oneBestPath, wMat);
  if (!Number.isFinite(d)) throw new Error("bruteforce trip path invalid");
  return { bestDist, oneBestPath };
}

/**
 * 1テストケースを実行する。
 *
 * - 入力パース → グラフ化
 * - 入力特性に応じたsolverで解答（DAGならDP、サイクルありならbitmask厳密など）
 * - いくつかの検証（経路が成立しているか、重複頂点がないか、必要なら総当たりで最適性比較）
 *
 * @returns ok=true の場合は解答（点ID列）と最長距離
 */
function runOne(tc: WorkerInput): WorkerOutput {
  const raw = parseInput(tc.input);
  const { ids, g, wMat } = buildGraph(raw);

  const sol = solveLongestTrip(g, wMat);
  const dist = computeDistanceFromPath(sol.pathIdx, wMat);
  const outIds = pathToIds(sol.pathIdx, ids);

  assert(Number.isFinite(dist), `${tc.name}: output path must be valid`);
  assert(almostEqual(dist, sol.bestDist, 1e-8), `${tc.name}: dist mismatch`);

  // ルール: 同じ頂点は2回通れない。ただし「始点=終点」のみ例外として許可。
  // -> 例: 1-2-3-4-1 はOK / 1-2-3-4-3-1 はNG
  if (sol.pathIdx.length >= 2 && sol.pathIdx[0] === sol.pathIdx[sol.pathIdx.length - 1]) {
    const inner = sol.pathIdx.slice(0, -1);
    const set = new Set<number>(inner);
    assert(set.size === inner.length, `${tc.name}: repeated vertex (cycle)`);
  } else {
    const set = new Set<number>(sol.pathIdx);
    assert(set.size === sol.pathIdx.length, `${tc.name}: repeated vertex`);
  }

  // optional: optimality check only when small (otherwise遅くなりすぎる)
  if (ids.length <= 10) {
    const brute = bruteForceLongestTrip(g, wMat);
    assert(almostEqual(sol.bestDist, brute.bestDist, 1e-8), `${tc.name}: not optimal`);
  }

  return { ok: true, outIds, bestDist: sol.bestDist };
}

/**
 * Worker側エントリポイント。
 *
 * 親スレッド（`src/test.ts`）から `workerData` でテストケースが渡される。
 * ここで例外が出た場合も、落とさずに `{ ok:false, error }` として返す。
 */
function main(): void {
  const tc = workerData as WorkerInput;
  let out: WorkerOutput;
  try {
    out = runOne(tc);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    out = { ok: false, error: msg };
  }

  parentPort?.postMessage(out);
}

main();


