import multer from 'multer';

// Browsers send file names as raw UTF-8; multer's default (latin1) garbles names like "résumé.pdf".
// multer 2 supports defParamCharset, but @types/multer does not list it yet.
const options: multer.Options & { defParamCharset: string } = { storage: multer.memoryStorage(), defParamCharset: 'utf8' };

export const memoryUpload = () => multer(options);
