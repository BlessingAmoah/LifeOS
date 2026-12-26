import express, { Request, Response } from 'express';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

// Global Search across all modules
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const userId = req.userId;
    const { q, modules } = req.query;
    
    if (!q || typeof q !== 'string' || q.trim().length === 0) {
      return res.status(400).json({ error: 'Search query is required' });
    }

    const searchTerm = `%${q.trim()}%`;
    const moduleList: string[] = modules 
      ? (typeof modules === 'string' ? modules.split(',') : Array.isArray(modules) ? modules.map(m => String(m)) : [])
      : [];
    const documentsOnly = moduleList.length === 1 && moduleList[0] === 'documents';
    const { document_type: documentType, year, offset, sort } = req.query;
    if (documentsOnly && (
      (documentType !== undefined && documentType !== 'file' && documentType !== 'text')
      || (year !== undefined && (typeof year !== 'string' || !/^[1-9]\d{3}$/.test(year)))
      || (offset !== undefined && (typeof offset !== 'string' || !/^\d{1,9}$/.test(offset)))
      || (sort !== undefined && sort !== 'newest' && sort !== 'name')
    )) {
      return res.status(400).json({ error: 'Invalid document search filters or offset' });
    }
    let documentNextOffset: number | null = null;
    
    const results: any = {
      journals: [],
      tasks: [],
      habits: [],
      reviews: [],
      health: [],
      documents: [],
      projects: [],
      financial: [],
      career: [],
      technical: [],
      books: [],
    };

    // Search Journals
    if (moduleList.length === 0 || moduleList.includes('journals')) {
      const journalsResult = await pool.query(
        `SELECT id, COALESCE(NULLIF(title, ''), 'Untitled') AS title, LEFT(body_text, 100) AS description,
                folder_id, created_at, 'journal' AS type
         FROM journal_workspace_entries
         WHERE user_id = $1 AND trashed_at IS NULL AND (title ILIKE $2 OR subtitle ILIKE $2 OR body_text ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.journals = journalsResult.rows;
    }

    // Search Tasks
    if (moduleList.length === 0 || moduleList.includes('tasks')) {
      const tasksResult = await pool.query(
        `SELECT id, title, notes AS description, period, starts_on::text AS starts_on, created_at, 'task' as type
         FROM planner_tasks
         WHERE user_id = $1 AND converted_at IS NULL AND (title ILIKE $2 OR notes ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.tasks = tasksResult.rows;
    }

    // Search Habits
    if (moduleList.length === 0 || moduleList.includes('habits')) {
      const habitsResult = await pool.query(
        `SELECT id, name, category, frequency, created_at, 'habit' as type
         FROM habits 
         WHERE user_id = $1 AND converted_at IS NULL AND (name ILIKE $2 OR category ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.habits = habitsResult.rows;
    }

    // Search Reviews
    if (moduleList.length === 0 || moduleList.includes('reviews')) {
      const reviewsResult = await pool.query(
        `SELECT id, review_type, wins, challenges, created_at, 'review' as type 
         FROM reviews 
         WHERE user_id = $1 AND (wins ILIKE $2 OR challenges ILIKE $2 OR lessons ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.reviews = reviewsResult.rows;
    }

    // Search Documents
    if (moduleList.length === 0 || moduleList.includes('documents')) {
      const pageSize = 10;
      const start = documentsOnly ? Number(offset ?? 0) : 0;
      const startYear = documentsOnly && typeof year === 'string' ? `${year}-01-01` : null;
      const endYear = startYear ? `${Number(year) + 1}-01-01` : null;
      const documentsResult = await pool.query(
        `SELECT d.id, d.file_name AS name, d.created_at, 'document' AS type,
                d.document_type, d.folder_id, f.name AS folder_name
         FROM documents d
         LEFT JOIN folders f ON f.id = d.folder_id AND f.user_id = d.user_id
         WHERE d.user_id = $1 AND (d.file_name ILIKE $2 OR d.content ILIKE $2)
           AND ($3::text IS NULL OR d.document_type = $3)
           AND ($4::timestamp IS NULL OR (d.created_at >= $4 AND d.created_at < $5::timestamp))
         ORDER BY ${documentsOnly && sort === 'name' ? 'lower(d.file_name) ASC, d.id ASC' : 'd.created_at DESC, d.id DESC'}
         LIMIT $6 OFFSET $7`,
        [userId, searchTerm, documentsOnly ? documentType ?? null : null, startYear, endYear,
          documentsOnly ? pageSize + 1 : pageSize, start]
      );
      results.documents = documentsResult.rows.slice(0, pageSize);
      if (documentsResult.rows.length > pageSize) documentNextOffset = start + pageSize;
    }

    // Search Projects
    if (moduleList.length === 0 || moduleList.includes('projects')) {
      const projectsResult = await pool.query(
        `SELECT id, name, description, status, created_at, 'project' as type 
         FROM projects 
         WHERE user_id = $1 AND (name ILIKE $2 OR description ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.projects = projectsResult.rows;
    }

    // Search Financial Transactions
    if (moduleList.length === 0 || moduleList.includes('financial')) {
      const financialResult = await pool.query(
        `SELECT id, COALESCE(NULLIF(description, ''), category) AS title, transaction_date as created_at, 'transaction' as type
         FROM transactions 
         WHERE user_id = $1 AND (description ILIKE $2 OR category ILIKE $2)
         ORDER BY transaction_date DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.financial = financialResult.rows;
    }

    // Search Career Goals & Skills
    if (moduleList.length === 0 || moduleList.includes('career')) {
      const careerGoalsResult = await pool.query(
        `SELECT id, title, description, created_at, 'career_goal' as type 
         FROM career_goals 
         WHERE user_id = $1 AND (title ILIKE $2 OR description ILIKE $2)
         ORDER BY created_at DESC LIMIT 5`,
        [userId, searchTerm]
      );
      const careerSkillsResult = await pool.query(
        `SELECT id, name, category, created_at, 'skill' as type 
         FROM skills 
         WHERE user_id = $1 AND (name ILIKE $2 OR category ILIKE $2)
         ORDER BY created_at DESC LIMIT 5`,
        [userId, searchTerm]
      );
      results.career = [...careerGoalsResult.rows, ...careerSkillsResult.rows];
    }

    // Search Technical Growth
    if (moduleList.length === 0 || moduleList.includes('technical')) {
      const technicalResult = await pool.query(
        `SELECT id, topic, notes, session_date as created_at, 'practice' as type 
         FROM practice_sessions 
         WHERE user_id = $1 AND (topic ILIKE $2 OR notes ILIKE $2)
         ORDER BY session_date DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.technical = technicalResult.rows;
    }

    // Search Books
    if (moduleList.length === 0 || moduleList.includes('books')) {
      const booksResult = await pool.query(
        `SELECT id, title, author, created_at, 'book' as type 
         FROM books 
         WHERE user_id = $1 AND (title ILIKE $2 OR author ILIKE $2)
         ORDER BY created_at DESC LIMIT 10`,
        [userId, searchTerm]
      );
      results.books = booksResult.rows;
    }

    // Calculate total results
    const totalResults = Object.values(results).reduce((sum: number, arr: any) => sum + arr.length, 0);

    res.json({
      query: q,
      total_results: totalResults,
      results,
      ...(documentsOnly && { document_next_offset: documentNextOffset }),
    });
  } catch (error: any) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Failed to perform search' });
  }
});

export default router;
