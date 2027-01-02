import { addDays, addMonths, format, parseISO } from 'date-fns';

// Planning templates only. Keep wording factual and conservative; never add fees or processing times.
// DSOs advise only F-1 students (including STEM OPT); employer-sponsored paths go through the employer's immigration attorney.
const pathAdvisors: Record<string, string> = { stem_opt: 'your DSO', h1b: "your employer's immigration attorney",
  green_card: "your employer's immigration attorney" };
const generalAdvisor = 'an official government source or a licensed immigration adviser';
export function immigrationPathDisclaimer(pathKeys: string[]) {
  const advisors = [...new Set((pathKeys.length ? pathKeys : ['custom']).map(key => pathAdvisors[key] ?? generalAdvisor))];
  return `Planning template, not legal advice — confirm with ${advisors.join(' or ')}.`;
}

type DueRule = { anchor: string; days?: number; months?: number };
export type PathTemplateStep = {
  key: string;
  title: string;
  documents: string;
  followUp: string;
  due?: DueRule;
  critical?: boolean;
  windowDays?: number;
};
export type PathTemplate = {
  key: string;
  label: string;
  summary: string;
  /** Case types this template is suggested for. */
  fits: RegExp;
  anchors: { key: string; label: string }[];
  steps: PathTemplateStep[];
};

export const immigrationPaths: PathTemplate[] = [
  {
    key: 'stem_opt',
    label: 'STEM OPT extension',
    summary: 'DSO recommendation, signed I-983, I-765 filing, receipt notice, and I-983 evaluations.',
    fits: /\b(f-?1|opt|stem)\b/i,
    anchors: [
      { key: 'opt_end_date', label: 'Current OPT end date' },
      { key: 'i765_filed_date', label: 'I-765 filing date' },
      { key: 'stem_start_date', label: 'STEM OPT start date' },
    ],
    steps: [
      {
        key: 'dso_recommendation', title: 'Request DSO recommendation and new I-20 for STEM OPT',
        documents: 'Completed Form I-983; employer E-Verify information; copy of current EAD',
        followUp: 'Ask your DSO how soon after the SEVIS recommendation you need to file Form I-765.',
      },
      {
        key: 'signed_i983', title: 'Complete and sign Form I-983 training plan with your employer',
        documents: 'Form I-983 signed by you and your employer',
        followUp: 'Keep a copy of the signed plan. Your DSO reviews it before recommending STEM OPT.',
      },
      {
        key: 'file_i765', title: 'File Form I-765 for the STEM OPT extension',
        documents: 'STEM OPT I-20 with DSO recommendation; copy of current EAD; passport; I-94; copy of STEM degree; passport-style photos',
        followUp: 'You can file up to 90 days before your current OPT end date. USCIS should receive it before that date.',
        due: { anchor: 'opt_end_date' }, critical: true, windowDays: 90,
      },
      {
        key: 'receipt_notice', title: 'Save the I-797C receipt notice and check the 180-day automatic extension',
        documents: 'I-797C receipt notice; current or expired EAD',
        followUp: 'If filed on time, the receipt notice may extend work authorization up to 180 days while the application is pending. Confirm with your DSO.',
        due: { anchor: 'i765_filed_date', days: 30 },
      },
      {
        key: 'evaluation_12_month', title: 'Submit 12-month I-983 self-evaluation to your DSO',
        documents: 'I-983 evaluation section signed by you and your employer',
        followUp: 'Confirm the exact due date and submission method with your DSO.',
        due: { anchor: 'stem_start_date', months: 12 },
      },
      {
        key: 'evaluation_final', title: 'Submit final I-983 evaluation to your DSO',
        documents: 'Final I-983 evaluation signed by you and your employer',
        followUp: 'Also due if you leave the employer early. Confirm the exact date with your DSO.',
        due: { anchor: 'stem_start_date', months: 24 },
      },
    ],
  },
  {
    key: 'h1b',
    label: 'H-1B',
    summary: 'Cap registration and lottery, I-129 petition, approval, then change of status or visa stamping.',
    fits: /\bh-?1-?b\b/i,
    anchors: [
      { key: 'filing_deadline', label: 'Petition filing deadline on selection notice' },
      { key: 'start_date', label: 'Requested H-1B start date' },
    ],
    steps: [
      {
        key: 'cap_registration', title: 'Employer submits H-1B cap registration',
        documents: 'Passport details; degree information',
        followUp: 'Ask your employer or attorney to confirm the registration was submitted.',
      },
      {
        key: 'selection_result', title: 'Confirm the lottery selection result',
        documents: 'Selection notice (copy from employer or attorney)',
        followUp: 'Ask for a copy of the selection notice. It states the petition filing period.',
      },
      {
        key: 'file_i129', title: 'Employer files Form I-129 petition',
        documents: 'Passport; I-94; degree and transcripts; credential evaluation if needed; resume; prior I-20s and EADs',
        followUp: 'Your employer or attorney files the petition. Ask for a copy of what was filed.',
        due: { anchor: 'filing_deadline' }, critical: true,
      },
      {
        key: 'receipt_notice', title: 'Save the I-129 receipt notice (I-797C)',
        documents: 'I-797C receipt notice',
        followUp: 'Record the receipt number in your case notes.',
      },
      {
        key: 'approval', title: 'Save the I-797 approval notice',
        documents: 'I-797 approval notice',
        followUp: 'Check that your name, dates, and classification are correct.',
      },
      {
        key: 'status_or_stamping', title: 'Change of status takes effect or attend visa stamping',
        documents: 'I-797 approval notice; passport; employment verification letter; DS-160 confirmation and interview notice if stamping',
        followUp: 'Confirm with your attorney whether the petition requested change of status or consular processing.',
        due: { anchor: 'start_date' },
      },
    ],
  },
  {
    key: 'green_card',
    label: 'Green card',
    summary: 'PERM labor certification, I-140, priority date and Visa Bulletin checks, then I-485 with EAD and advance parole.',
    fits: /\b(green card|perm|i-?140|i-?485|eb-?[123])\b/i,
    anchors: [{ key: 'perm_certified_date', label: 'PERM certification date' }],
    steps: [
      {
        key: 'perm', title: 'Employer completes PERM labor certification',
        documents: 'Resume; degree and transcripts; experience verification letters',
        followUp: 'Record the PERM filing date. For PERM-based cases it usually becomes your priority date.',
      },
      {
        key: 'file_i140', title: 'Employer files Form I-140 immigrant petition',
        documents: 'Certified labor certification; degree and experience evidence',
        followUp: 'A labor certification is valid for 180 days after certification. Confirm the filing date with your attorney.',
        due: { anchor: 'perm_certified_date', days: 180 }, critical: true,
      },
      {
        key: 'priority_date', title: 'Record your priority date from the I-140 notice',
        documents: 'I-140 receipt or approval notice (I-797)',
        followUp: 'Add the priority date and category to your case notes.',
      },
      {
        key: 'visa_bulletin', title: 'Check the Visa Bulletin for your priority date',
        documents: 'Priority date; category; country of chargeability',
        followUp: 'Each month, compare your priority date with the chart USCIS says to use. Ask your attorney when you can file.',
      },
      {
        key: 'file_i485', title: 'File Form I-485 with I-765 (EAD) and I-131 (advance parole)',
        documents: 'Passport; birth certificate; I-94; I-140 notice; medical exam (I-693); passport-style photos; employment verification letter',
        followUp: 'Ask your attorney before any international travel while I-485 is pending.',
      },
      {
        key: 'biometrics', title: 'Attend the biometrics appointment',
        documents: 'Appointment notice; passport or other photo ID',
        followUp: 'Add the appointment to Immigration appointments when the notice arrives.',
      },
      {
        key: 'ead_ap', title: 'Save the EAD and advance parole documents',
        documents: 'EAD / advance parole card',
        followUp: 'Check the card details and note the validity dates.',
      },
    ],
  },
];

export const findImmigrationPath = (key: string) => immigrationPaths.find(path => path.key === key);
export const suggestedImmigrationPaths = (caseType: string) => immigrationPaths.filter(path => path.fits.test(caseType));

/** Builds a stable `custom_<slug>` key that the API accepts and that does not clash with paths already on the case. */
export function customPathKey(name: string, taken: string[]) {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 26) || 'path';
  const base = `custom_${slug}`;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${n}`;
  return key;
}

const dateText = (date: Date) => format(date, 'yyyy-MM-dd');
export const pathWindowOpens = (dueDate: string, windowDays: number) => dateText(addDays(parseISO(dueDate), -windowDays));

export function computePathDue(step: PathTemplateStep, anchors: Record<string, string>) {
  const anchor = step.due && anchors[step.due.anchor];
  if (!step.due || !anchor) return null;
  return dateText(addDays(addMonths(parseISO(anchor), step.due.months ?? 0), step.due.days ?? 0));
}

export const buildPathSteps = (path: PathTemplate, anchors: Record<string, string>) => path.steps.map(step => ({
  step_key: step.key, title: step.title, due_date: computePathDue(step, anchors),
  documents_needed: step.documents, follow_up: step.followUp, critical: step.critical === true,
}));
