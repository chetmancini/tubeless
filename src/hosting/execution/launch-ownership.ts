export const LAUNCH_OWNERSHIP = `WITH launch_ownership AS (
  SELECT launch.*, EXISTS (
    SELECT 1 FROM tubeless_attempts AS attempt WHERE attempt.launch_id = launch.launch_id
  ) AS has_attempt
  FROM tubeless_launches AS launch
)`;

export const TRUSTED_LAUNCHES = `${LAUNCH_OWNERSHIP}, trusted_launches AS (
  SELECT * FROM launch_ownership WHERE has_attempt = 0
)`;
