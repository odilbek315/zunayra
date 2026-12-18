# @zunayra/mailcow-mock

An in-memory **test double** of a subset of Mailcow's REST API (`/api/v1`).
It is **not a mail server**: it never sends, receives or stores mail, and keeps no passwords.
Used by the backend's tests and local development only.

- `createMockMailcow({ apiKey, readOnlyKey?, allowReset?, seed? })` returns `{ app, state }`.
- `npm run dev -w @zunayra/mailcow-mock` listens on `MOCK_PORT` (default 8899); env: `MOCK_API_KEY`, `MOCK_ALLOW_RESET=1`.
- Shapes follow `docs/research/mailcow-api.md` sections 1-9 (HTTP 200 + `danger`/`error` on failures, MiB in / bytes out, `{}` for empty `all`).
- Test hooks (only with `allowReset`, need the read-write key): `POST /__mock/reset`, `POST /__mock/fail-next` with `{ "mode": "timeout" | "http500" | "danger" }`.
- Unsupported routes return 404. Request bodies are never logged.
