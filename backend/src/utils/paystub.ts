export type Paystub = {
  pay_date: string;
  gross: string;
  taxes: string;
  net: string;
  deductions: { label: string; amount: string }[];
  deposits: { suffix: string; amount: string }[];
};

const amountPattern = /^(?:-?\$?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}-?)$/;
const cents = (text: string) => BigInt(text.replace(/[^\d]/g, ''));
const decimal = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

export function extractPayroll(pages: { text: string; x: number }[][][]): Paystub | null {
  const lines = pages.flat();
  const amounts = (label: string, right: boolean) => lines.flatMap(line => {
    const index = line.findIndex(cell => cell.text.toLowerCase() === label && (cell.x >= 300) === right);
    if (index < 0) return [];
    const numbers = line.slice(index + 1).filter(cell => (cell.x >= 300) === right && amountPattern.test(cell.text));
    return numbers.length === 2 ? [cents(numbers[0].text)] : [];
  });
  const grossValues = amounts('total earnings', false);
  const taxValues = amounts('total taxes', false);
  const netValues = amounts('net pay', true);
  if ([grossValues, taxValues, netValues].some(values => values.length !== 1)) return null;
  const [gross] = grossValues;
  const [taxes] = taxValues;
  const [net] = netValues;
  const dates = lines.flatMap(line => {
    const field = line.findIndex(cell => /^advice date:?$/i.test(cell.text));
    const match = field !== -1 && /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(line[field + 1]?.text ?? '');
    return match ? [`${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`] : [];
  });
  const stamp = Date.parse(dates[0]);
  if (new Set(dates).size !== 1 || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== dates[0]) return null;
  const deposits: Paystub['deposits'] = [];
  let total = 0n;
  for (const line of lines) {
    const right = line.filter(cell => cell.x >= 300);
    const match = /^[X*•]{3,}(\d{4})\s+(\$?[\d,]+\.\d{2})(?:\s+(?:checking|savings))?$/i
      .exec(right.map(cell => cell.text).join(' '));
    if (!match || !amountPattern.test(match[2])) continue;
    const value = cents(match[2]);
    deposits.push({ suffix: match[1], amount: decimal(value) });
    total += value;
  }
  if (total !== net) return null;
  const deductions = ['Retirement', 'Benefits', 'Other'].flatMap(label => {
    const values = amounts(`total ${label.toLowerCase()}`, false);
    return values.length === 1 ? [{ label, amount: decimal(values[0]) }] : [];
  });
  return { pay_date: dates[0], gross: decimal(gross), taxes: decimal(taxes), net: decimal(net), deductions, deposits };
}
