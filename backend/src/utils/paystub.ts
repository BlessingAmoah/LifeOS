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

export function extractPayroll(pages: { text: string; x: number }[][][]): Paystub | { error: string } {
  const lines = pages.flat();
  const amounts = (label: string, right: boolean) => lines.flatMap(line => {
    const cells = line.filter(cell => (cell.x >= 300) === right)
      .map(cell => cell.text.replace(/\bempty\s+cell\b/gi, '').trim());
    const heading = new RegExp(`^${label}(?:\\s*:\\s*|\\s+(?=[-$\\d])|$)`, 'i');
    const index = cells.findIndex(cell => heading.test(cell));
    if (index < 0) return [];
    const numbers = [cells[index].replace(heading, ''), ...cells.slice(index + 1)]
      .join(' ').split(/\s+/).filter(text => amountPattern.test(text));
    return numbers.length === 2 ? [cents(numbers[0])] : [];
  });
  const grossValues = amounts('total earnings', false);
  const taxValues = amounts('total taxes', false);
  const netValues = amounts('net pay', true);
  if ([grossValues, taxValues, netValues].some(values => values.length !== 1)) {
    return { error: 'Could not identify current-period earnings, taxes, and net pay. Use the original text PDF for one pay period, not a year-to-date summary.' };
  }
  const [gross] = grossValues;
  const [taxes] = taxValues;
  const [net] = netValues;
  const dates = lines.flatMap(line => {
    const match = /(?:^|\s)advice\s+date(?:\s*:\s*|\s+)(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\s|$)/i
      .exec(line.map(cell => cell.text).join(' '));
    return match ? [`${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`] : [];
  });
  const stamp = Date.parse(dates[0]);
  if (new Set(dates).size !== 1 || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== dates[0]) {
    return { error: 'Could not verify a single pay date. Use the original paystub showing the Advice Date for one pay period.' };
  }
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
  if (!deposits.length && net !== 0n) {
    return { error: 'Could not read the direct-deposit breakdown. Use the full paystub showing masked account endings and deposit amounts.' };
  }
  if (total !== net) {
    return { error: 'The masked deposits do not add up to current-period net pay. Check that the PDF includes the full direct-deposit breakdown.' };
  }
  const deductions = ['Retirement', 'Benefits', 'Other'].flatMap(label => {
    const values = amounts(`total ${label.toLowerCase()}`, false);
    return values.length === 1 ? [{ label, amount: decimal(values[0]) }] : [];
  });
  return { pay_date: dates[0], gross: decimal(gross), taxes: decimal(taxes), net: decimal(net), deductions, deposits };
}
