/** Estimated spoken seconds for a set of lines (4.5 Chinese chars/sec + pauses). */
export function estimateContentSeconds(
  lines: Array<{ text: string; pauseAfterS?: number }>,
): number {
  let cursor = 0;
  for (const line of lines) {
    cursor += Math.max(1.2, [...line.text].length / 4.5) + (line.pauseAfterS ?? 0.3);
  }
  return cursor + 0.4;
}

/** Character budget that keeps spoken content inside `seconds` with a small margin. */
export function charsBudget(seconds: number): number {
  return Math.max(20, Math.floor(seconds * 4.5 * 0.95));
}
