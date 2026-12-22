import pool from '../config/db';

/**
 * Cleanup job: Delete unverified users older than 5 minutes
 * This runs periodically to clean up users who registered but never verified their email
 */
export const cleanupUnverifiedUsers = async (): Promise<void> => {
  try {
    const result = await pool.query(
      `DELETE FROM users 
       WHERE is_verified = FALSE 
       AND verification_expires_at < NOW()
       RETURNING id`
    );

    if (result.rows.length > 0) {
      console.log(`✓ Cleaned up ${result.rows.length} unverified user(s)`);
      
      // Also delete associated profiles (cascade should handle this, but explicit is better)
      const userIds = result.rows.map((r: any) => r.id);
      await pool.query(
        `DELETE FROM profiles WHERE user_id = ANY($1::uuid[])`,
        [userIds]
      );
    }
  } catch {
    throw new Error('Unverified-user cleanup failed');
  }
};
