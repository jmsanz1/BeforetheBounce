/** Pure helpers for the evidence screen, kept free of React so they can be tested. */

export type Interval = [number, number];

export const percent = (value: number, digits = 0) => `${(100 * value).toFixed(digits)}%`;

export const interval = ([low, high]: Interval, scale = 1, digits = 1, suffix = "") =>
  `[${(low * scale).toFixed(digits)}${suffix}, ${(high * scale).toFixed(digits)}${suffix}]`;

/** Signed figure; a value that rounds to zero is printed without a sign. */
export const signed = (value: number, digits = 1) => {
  const size = Math.abs(value).toFixed(digits);
  return Number(size) === 0 ? size : `${value > 0 ? "+" : "−"}${size}`;
};

/**
 * Upper bound of a bar axis: the largest value rounded up to a readable step,
 * so bars from charts that share an axis can be compared by height.
 */
export function axisMax(values: number[], step: number): number {
  const top = Math.max(0, ...values.filter(Number.isFinite));
  if (top <= 0) return step;
  return Math.ceil(top / step - 1e-9) * step;
}

/** Bar length as a share of the axis, never below a visible sliver. */
export const barShare = (value: number, max: number, floor = 0.01) =>
  max > 0 ? Math.min(1, Math.max(floor, value / max)) : floor;


export function findingById<T extends { id: string }>(items: T[], id: string): T | undefined {
  return items.find((item) => item.id === id);
}
