# Sharding

## What is sharded (a simulation)
Only the activity feed table, `ActivityEvent`. It grows fastest, and every row belongs to exactly one team.
Users, teams, memberships and all billing tables stay in the main database. A user can belong to many
teams, so user data does not fit in one shard, and money should live in one place.

There are 2 shards: the databases `rota_shard_a` and `rota_shard_b`. Both run inside the same Docker
PostgreSQL server on one laptop. They are separate databases with separate connections and pools, but
this is a simulation, not real hardware separation.

## The shard key: teamId
`src/lib/shards.ts` hashes the team id (SHA-256) and takes the result modulo 2. The same team id always
gives the same shard. Different teams spread out roughly evenly.

Why teamId:
- Every feed question is "events of one team", so one shard answers it. No cross-shard query.
- It matches how Rota already isolates data: every query filters by team.

## Results (src/scripts/shard-demo.ts)
| Stage | Shard A | Shard B |
|---|---|---|
| 100 normal teams, 100 events each: teams | 51 | 49 |
| 100 normal teams, 100 events each: events | 5100 | 4900 |
| After one viral team adds 5000 events | 5100 | 9900 |

Hashing spreads many small teams almost evenly (51 / 49). One very large team cannot be split by this key.
All 5000 of its events went to shard B, which then held 66% of all events. This is a hot shard.

## When teamId fails
- One team that is much bigger or busier than the rest (a hot shard, shown above).
- A team that grows past what one database server can hold.

## How I would handle a very large team
1. Keep a small lookup table: team id to shard. Move a big team to its own dedicated shard, and look it up
   before hashing. This is the simplest fix.
2. If one team is still too big, shard that team's feed by team id plus month, so its history spreads over
   several shards. The cost: one team's feed may then touch several shards.
3. Use many small "buckets" (for example 1024), assign buckets to shards, and move buckets when needed.

## Which queries became harder
- Anything without a team id must ask every shard and combine the answers (for example, "all events
  of all teams").
- Joins and transactions across shards. A row in one shard cannot be joined with a table in the main
  database in one query.
- Counting or sorting across all teams.
- Changing the number of shards. With hash modulo 2, a third shard would change the answer for most teams,
  so most data would have to move. Buckets or consistent hashing avoid this.
- Schema changes must be applied to every shard.

## What is built and what is not
Built and tested (src/tests/shards.test.ts): the router, even spread, rows landing only in their own shard,
reading the wrong shard finds nothing, and asking both shards when there is no team id.

Not done yet: the real feed route and the seed script still use the main database. The shard router is not
connected to them yet. The 10,000 seeded events live in the main database.

## What changes in production
- Each shard would be a separate database server, possibly with its own replica.
- The shard count and the team-to-shard lookup would be stored and managed, not hard coded.
- Shards would be monitored for size, so a hot shard is noticed early.