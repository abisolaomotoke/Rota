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
Sign up and login, teams, role guards, shifts, swap requests, proration maths, ledger. All have tests.
Phone app: login, my teams, team shifts.

## Still to build
Invites, refresh tokens and log out of all devices, password reset, payments with a verified webhook,
push notifications, user settings, cursor pagination for the activity feed, offline shifts,
rate limiting, caching, load tests.