import { Worker } from "node:worker_threads";
import * as path from "node:path";

/**
 * テストケース定義。
 * - `name`: 表示名
 * - `input`: 問題と同じ入力形式（複数行の "a, b, w"）
 */
type TestCase = {
  name: string;
  input: string;
};

/**
 * Worker が返す結果（通常終了時）。
 * - ok=true: 解答（点ID列）と最長距離
 * - ok=false: 例外などで失敗した場合のエラーメッセージ
 */
type WorkerOutput =
  | { ok: true; outIds: number[]; bestDist: number }
  | { ok: false; error: string };

/**
 * タイムアウトも含めた実行結果。
 * TIMEOUT はテストランナー側で判定し、Worker を terminate する。
 */
type WorkerResult = WorkerOutput | { ok: false; error: "TIMEOUT" };

/**
 * 1テストケースを Worker で実行し、`timeoutMs` を超えたら TIMEOUT 扱いにする。
 *
 * ポイント:
 * - JSの同期処理は途中で安全に中断できないため、プロセス内で「別スレッド」に逃がす
 * - TIMEOUT時は Worker を terminate して次のテストへ進む
 *
 * @returns Worker が返した結果、または TIMEOUT
 */
function runOneWithTimeout(tc: TestCase, timeoutMs: number): Promise<WorkerResult> {
  return new Promise((resolve) => {
    const workerPath = path.join(__dirname, "test_worker.js");
    const worker = new Worker(workerPath, { workerData: tc });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate().finally(() => resolve({ ok: false, error: "TIMEOUT" }));
    }, timeoutMs);

    worker.once("message", (msg: WorkerOutput) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(msg);
      worker.terminate().catch(() => undefined);
    });

    worker.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
      worker.terminate().catch(() => undefined);
    });

    worker.once("exit", (code) => {
      if (settled) return;
      // messageが来ずに落ちた場合
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: `Worker exited with code ${code}` });
    });
  });
}

/**
 * テストランナー本体。
 *
 * 出力仕様（要求に合わせる）:
 * - PASS: `[i/k] PASS: <name>` の後に、解答（点ID列のみ）を CRLF 区切りで出力
 * - TIMEOUT: `[i/k] TIMEOUT: <name>` のみ出力して次へ
 * - FAIL: `[i/k] FAIL: <name>` とエラーメッセージを出力して次へ
 */
async function main(): Promise<void> {
  const cases: TestCase[] = [
    {
      name: "sample",
      input: `
        1, 2, 8.54
        1, 3, 2.19
        2, 3, 3.11
        3, 4, 4
        2, 4, 1.4
      `,
    },
    {
      name: "分岐型",
      input: `
        1, 2, 5.0
        2, 3, 10.0
        2, 4, 2.0
        4, 5, 2.0
      `,
    },
    {
        name: "ループ",
        input: `
        1, 2, 4.0
        2, 3, 4.0
        3, 4, 4.0
        4, 1, 3.0
        1, 5, 10.0
      `,
    },
    {
        name: "非連結",
        input: `
            1, 2, 100.0
            3, 4, 10.0
            4, 5, 10.0
            5, 6, 10.0       
      `,
    },
    {
        name: "フォーマットずれ",
        input: `
        1, 2, 1.2345
         2 , 3 , 9.8 
        3,4, 5
        4,  5,   0.01
      `,  
    },
    {
        name: "複雑な結合",
        input: `
        1, 2, 3.0
        2, 3, 3.0
        1, 4, 2.0
        2, 5, 4.0
        3, 6, 2.0
        4, 5, 3.0
        5, 6, 3.0
        4, 7, 2.0
        5, 8, 2.0
        6, 9, 2.0
        7, 8, 3.0
        8, 9, 3.0
      `,
    },
    {
        name: "完全グラフに近いケース",
        input: `
        1, 2, 5.0
        1, 3, 9.0
        1, 4, 2.0
        1, 5, 7.0
        2, 3, 6.0
        2, 4, 4.0
        2, 5, 8.0
        3, 4, 3.0
        3, 5, 5.0
        4, 5, 1.0
       `,
    },
  ];

  // 1ケースあたりの制限時間（ms）
  const timeoutMs = 2000;

  for (let i = 0; i < cases.length; i++) {
    const tc = cases[i];
    const r = await runOneWithTimeout(tc, timeoutMs);

    if (r.ok) {
      // まず PASS 行を出して、その後に「解答のみ（点ID列）」をCRLFで出す
      process.stdout.write(`[${i + 1}/${cases.length}] PASS: ${tc.name}\r\n`);
      process.stdout.write(r.outIds.join("\r\n"));
      if (r.outIds.length > 0) process.stdout.write("\r\n");
    } else if (r.error === "TIMEOUT") {
      process.stdout.write(`[${i + 1}/${cases.length}] TIMEOUT: ${tc.name}\r\n`);
    } else {
      process.stdout.write(`[${i + 1}/${cases.length}] FAIL: ${tc.name}\r\n`);
      process.stdout.write(`${r.error}\r\n`);
    }
  }
}

main().catch((e) => {
  // ここに来るのはrunOneWithTimeoutのPromise自体が壊れた場合など
  const msg = e instanceof Error ? e.message : String(e);
  process.stdout.write(`FATAL\r\n${msg}\r\n`);
});


