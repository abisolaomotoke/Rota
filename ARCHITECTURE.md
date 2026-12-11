# Architecture

Rota has 2 separate projects that talk over the internet:
- **rota-mobile:** the phone app (React Native, Expo).
- **Rota (this repo):** the server and database (Node.js, Express, Prisma, PostgreSQL).

The app only shows what the server allows. All checks happen on the server.

```mermaid
flowchart LR
  A[Phone app<br/>Expo Go] -->|HTTP + login token| B[Express server]
  B --> C[Zod checks]
  C --> D[Auth and team role guards]
  D --> E[Routes and services]
  E --> F[(PostgreSQL<br/>in Docker)]
```

## How a request flows
1. The app sends a request with the login token in the Authorization header.
2. `requireAuth` reads the token and finds the user id.
3. `requireTeamRole` looks in the Membership table. Not a member: 404. Wrong role: 403.
4. Zod checks the request body. Bad body: 400.
5. The route runs a Prisma query that always filters by teamId.

## Folders (server)
- `src/routes`: the web addresses (auth, teams, shifts, swaps).
- `src/middleware`: checks that run before a route (login, team role).
- `src/services`: the real work (proration maths, ledger).
- `src/schemas`: Zod rules for requests.
- `src/lib`: shared tools (database connection).
- `src/tests`: saved tests.

## Database tables
User, Team, Membership (the role lives here), Shift, Invite, SwapRequest, LedgerEntry.

## Key decisions
- **Roles are per team.** A person can be Owner in one team and Staff in another, so the role is stored in Membership, not User.
- **Non-members get 404, not 403.** Outsiders cannot learn that a team exists.
- **Money is whole cents.** Decimals are stored imprecisely.
- **The ledger only adds rows.** There is no edit or delete function. A unique idempotencyKey stops the same payment being saved twice.
- **A swap is decided once.** The update says "only if still pending", so two managers cannot both win.
- **Connection pool of 10.** Limits how many database connections the server opens. The number is a starting point and must be load tested.

## Still to build
Redis (rate limits, caching), background jobs (BullMQ), payment provider and webhook,
push notifications, sharding simulation, load tests.

## User settings

The server is the one source of truth for settings. The phone loads them with `GET /settings` and changes them with `PATCH /settings`. The server obeys them, for example the notification job checks quiet hours before it sends.

### Settings stored

- Time zone (an IANA name such as Africa/Lagos)
- Quiet hours (start and end, as "HH:mm")
- Notification types (shift changes, swaps, billing)
- Language
- Theme

### Conflict rule

Each setting group has its own `updatedAt` time. The server sets it, never the phone. When two changes conflict, the most recent server time wins. A PATCH only updates the time of the settings it actually changed.

### Why this rule

- Option A: the phone sends its own time. Rejected, because a phone clock can be wrong or changed by the user.
- Option B: one `updatedAt` for the whole row. Rejected, because changing the theme would make the quiet hours look newer too.
- Option C (chosen): one server-set time per setting group. It is simple and fair for a small settings table.

### Known weakness

If you change a setting on your phone while offline, and then change it on your tablet, the tablet wins. This happens even though the phone change was made later in real life. The server only knows when a change arrived, not when it was made. We accept this because settings change rarely, and the cost is low.