import { body } from 'express-validator';

export const staleReview = {
  code: 'stale_review',
  error: 'This occurrence changed after you opened the review.',
};

export const taskReviewField = () => body('expected_review').optional().isString().bail()
  .matches(/^(?:r:\d{1,10}|s:\d{1,10}:\d{1,10}(?::\d{4}-\d{2}-\d{2})?)$/);

export const habitReviewField = () => body('expected_review').optional().isString().bail()
  .isLength({ max: 8500 }).bail()
  .matches(/^\d{1,10}\|(?:\d{4}-\d{2}-\d{2}:\d{1,10}(?:,\d{4}-\d{2}-\d{2}:\d{1,10})*)?$/);
