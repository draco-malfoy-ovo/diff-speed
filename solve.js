// A faster drop-in for makefun-diff 1.0.0: run(input) returns, for every input, exactly the patch
// makefun-diff 1.0.0 returns, by the same rule its header states — the same line splitting, the same
// common prefix and suffix, the same greedy Myers search with the same tie-break (the deletion when a
// deletion and an insertion reach the same point), the same hunks. Only the machinery differs: lines
// are interned to integer ids so the search compares integers, and the search's paths live in typed
// arrays instead of per-step objects, which is where the reference spends its time.
//
// Lines. A text is cut after every "\n" (the only separator; a "\r" is part of its line), and a last
// line with no "\n" is a line too. Two lines are equal when they are the same code units, "\n" or its
// absence included — interning by the line string itself keeps that equality exact.

const KEEP = 0;
const DEL = 1;
const INS = 2;
const OPCHAR = ['=', '-', '+'];

/** The start offset of every line of text (line i is text[starts[i] .. starts[i+1] or text.length)). */
function lineStarts(text) {
  const starts = [];
  if (text.length === 0) return starts;
  starts.push(0);
  let i = text.indexOf('\n');
  while (i !== -1 && i + 1 < text.length) {
    starts.push(i + 1);
    i = text.indexOf('\n', i + 1);
  }
  return starts;
}

/** The line of text at index i, as a string. */
function lineAt(text, starts, i) {
  return text.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : text.length);
}

/** Every line of both texts interned to an integer id, equal lines (code unit for code unit) sharing one. */
function intern(text, starts, n, map, ids, base) {
  for (let i = 0; i < n; i++) {
    const s = lineAt(text, starts, i);
    let id = map.get(s);
    if (id === undefined) {
      id = map.size;
      map.set(s, id);
    }
    ids[base + i] = id;
  }
}

/**
 * The greedy Myers search over the middle slices, exactly the reference's: for d = 0, 1, 2, ... and
 * each diagonal k, the path reaching furthest into the old text, the deletion winning a tie, no edge
 * diagonal pruned, each step followed by its full snake. Returns the edit runs of the middle as two
 * parallel arrays (kinds, counts), adjacent runs of a kind merged.
 *
 * The reference keeps a linked list of run components per frontier path, which is where its time
 * goes. Here only the frontier endpoints are kept: one flat Int32Array holding every depth's V
 * array back to back, each depth's row padded with an empty slot at both ends (depth d's diagonals
 * k = -d..d in steps of 2 sit at offsets (k + d) / 2 + 1 from index d(d + 5)/2), so the two
 * predecessor reads in the step are always in bounds and a diagonal no path reaches reads as empty.
 * Endpoints are stored as x + 2 in a zero-filled array, so "empty" is 0 and no fill pass is paid.
 * The step walks the previous row with running pointers — each endpoint is read once, in order —
 * and the snake compares against copies of the two slices closed by two different sentinel ids,
 * so it needs no bounds checks. The winning path is then rebuilt backwards from the end: at each
 * depth the same candidate comparison that chose the forward step, applied to the stored endpoints
 * of the depth before, names the predecessor, and the step's snake length is the gap between the
 * two endpoints. Same search, same tie-break, same first path to the end — a fraction of the
 * bookkeeping.
 */
function middleRuns(oldIds, newIds, oldOff, newOff, oldLen, newLen) {
  const maxEdit = oldLen + newLen;
  // V rows are zero-filled: a stored value of 0 means "no path", anything else is x + 2
  // (x itself is >= -1). Zero-filled typed arrays cost no fill pass, and growth copies stay cheap.
  const rowBase = (d) => (d * (d + 5)) / 2;
  let dCap = 4096;
  let V = new Int32Array(rowBase(dCap + 1));

  // The middle slices, copied into arrays one slot longer and closed by two different sentinel
  // ids (-1 and -2, which no real line id can be): the snake then stops on the first mismatch
  // with no bounds checks, because a sentinel never equals a line id or the other sentinel.
  const A = new Int32Array(oldLen + 1);
  A.set(oldIds.subarray(oldOff, oldOff + oldLen));
  A[oldLen] = -1;
  const B = new Int32Array(newLen + 1);
  B.set(newIds.subarray(newOff, newOff + newLen));
  B[newLen] = -2;

  // d = 0: the initial path and its snake.
  let x = -1;
  let y = -1;
  while (A[x + 1] === B[y + 1]) {
    x++;
    y++;
  }
  V[1] = x + 2;
  let finalD = -1;
  let finalK = 0;
  if (x + 1 >= oldLen && y + 1 >= newLen) {
    finalD = 0;
  } else {
    outer: for (let d = 1; d <= maxEdit; d++) {
      if (d > dCap) {
        const bigger = new Int32Array(rowBase(2 * dCap + 1));
        bigger.set(V.subarray(0, rowBase(dCap + 1)));
        V = bigger;
        dCap *= 2;
      }
      const prevBase = rowBase(d - 1);
      // Walking pointers instead of index arithmetic: the right predecessor of diagonal j is
      // the left predecessor of diagonal j + 1, so each stored endpoint is read once, in order.
      let readIdx = prevBase + 1;
      let writeIdx = prevBase + d + 3;
      let addStored = V[readIdx];
      let remStored = V[prevBase];
      for (let j = 0, k = -d; j <= d; j++, k += 2) {
        const canRemove = remStored !== 0 && remStored - 1 < oldLen;
        const canAdd = addStored !== 0 && addStored - 2 - k < newLen;
        if (canRemove || canAdd) {
          const byDeletion = canRemove ? remStored - 1 : -2;
          const byInsertion = canAdd ? addStored - 2 : -2;
          x = byDeletion >= byInsertion ? remStored - 1 : addStored - 2;
          y = x - k;
          while (A[x + 1] === B[y + 1]) {
            x++;
            y++;
          }
          V[writeIdx] = x + 2;
          if (x + 1 >= oldLen && y + 1 >= newLen) {
            finalD = d;
            finalK = k;
            break outer;
          }
        }
        writeIdx++;
        remStored = addStored;
        addStored = V[++readIdx];
      }
    }
  }
  if (finalD === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Rebuild the path backwards, collecting (kind, count) segments in reverse, then merge forwards.
  const segKinds = [];
  const segCounts = [];
  let d = finalD;
  let k = finalK;
  x = V[rowBase(d) + 1 + (k + d) / 2] - 2;
  while (d > 0) {
    const prevBase = rowBase(d - 1);
    const j = (k + d) / 2;
    const remStored = V[prevBase + j];
    const addStored = V[prevBase + j + 1];
    const canRemove = remStored !== 0 && remStored - 1 < oldLen;
    const canAdd = addStored !== 0 && addStored - 2 - k < newLen;
    const byDeletion = canRemove ? remStored - 1 : -2;
    const byInsertion = canAdd ? addStored - 2 : -2;
    let move;
    let predX;
    if (byDeletion >= byInsertion) {
      move = DEL;
      predX = remStored - 2;
      k -= 1;
    } else {
      move = INS;
      predX = addStored - 2;
      k += 1;
    }
    const snakeLen = x - (predX + (move === DEL ? 1 : 0));
    if (snakeLen > 0) {
      segKinds.push(KEEP);
      segCounts.push(snakeLen);
    }
    segKinds.push(move);
    segCounts.push(1);
    x = predX;
    d -= 1;
  }
  if (x + 1 > 0) {
    segKinds.push(KEEP);
    segCounts.push(x + 1);
  }
  const kinds = [];
  const counts = [];
  for (let i = segKinds.length - 1; i >= 0; i--) {
    const kd = segKinds[i];
    if (kinds.length > 0 && kinds[kinds.length - 1] === kd) counts[counts.length - 1] += segCounts[i];
    else {
      kinds.push(kd);
      counts.push(segCounts[i]);
    }
  }
  return { kinds, counts };
}

/** A line as the patch writes it: its op, the line, and "%" on its own line when it had no newline. */
function written(out, op, text, starts, i) {
  const s = lineAt(text, starts, i);
  out.push(s.endsWith('\n') ? op + s : `${op}${s}\n%\n`);
}

/** makefun-diff 1.0.0's patch of input.old into input.new, by its own rule. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  const aStarts = lineStarts(oldText);
  const bStarts = lineStarts(newText);
  const n = aStarts.length;
  const m = bStarts.length;

  const map = new Map();
  const ids = new Int32Array(n + m);
  intern(oldText, aStarts, n, map, ids, 0);
  intern(newText, bStarts, m, map, ids, n);
  const aIds = ids.subarray(0, n);
  const bIds = ids.subarray(n, n + m);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const mid = middleRuns(aIds, bIds, prefix, prefix, n - prefix - suffix, m - prefix - suffix);

  // The full run sequence: prefix keeps, the middle's runs, suffix keeps.
  const kinds = [];
  const counts = [];
  const pushRun = (kd, c) => {
    if (c <= 0) return;
    if (kinds.length > 0 && kinds[kinds.length - 1] === kd) counts[counts.length - 1] += c;
    else {
      kinds.push(kd);
      counts.push(c);
    }
  };
  pushRun(KEEP, prefix);
  for (let i = 0; i < mid.kinds.length; i++) pushRun(mid.kinds[i], mid.counts[i]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = []; // [oldPos, newPos, dels, ins]
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kd = kinds[i];
    const c = counts[i];
    if (kd === KEEP) {
      o += c;
      p += c;
      continue;
    }
    let ch = changes[changes.length - 1];
    if (ch === undefined || ch[0] + ch[2] !== o || ch[1] + ch[3] !== p) {
      ch = [o, p, 0, 0];
      changes.push(ch);
    }
    if (kd === DEL) {
      ch[2] += c;
      o += c;
      deleted += c;
    } else {
      ch[3] += c;
      p += c;
      inserted += c;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prevC = h !== undefined ? h[h.length - 1] : undefined;
    if (prevC !== undefined && c[0] - (prevC[0] + prevC[2]) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first[0] - CONTEXT);
    const newStart = first[1] - (first[0] - oldStart);
    const after = Math.min(CONTEXT, n - (last[0] + last[2]));
    const oldEnd = last[0] + last[2] + after;
    const newEnd = last[1] + last[3] + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c[0]; at++) written(out, '=', oldText, aStarts, at);
      for (let i = 0; i < c[2]; i++) written(out, '-', oldText, aStarts, c[0] + i);
      for (let i = 0; i < c[3]; i++) written(out, '+', newText, bStarts, c[1] + i);
      at = c[0] + c[2];
    }
    for (; at < oldEnd; at++) written(out, '=', oldText, aStarts, at);
  }
  return out.join('');
}
