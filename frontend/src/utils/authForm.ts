import { isAxiosError } from 'axios';

export const authEmailRules = {
  required: 'Enter your email address.',
  pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter a valid email address.' },
};

export function authRequestError(error: unknown, fallback: string) {
  if (isAxiosError<{ error?: unknown }>(error) && typeof error.response?.data?.error === 'string') {
    return error.response.data.error;
  }
  return error instanceof Error && !isAxiosError(error) ? error.message : fallback;
}
