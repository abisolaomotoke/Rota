# Testing

A feature is NOT finished until the checks below pass.
"It works" is not success. Success means the correct record exists in the database and a test proves it.

## Before saying a task is done
1. Check the code for mistakes:
```
npx tsc --noEmit
```
It must print nothing.

2. Run the tests (the server must be running for the first two):
```
npx tsx --test src/tests/permissions.test.ts
npx tsx --test src/tests/swaps.test.ts
npx tsx --test src/tests/proration.test.ts
npx tsx --test src/tests/ledger.test.ts
```
Every test file must show `fail 0`.

## What must have a test
- Every permission rule (who is allowed, who gets 403).
- Team privacy (one team cannot see another team's data, 404).
- Every money rule (proration, ledger, duplicates).
- Every rule that stops a double action (a swap decided twice, a payment saved twice).

## Notes
- Tests create users with emails ending in @test.com. They can be cleaned up later.
- On Windows PowerShell, use `npx.cmd` instead of `npx`.

## Settings tests (`src/tests/settings.test.ts`)

1. A new user gets the default settings.
2. A PATCH changes one setting and leaves the others alone.
3. A PATCH changes only the timestamp of the setting that changed.
4. Bad values (wrong theme, fake time zone, bad time, empty body) get 400.
5. A request with no login gets 401.

Result: 5 pass, 0 fail.