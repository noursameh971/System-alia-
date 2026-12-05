/**
 * Exact fixed-point arithmetic for fabric lengths (2 dp), money (2 dp) and
 * prices per metre (4 dp). Values travel as strings (Postgres numeric comes
 * back as a string) and are computed as scaled BigInts, so 1307 m × 110.0000
 * is exactly 143770.00 — never a float that drifts in the last cent.
 */

export const METERS = 2;
export const MONEY = 2;
export const PRICE = 4;

/** Parses a numeric string/number into an integer count of 10^-scale units, rounding half away from zero. */
export function toUnits(value: string | number | null | undefined, scale: number): bigint {
  if (value === null || value === undefined || value === "") return 0n;
  const text = typeof value === "number" ? numberToPlainString(value) : value.trim();
  const match = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (match[2] === "" && (match[3] ?? "") === "")) throw new Error(`Not a number: ${text}`);
  const negative = match[1] === "-";
  const whole = match[2] || "0";
  const fraction = match[3] ?? "";
  const kept = (fraction + "0".repeat(scale)).slice(0, scale);
  let units = BigInt(whole) * 10n ** BigInt(scale) + BigInt(kept || "0");
  const nextDigit = fraction.length > scale ? Number(fraction[scale]) : 0;
  if (nextDigit >= 5) units += 1n;
  return negative ? -units : units;
}

function numberToPlainString(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`Not a finite number: ${value}`);
  // toFixed(10) avoids exponent notation (1e-7) and float noise beyond any scale used here.
  return value.toFixed(10);
}

/** Formats a scaled unit count back to a fixed-point string ("1307.00"). */
export function fromUnits(units: bigint, scale: number): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const base = 10n ** BigInt(scale);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${whole}${scale > 0 ? `.${fraction}` : ""}`;
}

/** Re-expresses units from one scale to another, rounding half away from zero when dropping digits. */
export function rescale(units: bigint, fromScale: number, toScale: number): bigint {
  if (toScale >= fromScale) return units * 10n ** BigInt(toScale - fromScale);
  const divisor = 10n ** BigInt(fromScale - toScale);
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const rounded = (abs + divisor / 2n) / divisor;
  return negative ? -rounded : rounded;
}

/** a (aScale) × b (bScale), rounded to outScale. */
export function multiply(a: bigint, aScale: number, b: bigint, bScale: number, outScale: number): bigint {
  return rescale(a * b, aScale + bScale, outScale);
}

/** Convenience: metres × price/metre → money string. */
export function lineValue(meters: string | number, pricePerMeter: string | number): string {
  return fromUnits(multiply(toUnits(meters, METERS), METERS, toUnits(pricePerMeter, PRICE), PRICE, MONEY), MONEY);
}

export function sumUnits(values: Array<string | number | null | undefined>, scale: number): bigint {
  return values.reduce<bigint>((sum, value) => sum + toUnits(value, scale), 0n);
}

/** For display and JSON: a numeric string as a JS number. Never used for arithmetic. */
export function num(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  return Number(value);
}
