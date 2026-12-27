import { formatPeso } from '../lib/format.ts';

export type DisclosureFigures = { totalAssets: string | null; totalLiabilities: string | null; netWorth: string };

/**
 * Checks a disclosure's own arithmetic. A mismatch is a question about the
 * record or its transcription. It is never a finding about the person.
 */
export function checkDisclosure(d: DisclosureFigures): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = [];
  if (d.totalAssets === null || d.totalLiabilities === null) {
    out.push({ code: 'partial', message: 'The source gives only some of the totals, so the net worth cannot be recomputed.' });
    return out;
  }
  // Work in centavos to avoid rounding.
  const cents = (v: string) => BigInt(Math.round(Number(v) * 100));
  const expected = cents(d.totalAssets) - cents(d.totalLiabilities);
  const gap = expected - cents(d.netWorth);
  if (gap > 100n || gap < -100n)
    out.push({
      code: 'arithmetic',
      message: `Assets minus liabilities give ${formatPeso(Number(expected) / 100)}, but the source states ${formatPeso(d.netWorth)}. The source’s figure is shown unchanged.`,
    });
  return out;
}
