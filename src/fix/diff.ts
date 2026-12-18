/** Minimal unified diff (line based, LCS). Good enough for reviewing a patch to one script. */
export function unifiedDiff(a: string, b: string, file = "handler.luau", context = 3): string {
  if (a === b) return "";
  const x = a.split("\n");
  const y = b.split("\n");
  const n = x.length;
  const m = y.length;
  // LCS table (scripts are small; guard against huge inputs)
  if (n * m > 25_000_000) return `--- a/${file}\n+++ b/${file}\n@@ (file too large to diff) @@\n`;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  type Op = { t: " " | "-" | "+"; s: string; ai: number; bi: number };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) ops.push({ t: " ", s: x[i], ai: i++, bi: j++ });
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) ops.push({ t: "+", s: y[j], ai: i, bi: j++ });
    else ops.push({ t: "-", s: x[i], ai: i++, bi: j });
  }
  // Within each run of changes, show removed lines before added ones (easier to read).
  for (let r = 0; r < ops.length; ) {
    if (ops[r].t === " ") {
      r++;
      continue;
    }
    let e = r;
    while (e < ops.length && ops[e].t !== " ") e++;
    const run = ops.slice(r, e);
    ops.splice(r, run.length, ...run.filter((o) => o.t === "-"), ...run.filter((o) => o.t === "+"));
    r = e;
  }
  const out = [`--- a/${file}`, `+++ b/${file}`];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].t === " ") {
      k++;
      continue;
    }
    let start = Math.max(0, k - context);
    let end = k;
    // extend the hunk while changes are within 2*context of each other
    while (end < ops.length) {
      if (ops[end].t !== " ") {
        end++;
        continue;
      }
      let run = 0;
      while (end + run < ops.length && ops[end + run].t === " ") run++;
      if (end + run >= ops.length || run > context * 2) {
        end = Math.min(ops.length, end + Math.min(run, context));
        break;
      }
      end += run;
    }
    const hunk = ops.slice(start, end);
    const aLen = hunk.filter((o) => o.t !== "+").length;
    const bLen = hunk.filter((o) => o.t !== "-").length;
    const aStart = Math.min(...hunk.map((o) => o.ai)) + (aLen ? 1 : 0);
    const bStart = Math.min(...hunk.map((o) => o.bi)) + (bLen ? 1 : 0);
    out.push(`@@ -${aStart},${aLen} +${bStart},${bLen} @@`);
    for (const o of hunk) out.push(`${o.t}${o.s}`);
    k = end;
    start = end;
  }
  return out.join("\n") + "\n";
}
