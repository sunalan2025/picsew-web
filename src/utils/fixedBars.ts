/** Suggest stable edge bands; applying them always requires an explicit user action. */
export function commonEdgeBands(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  maxRatio = 0.22
) {
  if (
    frames.length < 2 ||
    width < 8 ||
    frames.some((f) => f.length !== width * height * 4)
  )
    return { top: 0, bottom: 0 };
  const stable = (y: number) => {
    let different = 0,
      total = 0;
    for (let x = 1; x < width - 1; x++)
      for (let frame = 1; frame < frames.length; frame++) {
        const p = (y * width + x) * 4;
        if (
          Math.abs(frames[0][p] - frames[frame][p]) +
            Math.abs(frames[0][p + 1] - frames[frame][p + 1]) +
            Math.abs(frames[0][p + 2] - frames[frame][p + 2]) >
          24
        )
          different++;
        total++;
      }
    return different / Math.max(1, total) < 0.12;
  };
  const max = Math.floor(height * Math.max(0, Math.min(0.95, maxRatio)));
  const stableRows = Array.from({ length: height }, (_, y) => stable(y));
  const edgeBand = (reverse: boolean) => {
    const rowAt = (offset: number) =>
      stableRows[reverse ? height - 1 - offset : offset];
    let prefix = 0;
    while (prefix < max && rowAt(prefix)) prefix++;
    const runs: { start: number; end: number; length: number }[] = [];
    let start = -1;
    for (let offset = 0; offset < max; offset++) {
      if (rowAt(offset)) {
        if (start < 0) start = offset;
      } else if (start >= 0) {
        runs.push({ start, end: offset - 1, length: offset - start });
        start = -1;
      }
    }
    if (start >= 0) runs.push({ start, end: max - 1, length: max - start });
    // Recording timers and status icons can interrupt an otherwise fixed UI
    // band. Prefer the last substantial stable run that still dominates the
    // prefix, rather than stopping at the first changing pixel.
    const substantial = runs.filter(
      (run) => run.length >= 8 && run.length / (run.end + 1) >= 0.35
    );
    if (substantial.length) {
      return substantial.reduce((best, run) =>
        run.end > best.end ? run : best
      ).end + 1;
    }
    return prefix;
  };
  const top = edgeBand(false);
  const bottom = edgeBand(true);
  return {
    top: top >= 3 ? top / height : 0,
    bottom: bottom >= 3 ? bottom / height : 0,
  };
}
