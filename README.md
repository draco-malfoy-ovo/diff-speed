# Diff Speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/draco-malfoy-ovo/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/draco-malfoy-ovo/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` returns, for every input, exactly the patch makefun-diff 1.0.0 returns — the same line splitting, the same common prefix and suffix, the same greedy Myers search with make.fun's tie-break (the deletion when a deletion and an insertion reach the same point), the same hunks — and `main.ts` is the standard driver that answers every case in `/input/cases.json` into `/output/answers.json`.

Where the speed comes from: the reference keeps a linked list of run components for every frontier path, and the search visits millions of paths. This implementation keeps only the frontier endpoints — one flat `Int32Array` holding every depth's V array back to back — and rebuilds the winning path backwards from the end, re-applying the same candidate comparison to the stored endpoints to name each predecessor. Lines are interned to integer ids first, so the search compares integers instead of strings. Same search, same script, a fraction of the bookkeeping: on the kit's practice set it grades identical on all 4 cases at roughly 2.4× the house baseline's speed locally.

No dependencies; everything runs from this repository on Node 22.
