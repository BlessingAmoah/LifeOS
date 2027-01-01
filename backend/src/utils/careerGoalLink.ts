import { body } from 'express-validator';
import pool from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';

// Employment records may count toward one of the signed-in user's career goals; null removes the link.
export const careerGoalLink = () => body('career_goal_id').optional({ values: 'null' }).isUUID().bail()
  .custom(async (id: string, { req }) => {
    const { rowCount } = await pool.query('SELECT 1 FROM career_goals WHERE id = $1 AND user_id = $2',
      [id, (req as AuthRequest).userId]);
    if (!rowCount) throw new Error('Choose one of your career goals.');
  });
