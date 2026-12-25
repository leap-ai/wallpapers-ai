# Security Policy

## Reporting a vulnerability

Do not open a public GitHub issue for a security vulnerability.

Use GitHub's **Report a vulnerability** button under the **Security** tab of this repository, or email `support@mail.tryleap.ai`.

## Key and spend safety

- `LEAP_API_KEY` stays strictly on the server and is never sent to browsers or prefixed with `NEXT_PUBLIC_`.
- Every paid generation requires a server-signed, single-use, visitor-bound quote token (`POST /api/quote` -> `POST /api/generate`) plus same-origin verification and a strict 8 KB streaming body cap.
- On Vercel serverless deployments, live generation refuses to run unless either Upstash Redis (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) is configured for cross-instance daily caps, or `APP_ACCESS_TOKEN` restricts the app to private use. Half-configured Upstash variables fail closed.
- In-memory spend caps apply only on single-instance local or self-hosted servers.
- Quotas are refunded only for definitively uncharged failures (`create` 4xx rejection or a final `failed`/`canceled` generation status), recorded against the reservation's UTC day. Ambiguous timeouts or polling errors after `create` never refund quota.
- `GET /api/download` serves only curated gallery IDs or server-signed tokens pointing to Leap storage hosts, follows at most one verified HTTPS redirect hop, validates image content type, and enforces a streaming 25 MB size cap.
