export const writingFonts = {
  arial: 'Arial',
  helvetica: 'Helvetica',
  times: 'Times New Roman',
  courier: 'Courier New',
  georgia: 'Georgia',
  verdana: 'Verdana',
  comic: 'Comic Sans MS',
} as const;

export function isWritingFont(value: unknown): value is keyof typeof writingFonts {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(writingFonts, value);
}
