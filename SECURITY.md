# Security

Rule: never trust the app. The server checks who the user is, their team and their role on every request.

## 8 threats and how Rota handles them

| # | Threat | How it is handled | Status |
|---|---|---|---|
| 1 | A Staff user calls "delete shift" directly (for example from Postman) | The route uses requireTeamRole("OWNER", "MANAGER"). Staff get 403 before any code runs. | Done, tested |
| 2 | One team reads another team's data | Every query filters by teamId. A non-member gets 404, so outsiders cannot learn a team exists. | Done, tested |
| 3 | A stolen login token | Access tokens expire after 15 minutes. Refresh tokens are random, stored only as a hash, and rotate on every use. A used refresh token cannot be used again, and reusing one cancels the whole family of tokens for that login. "Log out of all devices" cancels every refresh token of the user. All tested. Weakness: an access token already given out keeps working until its 15 minutes end, even after logout. | Done, tested |
| 4 | Stolen or weak passwords | Passwords are scrambled with bcrypt (cost 12) and never stored or returned in plain text. Minimum 8 characters. Single-use reset tokens are planned. | Partly done |
| 5 | Guessing passwords by trying many times | Redis rate limits: login 5 per minute and sign-up 10 per minute, per IP address. The count lives in Redis, so it survives a server restart. Password reset, invites and payments still need limits. Weakness: if Redis is down, the limiter lets requests through and logs an error. | Partly done |
| 6 | Secrets leaking from the repo or the app | .env is hidden by .gitignore. .env.example lists names only. The app holds only EXPO_PUBLIC_API_URL, which is a server address, not a secret. The login token is kept in expo-secure-store, not AsyncStorage. | Done |
| 7 | Bad or hostile input | Every request body is checked with Zod. Prisma sends safe, parameterised queries. | Done for current routes |
| 8 | A payment recorded twice, or a fake payment | The webhook route checks the verif-hash header (a fixed secret, so it does not cover the body). Each event is saved with a unique key, so repeats are refused. The worker never trusts the webhook body: it asks Flutterwave if the payment is real, and checks status, reference, amount and currency against the PaymentIntent saved earlier. Only the first run turns the payment to PAID, and the ledger row has a unique key. Tested with a real test payment and a repeated webhook: one subscription and one ledger row. Weakness: the header is a fixed secret. Not yet proven: Flutterwave's own webhook reaching a public address. | Done, tested |

## Public app variables
- EXPO_PUBLIC_API_URL: the address of the server. It is safe to expose because it is not a secret.