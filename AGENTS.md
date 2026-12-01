# Rules for AI agents working on Rota (server)

## Read first
PRODUCT.md, ARCHITECTURE.md, SECURITY.md, TESTING.md (when they exist).

## Stack (do not change without my permission)
Node.js, Express, TypeScript, Prisma 7, PostgreSQL (Docker), Zod.

## Never do
- Never put secrets in code or commit .env. Use .env.example with names only.
- Never rely on the mobile app for permissions. The server enforces them.
- Never store money as decimals. Use whole cents.
- Never edit or delete LedgerEntry rows. Add a new row instead.
- Never skip Zod checks on a request body.
- Never invent features that are not in the requirements.
- Never modify working code unnecessarily.
- Never run prisma migrate reset or delete data without asking me.

## Always do
- Every query that touches team data must filter by teamId.
- Imports of local files end in .js (for example "./lib/db.js").
- Write a test for every permission and money rule.
- Run `npx tsc --noEmit` and the tests before saying a task is done.
- Explain important changes before making them, in very simple English.