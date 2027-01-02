import { financialCurrencies } from '../utils/finance';

// Finance currencies, plus a record's older saved code so editing it does not force a change.
export default function CurrencySelect({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const options: string[] = [...financialCurrencies];
  if (value && !options.includes(value)) options.push(value);
  return <select id={id} required value={value} onChange={event => onChange(event.target.value)}>
    {options.map(code => <option key={code} value={code}>{code}</option>)}</select>;
}
