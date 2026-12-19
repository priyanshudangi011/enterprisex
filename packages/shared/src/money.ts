/**
 * Exact monetary helpers using BigInt scaled minor units (scale = 4 for unit prices/costs,
 * scale = 2 for currency ledger amounts). Never uses binary floating-point arithmetic.
 */

const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

export function parseDecimalToScaled(value: string | number | bigint, scale = 2): bigint {
  if (typeof value === 'bigint') {
    return value * 10n ** BigInt(scale);
  }
  const str = String(value).trim();
  if (!DECIMAL_RE.test(str)) {
    throw new Error(`Invalid decimal value: "${str}"`);
  }
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const padded = fracPart.padEnd(scale + 1, '0');
  const kept = padded.slice(0, scale);
  const roundDigit = Number(padded[scale] ?? '0');

  let scaled = BigInt(intPart + (kept || ''));
  // Half-up rounding
  if (roundDigit >= 5) {
    scaled += 1n;
  }
  return negative ? -scaled : scaled;
}

export function formatScaledDecimal(scaled: bigint, scale = 2): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const factor = 10n ** BigInt(scale);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(scale, '0');
  return `${negative ? '-' : ''}${intPart.toString()}${scale > 0 ? '.' + fracPart : ''}`;
}

export function toCents(value: string | number | bigint): bigint {
  return parseDecimalToScaled(value, 2);
}

export function fromCents(cents: bigint): string {
  return formatScaledDecimal(cents, 2);
}

export function addMoney(a: string, b: string, scale = 2): string {
  return formatScaledDecimal(parseDecimalToScaled(a, scale) + parseDecimalToScaled(b, scale), scale);
}

export function subMoney(a: string, b: string, scale = 2): string {
  return formatScaledDecimal(parseDecimalToScaled(a, scale) - parseDecimalToScaled(b, scale), scale);
}

export function multiplyQtyPrice(qty: string, unitPrice: string): string {
  const qtyScaled = parseDecimalToScaled(qty, 4);
  const priceScaled = parseDecimalToScaled(unitPrice, 4);
  // product has scale 8 -> round half-up to scale 2
  const product = qtyScaled * priceScaled;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const divisor = 1_000_000n; // 10^(8-2)
  const remainder = abs % divisor;
  let cents = abs / divisor;
  if (remainder * 2n >= divisor) {
    cents += 1n;
  }
  return formatScaledDecimal(negative ? -cents : cents, 2);
}

export function percentOfMoney(amount: string, percent: string): string {
  const amtCents = parseDecimalToScaled(amount, 2);
  const pctScaled = parseDecimalToScaled(percent, 4); // e.g., 18.0000%
  const product = amtCents * pctScaled;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const divisor = 1_000_000n; // 100 * 10^4
  const remainder = abs % divisor;
  let cents = abs / divisor;
  if (remainder * 2n >= divisor) {
    cents += 1n;
  }
  return formatScaledDecimal(negative ? -cents : cents, 2);
}

export function sumMoney(values: readonly string[], scale = 2): string {
  let total = 0n;
  for (const v of values) {
    total += parseDecimalToScaled(v, scale);
  }
  return formatScaledDecimal(total, scale);
}

export function isBalancedJournal(lines: ReadonlyArray<{ debit: string; credit: string }>): {
  balanced: boolean;
  totalDebit: string;
  totalCredit: string;
  difference: string;
} {
  let totalDebit = 0n;
  let totalCredit = 0n;
  for (const line of lines) {
    totalDebit += parseDecimalToScaled(line.debit, 2);
    totalCredit += parseDecimalToScaled(line.credit, 2);
  }
  const diff = totalDebit - totalCredit;
  return {
    balanced: diff === 0n && totalDebit > 0n,
    totalDebit: formatScaledDecimal(totalDebit, 2),
    totalCredit: formatScaledDecimal(totalCredit, 2),
    difference: formatScaledDecimal(diff, 2),
  };
}

/**
 * Weighted-average unit cost calculation (scale = 4).
 */
export function weightedAverageCost(
  existingQty: string,
  existingAvgCost: string,
  receiptQty: string,
  receiptUnitCost: string
): string {
  const eq = parseDecimalToScaled(existingQty, 4);
  const ea = parseDecimalToScaled(existingAvgCost, 4);
  const rq = parseDecimalToScaled(receiptQty, 4);
  const ra = parseDecimalToScaled(receiptUnitCost, 4);
  const totalQty = eq + rq;
  if (totalQty <= 0n) {
    return formatScaledDecimal(ra, 4);
  }
  const totalValue = eq * ea + rq * ra; // scale 8
  // Divide by totalQty (scale 4) => scale 4
  const rounded = (totalValue + totalQty / 2n) / totalQty;
  return formatScaledDecimal(rounded, 4);
}
