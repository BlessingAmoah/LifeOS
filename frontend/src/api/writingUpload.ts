import api from '../services/api';

const partSize = 12_000;

export async function saveWriting<Content, Result>(
  content: Content,
  save: (body: { content: Content } | { writing_upload: { id: string; parts: number } }) => Promise<Result>,
  id: string = crypto.randomUUID(),
): Promise<Result> {
  const text = JSON.stringify(content);
  if (text.length <= partSize) return save({ content });

  let parts = 0;
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + partSize, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    await api.put(`/writing-uploads/${id}/${parts++}`, { data: text.slice(start, end) });
    start = end;
  }
  const saved = await save({ writing_upload: { id, parts } });
  void api.delete(`/writing-uploads/${id}`).catch(() => { /* The server expires leftover parts. */ });
  return saved;
}
