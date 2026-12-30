type PayAmounts = {
  gross: string;
  taxes: string;
  net: string;
  deductions: { label: string; amount: string }[];
  items?: { kind: 'earnings' | 'tax' | 'deduction' | 'employee_contribution' | 'employer_contribution'; label: string; amount: string }[];
};

export type Paystub = PayAmounts & {
  pay_date: string;
  deposits: { suffix: string; amount: string }[];
  ytd: PayAmounts;
};

const moneyDigits = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}`;
const amountPattern = new RegExp(`^-?\\$?${moneyDigits}-?$`);
const cents = (text: string) => BigInt(text.replace(/[^\d]/g, ''));
const decimal = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const contributionPlan = /\b(?:40[13]\s*\(?[kb]\)?|457\s*\(?b\)?|hsa|dcfsa|fsa|espp|pension|retirement)(?!\w)/i;
const employerLabel = /\bemployer\b|\bemployer(?=match|contribution)|\ber\b|\b(?:401k|403b|457b)employer/i;
const contributionLabel = (label: string) => contributionPlan.test(label) || /match|contribution/i.test(label);
const retirementSubtotal = /^total retirement(?:\s*:\s*|\s*(?=[-$\d])|$)/i;
const payrollSection = /^(?:earnings|taxes|retirement|benefits|other|deductions)(?:\s*:)?$/i;
const preTax401k = /^(?:\*+\s*)?(401\s*(?:k|\(k\))\s+pre[ -]?tax)\s*([-$\d].*)$/i;
const joinedRetirementAmounts = new RegExp(`^(\\$?${moneyDigits}-)(\\$?${moneyDigits}-?)$`);

function retirementAmounts(text: string) {
  const clean = text.trim();
  const joined = joinedRetirementAmounts.exec(clean);
  if (joined) return joined.slice(1);
  const amounts = clean.replace(/(\.\d{2})\s+-(?=\s|$)/g, '$1-').split(/\s+/);
  return amounts.length === 2 && amounts.every(amount => amountPattern.test(amount)) ? amounts : undefined;
}

function retirementRows(lines: { text: string; x: number }[][], right: boolean) {
  const rows = new Map<number, { label: string; amounts: string[] }>();
  let inRetirement = false;
  for (let index = lines.length - 1; index >= 0; index--) {
    const cells = lines[index].filter(cell => (cell.x >= 300) === right);
    const text = cells.map(cell => cell.text).join(' ')
      .replace(/\bempty\s+cell\b/gi, '').trim();
    if (retirementSubtotal.test(text)) inRetirement = true;
    else if (/^(?:total|net pay)\b/i.test(text) || payrollSection.test(cells[0]?.text ?? '')) inRetirement = false;
    else if (inRetirement) {
      const match = preTax401k.exec(text);
      if (!match) continue;
      const amounts = retirementAmounts(match[2]);
      if (amounts) rows.set(index, { label: match[1], amounts });
    }
  }
  return rows;
}

function payrollItems(pages: { text: string; x: number }[][][], yearToDate: boolean): NonNullable<Paystub['items']> {
  const items: NonNullable<Paystub['items']> = [];
  const periodColumns = (cells: { text: string; x: number }[]) => {
    const period = cells.find(cell => /^(?:this )?period$/i.test(cell.text));
    const ytd = cells.find(cell => /^(?:year[- ]to[- ]date|ytd)$/i.test(cell.text));
    return period && ytd && period.x < ytd.x ? { start: period.x - 12, end: ytd.x - 12 } : undefined;
  };
  const itemAmount = (raw: string) => {
    const value = cents(raw);
    return value === 0n ? null : `${raw.startsWith('-') || raw.endsWith('-') ? '-' : ''}${decimal(value)}`;
  };
  const columnAmounts = (cells: { text: string; x: number }[], { start, end }: NonNullable<ReturnType<typeof periodColumns>>) =>
    cells.filter(cell => (yearToDate ? cell.x >= end : cell.x >= start && cell.x < end) && amountPattern.test(cell.text));
  for (const lines of pages) {
    // Retirement can be on either side, with or without a separate heading.
    const leftRetirement = retirementRows(lines, false);
    const rightRetirement = retirementRows(lines, true);
    const addEmployee401k = ({ label, amounts }: { label: string; amounts: string[] }) => {
      const amount = itemAmount(amounts[yearToDate ? 1 : 0]);
      if (amount) items.push({ kind: 'employee_contribution', label, amount });
    };
    let columns: ReturnType<typeof periodColumns>;
    let rightColumns: ReturnType<typeof periodColumns>;
    let benefits = false;
    let kind: NonNullable<Paystub['items']>[number]['kind'] | undefined;
    for (const [index, line] of lines.entries()) {
      const right = line.filter(cell => cell.x >= 300);
      rightColumns = periodColumns(right) ?? rightColumns;
      const rightLabel = right.map(cell => cell.text.replace(/\bempty\s+cell\b/gi, '').trim()).filter(Boolean).join(' ');
      if (/^(?:other benefits(?: and information)?|employer contributions)$/i.test(rightLabel)) benefits = true;
      else if (/^(?:net pay|federal taxable wages|tax withholding)\b/i.test(rightLabel)) benefits = false;
      if (benefits && rightColumns) {
        const { start } = rightColumns;
        const name = right.filter(cell => cell.x < start).map(cell => cell.text).join(' ').trim();
        const amounts = columnAmounts(right, rightColumns);
        if (employerLabel.test(name) && contributionLabel(name) && amounts.length === 1) {
          const amount = itemAmount(amounts[0].text);
          if (amount) items.push({ kind: 'employer_contribution', label: name, amount });
        }
      }

      const right401k = rightRetirement.get(index);
      if (right401k) addEmployee401k(right401k);
      const employee401k = leftRetirement.get(index);
      if (employee401k) {
        addEmployee401k(employee401k);
        continue;
      }

      const left = line.filter(cell => cell.x < 300);
      const label = left[0]?.text;
      if (!label) continue;
      if (/^earnings$/i.test(label)) kind = 'earnings';
      else if (/^taxes$/i.test(label)) kind = 'tax';
      else if (/^(?:retirement|benefits|other|deductions)$/i.test(label) &&
          left.every((cell, index) => index === 0 || !amountPattern.test(cell.text))) kind = 'deduction';
      else if (/^total\b/i.test(label)) kind = undefined;

      const header = periodColumns(left);
      if (header) {
        columns = header;
        continue;
      }
      if (!kind || !columns) continue;
      const { start } = columns;
      const values = columnAmounts(left, columns);
      if (values.length !== 1) continue;
      const name = left.filter(cell => cell.x < start).map(cell => cell.text.replace(/\bempty\s+cell\b/gi, '').trim())
        .filter(text => text && !amountPattern.test(text)).join(' ').replace(/^\*+\s*/, '');
      if (!name) continue;
      const amount = itemAmount(values[0].text);
      if (!amount) continue;
      if (employerLabel.test(name)) {
        if (kind === 'deduction' && /\b(?:match|contribution)\b/i.test(name)) {
          items.push({ kind: 'employer_contribution', label: name, amount });
        }
      } else {
        const contribution = contributionPlan.test(name) || /\b(?:employee|ee)\s+contribution\b/i.test(name);
        items.push({ kind: kind === 'deduction' && contribution ? 'employee_contribution' : kind, label: name, amount });
      }
    }
  }
  return items;
}

export function extractPayroll(pages: { text: string; x: number }[][][]): Paystub | { error: string } {
  const lines = pages.flat();
  const amounts = (label: string, right: boolean) => lines.flatMap(line => {
    const cells = line.filter(cell => (cell.x >= 300) === right)
      .map(cell => cell.text.replace(/\bempty\s+cell\b/gi, '').trim());
    const heading = label === 'total retirement' ? retirementSubtotal
      : new RegExp(`^${label}(?:\\s*:\\s*|\\s+(?=[-$\\d])|$)`, 'i');
    const index = cells.findIndex(cell => heading.test(cell));
    if (index < 0) return [];
    const tail = [cells[index].replace(heading, ''), ...cells.slice(index + 1)].join(' ');
    const numbers = (label === 'total retirement' ? retirementAmounts(tail) : undefined)
      ?? tail.split(/\s+/).filter(text => amountPattern.test(text));
    return numbers.length === 2 ? [numbers.map(cents)] : [];
  });
  const grossValues = amounts('total earnings', false);
  const taxValues = amounts('total taxes', false);
  const netValues = amounts('net pay', true);
  if ([grossValues, taxValues, netValues].some(values => values.length !== 1)) {
    return { error: 'Could not identify current-period earnings, taxes, and net pay. Use the original text PDF for one pay period, not a year-to-date summary.' };
  }
  const [[gross, ytdGross]] = grossValues;
  const [[taxes, ytdTaxes]] = taxValues;
  const [[net, ytdNet]] = netValues;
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
  const deductionTotals = ['Retirement', 'Benefits', 'Other'].flatMap(label => {
    const heading = `total ${label.toLowerCase()}`;
    const values = [...amounts(heading, false), ...(label === 'Retirement' ? amounts(heading, true) : [])];
    return values.length === 1 ? [{ label, amounts: values[0] }] : [];
  });
  const deductions = (column: number) => deductionTotals.map(({ label, amounts }) => ({ label, amount: decimal(amounts[column]) }));
  const items = payrollItems(pages, false);
  const ytdItems = payrollItems(pages, true);
  return { pay_date: dates[0], gross: decimal(gross), taxes: decimal(taxes), net: decimal(net),
    deductions: deductions(0), deposits, ...(items.length ? { items } : {}),
    ytd: { gross: decimal(ytdGross), taxes: decimal(ytdTaxes), net: decimal(ytdNet), deductions: deductions(1),
      ...(ytdItems.length ? { items: ytdItems } : {}) } };
}
