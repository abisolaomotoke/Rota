# Learning log

## Proration

Proration means adjusting payment based on the number of days left in a subscription. It is fair because customers only pay for the time they will use. Credit is the money value of the unused part of the old plan. Cost is the amount charged for the new plan for the days that are left, and the difference between them is what the customer pays.

## Webhooks and idempotency

A webhook is a message Flutterwave sends to our server to tell it what happened to a payment. The server decides if the payment worked because anyone can change the app or send a fake request, so we cannot trust the app to confirm payments. Idempotent means doing the same thing more than once should not create a different result. For example, if a user taps Pay twice, Rota should not charge them twice. We prevent this in three ways: the WebhookEvent table has a unique key that refuses repeated events, the worker checks if the PaymentIntent is already PAID, and the LedgerEntry has a unique key so the same payment can only be recorded once. The worker also asks Flutterwave to confirm the payment because we should not trust a webhook message without checking that the payment is real.

## Feed query plan before the index

10,000 events in one team. PostgreSQL did a Seq Scan on ActivityEvent: it read all 10000 rows, then sorted them to find the newest 20. Execution time: 3.962 ms. This gets slower as the table grows.

## Feed query plan after the index

I added the index on (teamId, createdAt desc, id desc). PostgreSQL now does an Index Scan and reads only 20 rows, with no sort. Execution time: 0.225 ms, down from 3.962 ms.

The id is included because two events can have the same timestamp, so it helps PostgreSQL tell them apart and keep the results in the correct order. The id is also the tie-breaker for the cursor: the cursor asks for events older than this time and id, so events with the same timestamp are never skipped or shown twice.

Cache-aside means the server first checks Redis for the data. If it is not there, it gets the data from the database, saves it in Redis and returns it. When the next request comes in, the server gets the data from Redis instead of querying the database again. Every cached item needs a TTL so old data does not stay there forever, and we clear the cache when a shift changes so users don't keep seeing the old information. The load test showed that caching made the shift list much faster, with p95 dropping from 346.57 ms to 46.19 ms. This means 95 out of every 100 requests were faster than 46.19 ms with caching. The pool-size test showed that increasing database connections from 10 to 30 did not improve p95, so my guess that requests were waiting because of the small pool was not supported. Each test ran only once on one laptop that was also running the server, database, Redis and k6, so the results show the direction of the improvement, not exact performance figures.