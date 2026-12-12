# Rota

Rota is a shift scheduling app for small teams such as restaurants, clinics and retail stores.
An owner creates a team, invites staff and publishes shifts. Staff see their shifts and ask to swap them.
Businesses pay a monthly subscription priced per staff member (per seat).

## The problem
Small teams run shifts through chat groups and paper. Shifts get missed, swaps are not approved
properly, and nobody knows who is working.

## Users and roles
- **Owner:** creates the team, manages billing, has full control.
- **Manager:** creates, edits and deletes shifts, approves or rejects swaps.
- **Staff:** views shifts, asks to swap their own shifts, sets their own preferences.

## Business rules
- A user can belong to many teams, with a different role in each.
- One team can never see another team's data.
- Only Owners and Managers can create or delete shifts, and decide swaps.
- Staff can ask to swap only their own shifts. One open request per shift.
- A swap request can be decided only once.
- Money is stored in whole cents. The ledger is never edited or deleted. Mistakes are fixed with a new row.

## Plans (prices in cents per month)
| Plan | Price | Seats included | Extra seat |
|---|---|---|---|
| Starter | 2000 | up to 5 | not available |
| Team | 5000 | up to 15 | 300 |
| Business | 12000 | up to 40 | 200 |

## Proration
- Upgrade: charge now = (new plan cost for the days left) minus (credit for the unused old plan).
- Downgrade or removing seats: nothing is charged now. The change starts at the end of the period.
- Every division rounds down.

## Built so far
Server, all with saved tests:
- Sign up and login, refresh tokens that rotate, log out of all devices
- Teams, roles (Owner, Manager, Staff), team privacy
- Shifts, swap requests, team invites with a seat limit
- Redis rate limits and Redis caching of shift lists
- Activity feed with cursor pagination and a database index
- Money in whole cents, proration, an add-only ledger
- Payments: checkout, signed webhook, background worker, plan changes, renewals
- Grace period, restricted access, and a daily renewal job
- User settings, device tokens, push notifications with quiet hours
- k6 load tests with results in load-tests/RESULTS.md

Phone app: login, my teams, team shifts, the Rota design system.

## Known limits
- Flutterwave's own webhook has not reached the server. It was sent by hand. It needs a deployed server.
- A real push notification has not reached a phone. It needs a development build.
- Cards are not stored, so a renewal needs the owner to pay again.
- Load tests ran once each, on one laptop that also ran the database and Redis.

## Still to build
- Password reset, and Google sign-in or a magic link
- Read and write routing with read-your-own-writes, and a sharding simulation
- Request ids in logs, and Sentry
- App screens: feed, swaps, billing, settings
- TanStack Query, Zustand, optimistic updates, and offline shifts
- Deep links, a development build, and deploying the server
- README, STATE.md, SHARDING.md, an architecture diagram, a demo video