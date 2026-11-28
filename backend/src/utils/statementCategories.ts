const expenseCategories: ReadonlyArray<readonly [string, RegExp]> = [
  ['Gas & Fuel', /^(?:gas station|fuel|(?:costco|safeway|kroger|walmart|sam s club|shell) (?:gas|fuel)|shell oil|shell(?: \d+|$)|chevron(?! federal)|exxon(?:mobil)?|sunoco|speedway|circle k fuel)\b/],
  ['Groceries', /^(?:grocer(?:ies|y(?: store)?)|whole foods(?: market)?|trader joe s|aldi|kroger|safeway|publix|wegmans|heb|h e b|food lion|stop and shop)\b/],
  ['Dining Out', /^(?:restaurant|dining|cafe|coffee shop|starbucks|dunkin|mcdonald s|mcdonalds|chipotle|chick fil a|doordash|uber eats|ubereats|grubhub|panera(?: bread)?|taco bell|pizza hut)\b/],
  ['Entertainment', /^(?:netflix|hulu|disney plus|spotify|amc theatres|amc theaters|regal cinemas|ticketmaster|prime video|amazon prime video|playstation network|xbox game pass)\b/],
  ['Shopping', /^(?:retail purchase|amazon marketplace|amazon retail|amazon mktp|amzn mktp|etsy|ebay|best buy|home depot|ikea|macy s|macys|nordstrom)\b/],
  ['Transportation', /^(?:uber trip|lyft ride|parking(?: meter| garage)?|toll(?:s| road)?|ez pass|e zpass)\b/],
  ['Utilities', /^(?:utility bill|electric(?:ity)? bill|water bill|natural gas bill|pge|pg e|con edison|duke energy|xfinity|spectrum internet)\b/],
  ['Housing', /^(?:rent payment|monthly rent|apartment rent)\b/],
  ['Healthcare', /^(?:pharmacy|cvs pharmacy|walgreens pharmacy|dental(?: care| clinic)?|medical copay|urgent care)\b/],
  ['Travel', /^(?:delta air lines|united airlines|american airlines|southwest airlines|airbnb|marriott|hilton hotel|expedia)\b/],
  ['Insurance', /^(?:insurance premium|geico|progressive insurance|state farm insurance)\b/],
];

export function suggestStatementCategory(description: string, type: 'income' | 'expense'): string | null {
  const merchant = description.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(?:(?:pos(?: debit| purchase)?|debit card(?: purchase)?|card purchase|purchase|sq|tst) )+/, '');
  if (type === 'income') {
    if (/^(?:monthly )?interest (?:paid|earned)\b/.test(merchant)) return 'Interest';
    if (/\b(?:payroll|salary|early pay edipayment)\b/.test(merchant)) return 'Salary';
    return null;
  }
  return expenseCategories.find(([, match]) => match.test(merchant))?.[0] ?? null;
}
