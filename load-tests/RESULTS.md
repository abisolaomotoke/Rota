# Load test results

All runs: 200 virtual users, 10 s ramp up, 30 s hold, 5 s ramp down.
Everything ran on ONE laptop (server, PostgreSQL, Redis and k6), so these numbers describe this laptop only.
Target: p(95) under 500 ms and under 1% failed requests.

## Run 1: activity feed, 10,000 events, index in place, no cache, pool of 10

| Measure | Result |
|---|---|
| Requests | 6627 |
| Failed requests | 0.00% |
| Median | 41.92 ms |
| Average | 154.81 ms |
| p(90) | 409.91 ms |
| p(95) | 592.31 ms (target missed) |
| Slowest | 5.82 s |
| Requests per second | 128.9 |

What I think: most requests are fast, but some wait a long time. My guess is that 200 users share only 10 database connections, so many wait in line. This is a guess until I change the pool size and test again.

## Run 2: same test, pool of 30 (DB_POOL_MAX=30)

| Measure | Result |
|---|---|
| Requests | 6483 |
| Failed requests | 0.00% |
| Median | 43.33 ms |
| Average | 169.89 ms |
| p(90) | 515.91 ms |
| p(95) | 791.24 ms (target missed) |
| Slowest | 2.15 s |
| Requests per second | 138.3 |

Result: my guess from Run 1 was NOT supported. A pool of 30 did not lower p95. The slowest request improved (5.82 s to 2.15 s), but one run each on a laptop that runs everything at once is not enough to call small differences real. The most likely limit is the laptop itself (server, PostgreSQL, Redis, Docker and k6 share one processor). Not proven. The pool setting stays at 10 by default, and DB_POOL_MAX can change it.

## Run 3: shift list, 50 shifts, cache OFF (CACHE_ENABLED=false), pool of 10

| Measure | Result |
|---|---|
| Requests | 7216 |
| Failed requests | 0.00% |
| Median | 18.29 ms |
| Average | 54.71 ms |
| p(90) | 120.64 ms |
| p(95) | 346.57 ms (target met) |
| Slowest | 987.71 ms |
| Requests per second | 144.8 |

## Run 4: same test, cache ON (60 second TTL), pool of 10

| Measure | Result |
|---|---|
| Requests | 7453 |
| Failed requests | 0.00% |
| Median | 13.71 ms |
| Average | 18.40 ms |
| p(90) | 35.48 ms |
| p(95) | 46.19 ms (target met) |
| Slowest | 589.44 ms |
| Requests per second | 159.9 |

Result: with the cache on, p95 fell from 346.57 ms to 46.19 ms (about 7 times lower) and the average from 54.71 ms to 18.40 ms (about 3 times lower). The median moved little, so the cache mostly removed the slow requests.

Limits: one run each, on one laptop that also runs the database, Redis and k6. The list had only 50 shifts. The test lasted about 45 seconds and the cache lasts 60 seconds, so almost every request was a cache hit. The numbers show the direction, not exact values.

## The activity feed (Runs 1 and 2) is not cached
It missed the p(95) target of 500 ms in both runs. The cause is not proven. The feed is the next thing to look at.