import * as fs from "node:fs";
import { buildGraph, parseInput, pathToIds, solveLongestTrip } from "./solver";

/**
 * 本番用エントリポイント。
 *
 * - stdin から路線一覧を読み込む
 * - DAG最長路DPで最長経路を求める
 * - 「駅IDをCRLF区切り」で stdout に出力する（問題要件）
 */
function main(): void {
  const input = fs.readFileSync(0, "utf8");
  const rawEdges = parseInput(input);
  const { ids, g, wMat } = buildGraph(rawEdges);
  const sol = solveLongestTrip(g, wMat);
  const outIds = pathToIds(sol.pathIdx, ids);
  process.stdout.write(outIds.join("\r\n"));
  if (outIds.length > 0) process.stdout.write("\r\n");
}

main();


