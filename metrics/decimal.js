// Exact decimal arithmetic for money: values are stored as BigInt units with 9
// fractional digits (BigQuery NUMERIC scale), so sums never accumulate float error.
const SCALE = 9;
const FACTOR = 10n ** BigInt(SCALE);

export function toUnits(value) {
  if (value === null || value === undefined || value === '') return 0n;
  let text;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Invalid decimal value');
    text = value.toFixed(SCALE);
  } else if (typeof value === 'bigint') {
    return value * FACTOR;
  } else text = String(value).trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new TypeError(`Invalid decimal value: ${text}`);
  const fraction = (match[3] || '').padEnd(SCALE + 1, '0');
  let units = BigInt(match[2]) * FACTOR + BigInt(fraction.slice(0, SCALE));
  if (fraction[SCALE] >= '5') units += 1n; // half away from zero beyond NUMERIC scale
  return match[1] === '-' ? -units : units;
}

/** Rounds units half away from zero and returns a decimal string. */
export function formatUnits(units, digits = 2) {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const divisor = 10n ** BigInt(SCALE - digits);
  let rounded = absolute / divisor;
  if ((absolute % divisor) * 2n >= divisor) rounded += 1n;
  const power = 10n ** BigInt(digits);
  const whole = rounded / power;
  const text = digits ? `${whole}.${(rounded % power).toString().padStart(digits, '0')}` : `${whole}`;
  return negative && rounded !== 0n ? `-${text}` : text;
}

/** Integer count from units (counts are whole numbers in the source). */
export function unitsToCount(units) { return Number(units / FACTOR); }

/** Divides two unit values; returns units (for money per order) or null for a zero divisor. */
export function divideUnits(numerator, denominator) {
  if (denominator === 0n) return null;
  const scaled = numerator * FACTOR * 2n / denominator;
  return (scaled + (scaled >= 0n ? 1n : -1n)) / 2n; // half away from zero
}

/** Ratio as a JavaScript number with 6 decimals, or null for a zero divisor. */
export function ratio(numerator, denominator) {
  if (denominator === 0n) return null;
  return Number(divideUnits(numerator * 1000000n, denominator) / FACTOR) / 1000000;
}
