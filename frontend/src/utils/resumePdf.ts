import { downloadBlob } from './exportUtils';

export const resumeFields = [
  { key: 'name', label: 'Full name', max: 120, rows: 0 },
  { key: 'headline', label: 'Professional headline', max: 140, rows: 0 },
  { key: 'contact', label: 'Location, email, and professional links', max: 360, rows: 0 },
  { key: 'summary', label: 'Professional summary', max: 600, rows: 3 },
  { key: 'experience', label: 'Experience (newest first)', max: 4000, rows: 7 },
  { key: 'skills', label: 'Technical skills', max: 1200, rows: 2 },
  { key: 'projects', label: 'Selected projects', max: 1800, rows: 4 },
  { key: 'education', label: 'Education and certifications', max: 1200, rows: 2 },
] as const;
export type ResumeContent = Partial<Record<typeof resumeFields[number]['key'], string>>;
type TextLine = { text: string; x: number; y: number; size: number; bold: boolean; color: string };
const unsupported = /[^\n\r\t\x20-\x7e\xa0-\xffƒ–—‘’‚“”„†‡•…€‰‹›ˆ™Œœ˜ŠšŸŽž]/u;
export const paper = { width: 612, height: 792, margin: 43.2 };

export async function prepareResumePdf(content: ResumeContent) {
  const cleaned = Object.fromEntries(resumeFields.map(({ key }) =>
    [key, (content[key] ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim()])) as Record<keyof ResumeContent, string>;
  const unsupportedField = resumeFields.find(({ key }) => unsupported.test(cleaned[key]));
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter', compress: true, putOnlyUsedFonts: true });
  const { width, height, margin } = paper;
  const lines: TextLine[] = [];
  const rules: number[] = [];
  let y = margin;
  function write(text: string, size: number, bold = false, indent = 0, bullet = false, color = '#152034') {
    if (!text) return;
    doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size);
    const x = margin + indent;
    const wrapped: string[] = doc.splitTextToSize(text, width - margin - x - 1);
    for (const [index, value] of wrapped.entries()) {
      if (bullet && index === 0) lines.push({ text: '•', x: margin, y: y + size, size, bold, color });
      lines.push({ text: value, x, y: y + size, size, bold, color });
      y += size * 1.27;
    }
  }
  write(cleaned.name, 23, true);
  write(cleaned.headline, 11, true);
  write(cleaned.contact, 9.5, false, 0, false, '#33475b');
  const sections = [
    ['summary', 'Professional Summary'], ['experience', 'Experience'], ['skills', 'Technical Skills'],
    ['projects', 'Selected Projects'], ['education', 'Education & Certifications'],
  ] as const;
  for (const [field, title] of sections) {
    if (!cleaned[field]) continue;
    y += 9;
    write(title.toUpperCase(), 10, true, 0, false, '#233e58');
    rules.push(y);
    y += 3;
    const structured = field === 'experience' || field === 'projects';
    for (const line of cleaned[field].split('\n').map(line => line.trim()).filter(Boolean)) {
      const bullet = structured && /^[-•]\s+/.test(line);
      if (structured && !bullet) y += 3;
      write(bullet ? line.replace(/^[-•]\s+/, '') : line, 10.5, structured && !bullet, bullet ? 10 : 0, bullet);
    }
  }
  const issue = !cleaned.name ? 'Enter a full name to prepare the PDF.'
    : !cleaned.experience ? 'Add your experience to prepare the PDF.'
      : unsupportedField ? `${unsupportedField.label} contains characters this PDF font cannot display. Replace those characters to download.`
        : y > height - margin ? 'This exceeds one page at 10.5 pt. Shorten older roles, bullets, or optional sections to download.' : null;
  let blob: Blob | undefined;
  return {
    lines, rules, issue, previewHeight: Math.max(height, y + margin),
    download() {
      if (issue) return;
      if (!blob) {
        for (const rule of rules) doc.setDrawColor('#aeb9c4').setLineWidth(.5).line(margin, rule, width - margin, rule);
        for (const line of lines) {
          doc.setFont('helvetica', line.bold ? 'bold' : 'normal').setFontSize(line.size).setTextColor(line.color);
          doc.text(line.text, line.x, line.y);
        }
        doc.setProperties({ title: `${cleaned.name} - Resume` });
        blob = doc.output('blob');
      }
      const filename = cleaned.name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-');
      downloadBlob(blob, `${filename}-Resume.pdf`);
    },
  };
}
