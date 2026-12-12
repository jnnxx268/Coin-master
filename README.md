# CoinMaster

## Reconciled database history

The live Supabase project `Coin-master’s Project` has 18 applied migrations through `20261212005645_portfolio_history_and_background_alerts`. The SQL migration list and live schema were checked after applying the two feature migrations in order. Three local filenames previously used different timestamps from the applied versions; their names now match the project history. The SQL contents were not changed, and these applied migrations must not be replayed.

Read-only schema checks confirmed the current wallet/watchlist constraints and `accounting_requests_operation_check`; the latter still allows only `admin_credit` and `transfer`. The PRY, converter, portfolio, and background-alert tables and RPCs are now present, with RLS enabled on the portfolio and alert tables:

- `supabase/migrations/20261212005505_pry_internal_converter.sql`
- `supabase/migrations/20261212005645_portfolio_history_and_background_alerts.sql`

## Server configuration

The application server uses `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and the server-only `SUPABASE_SERVICE_ROLE_KEY` for authenticated internal conversion and portfolio RPCs. Never expose the service-role key to the browser.

PRY price movement is exposed through `POST /api/pry/engine`, protected by `COINMASTER_PRY_ENGINE_SECRET` in the `x-pry-engine-secret` request header. The `CoinMaster PRY price engine` GitHub Actions workflow is scheduled every five minutes and supports manual dispatch. Scheduled ticks stay gated until the GitHub Actions variable `COINMASTER_PRY_ENGINE_ENABLED` is set to `true`; enable it only after the PRY migration and app deployment are ready. The server-side engine honors the current admin-selected mode, bounds, speed, volatility, and pause setting; the scheduler does not modify PRY configuration.

The application changes and scheduled workflow files are staged locally but have not been pushed or deployed. GitHub denied access to Actions secrets and variables with HTTP 403, so their presence/configuration could not be verified or changed from this session. Complete the app-host and GitHub configuration below, deploy the application, then enable each schedule.

Background push alerts require:

- `NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` (also available to the browser)
- `WEB_PUSH_VAPID_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` (server-only)
- `COINMASTER_ALERT_DISPATCH_SECRET` (server and trusted scheduler only)
- `COINMASTER_ENGINE_URL` and `COINMASTER_ALERT_DISPATCH_SECRET` in GitHub Actions secrets
- The `CoinMaster background price alerts` GitHub Actions workflow, which calls `POST /api/alerts/dispatch` every five minutes with the `x-market-alert-dispatch-secret` header

Generate one VAPID key pair with `npx web-push generate-vapid-keys --json`; set the public key in the app host’s `NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` environment and the private key only in its `WEB_PUSH_VAPID_PRIVATE_KEY` environment. Set `WEB_PUSH_SUBJECT` to a contact URI you control. Do not commit these values. The public key is embedded at build time, so redeploy after setting it.

Add `COINMASTER_ENGINE_URL` (the HTTPS deployment origin without a path), `COINMASTER_ALERT_DISPATCH_SECRET`, and `COINMASTER_PRY_ENGINE_SECRET` as GitHub Actions secrets, and set the matching dispatch/PRY secrets in the app host. After the alert migration and application deployment are ready, set the GitHub Actions variable `COINMASTER_ALERT_DISPATCH_ENABLED` to `true`. Scheduled jobs stay gated until their respective variables are enabled; manual dispatch is available for verification. The workflows take effect only after they are on the repository’s default branch. The push service worker also requires HTTPS or localhost and user permission. Alerts are evaluated only for user-created preferences with push enabled; email delivery is not implemented.

## Portfolio accounting limits

Legacy holdings have no reliable purchase history, so users must enter their current cost basis before P&L can be calculated. Conversion activity updates tracked basis and realized P&L. Other balance changes can make basis incomplete; in that case the app reports P&L as unavailable rather than estimating it. Historical portfolio values begin after the snapshot migration is deployed and are not backfilled.

Market events are derived from notable live market moves, not an official future-events calendar. News items link to their publishers.