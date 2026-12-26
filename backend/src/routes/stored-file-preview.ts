import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { validationResult } from 'express-validator';
import type { Response } from 'express';
import blobServiceClient, { containerName, generateBlobSASUrl } from '../config/azure';
import type { AuthRequest } from '../middleware/auth.middleware';

const previewTypes: ReadonlyMap<string, string> = new Map([
  ['.pdf', 'application/pdf'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.txt', 'text/plain; charset=utf-8'],
]);
const maxPdfPreviewBytes = 20 * 1024 * 1024;
type File = { file_name: string; blob_url: string };

export function storedFilePreview(findFile: (id: string, userId: string | undefined) => Promise<File | undefined>,
  ownerPath: (userId: string) => string) {
  const blobName = (file: File, userId: string) => {
    const path = new URL(file.blob_url).pathname;
    const prefix = `/${containerName}/${ownerPath(userId)}/`;
    return path.startsWith(prefix) ? decodeURIComponent(path.slice(containerName.length + 2)) : null;
  };
  return {
    async access(req: AuthRequest, res: Response) {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid document ID' });
      try {
        const file = await findFile(req.params.id, req.userId);
        if (!req.userId || !file) return res.status(404).json({ error: 'File not found' });
        const name = blobName(file, req.userId);
        if (!name) return res.status(500).json({ error: 'Could not open this file' });
        const contentType = previewTypes.get(extname(file.file_name).toLowerCase());
        const filename = encodeURIComponent(file.file_name).replace(/['()*]/g, character =>
          `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
        const accessUrl = generateBlobSASUrl(file.blob_url, 0.25, {
          contentType: contentType ?? 'application/octet-stream',
          contentDisposition: `${contentType ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
        });
        if (accessUrl === file.blob_url) return res.status(500).json({ error: 'Could not open this file' });
        return res.set('Cache-Control', 'no-store').json({ access_url: accessUrl, previewable: !!contentType, file_name: file.file_name });
      } catch {
        return res.status(500).json({ error: 'Could not open this file' });
      }
    },
    async preview(req: AuthRequest, res: Response) {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid document ID' });
      const abort = new AbortController();
      const cancel = () => abort.abort();
      res.once('close', cancel);
      try {
        const file = await findFile(req.params.id, req.userId);
        if (!req.userId || !file) return res.status(404).json({ error: 'File not found' });
        if (extname(file.file_name).toLowerCase() !== '.pdf') {
          return res.status(415).json({ error: 'Only PDFs use this preview endpoint' });
        }
        const name = blobName(file, req.userId);
        if (!name) return res.status(500).json({ error: 'Could not preview this file' });
        const blob = blobServiceClient.getContainerClient(containerName).getBlobClient(name);
        const options = { abortSignal: abort.signal };
        const { contentLength, etag } = await blob.getProperties(options);
        if (contentLength === undefined || !etag) return res.status(502).json({ error: 'Could not preview this file' });
        if (contentLength > maxPdfPreviewBytes) return res.status(413).json({ error: 'PDF exceeds the preview size limit' });

        const download = await blob.download(0, undefined, { ...options, conditions: { ifMatch: etag } });
        if (!download.readableStreamBody) return res.status(502).json({ error: 'Could not preview this file' });
        res.set({
          'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf', 'Content-Length': String(contentLength),
          'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff',
        });
        await pipeline(download.readableStreamBody, res, { signal: abort.signal });
      } catch {
        if (!abort.signal.aborted && !res.headersSent) res.status(502).json({ error: 'Could not preview this file' });
      } finally {
        res.off('close', cancel);
      }
    },
  };
}
