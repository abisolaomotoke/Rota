EXPLAIN ANALYZE
SELECT *
FROM "ActivityEvent"
WHERE "teamId" = (
  SELECT id FROM "Team"
  WHERE name = 'Feed Test Team'
  ORDER BY "createdAt" DESC
  LIMIT 1
)
ORDER BY "createdAt" DESC, id DESC
LIMIT 20;