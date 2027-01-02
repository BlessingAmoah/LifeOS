import pool from '../config/db';

/**
 * Generate notifications for:
 * - Upcoming deadlines (immigration, tasks, etc.)
 * - Career tasks (upcoming interviews, deadlines)
 */
export async function generateNotifications() {
  try {
    // Get all active users
    const usersResult = await pool.query('SELECT id FROM users WHERE is_verified = true');
    const users = usersResult.rows;

    for (const user of users) {
      const userId = user.id;

      // 1. Upcoming deadlines (next 7 days). One reminder per deadline and date, even after that date passes,
      // so the hourly run never repeats one; moving the deadline to a new date earns a new reminder.
      await pool.query(
        `INSERT INTO notifications (user_id, type, title, message, related_module, related_id, priority, scheduled_for)
         SELECT d.user_id, 'deadline',
           CASE WHEN d.is_critical THEN '⚠️ Critical: ' ELSE '⏰ Upcoming: ' END || d.title,
           'Deadline: ' || TO_CHAR(d.deadline_date, 'Mon FMDD, YYYY'), 'immigration', d.id,
           CASE WHEN d.is_critical THEN 'urgent' ELSE 'high' END, d.deadline_date
         FROM deadlines_reminders d
         WHERE d.user_id = $1
           AND d.completed = false
           AND d.deadline_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days'
           AND NOT EXISTS (
             SELECT 1 FROM notifications n
             WHERE n.user_id = $1 AND n.type = 'deadline' AND n.related_id = d.id
               AND n.scheduled_for::date = d.deadline_date
           )`,
        [userId]
      );

      // 3. Check for upcoming career tasks/interviews
      const interviewsResult = await pool.query(
        `SELECT id, company, role, interview_date
         FROM interview_prep
         WHERE user_id = $1
           AND outcome = 'pending'
           AND interview_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '3 days'
           AND NOT EXISTS (
             SELECT 1 FROM notifications n
             WHERE n.user_id = $1
               AND n.type = 'career_task'
               AND n.related_module = 'career'
               AND n.related_id = interview_prep.id
           )`,
        [userId]
      );

      for (const interview of interviewsResult.rows) {
        await pool.query(
          `INSERT INTO notifications (
            user_id, type, title, message, related_module, related_id,
            priority, scheduled_for
          ) VALUES ($1, 'career_task', $2, $3, 'career', $4, 'high', $5)
          ON CONFLICT DO NOTHING`,
          [
            userId,
            `🎤 Interview: ${interview.company}`,
            `Interview for ${interview.role} on ${new Date(interview.interview_date).toLocaleDateString()}`,
            interview.id,
            interview.interview_date,
          ]
        );
      }
    }

    console.log('✓ Notifications generated successfully');
  } catch {
    throw new Error('Notification generation failed');
  }
}
