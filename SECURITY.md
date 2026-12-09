# FinRisk AI Security Operations

This document describes repository-level protections and deployment requirements. It is not a security certification.

## Local setup

From `backend`, run:

```powershell
python scripts\setup_local_secrets.py
```

The script generates missing high-entropy `JWT_SECRET_KEY` and AES-256 `DATA_ENCRYPTION_KEY` values, replaces a known retired JWT value, and limits access-token lifetime to 15 minutes. It prints configuration names only, never secret values. Keep `backend\.env` out of source control; the root `.gitignore` excludes environment files and local storage.

## Authentication

- Passwords use bcrypt hashes and are not returned by user APIs.
- Access JWTs use HS256, expire after 15 minutes, and are held in frontend memory rather than `localStorage`.
- A 7-day opaque refresh token is stored as a hash in `auth_sessions`; the browser receives it only in an HttpOnly, SameSite=Strict cookie. Refresh rotates the token, and logout revokes that session.
- Refresh requests validate the browser `Origin`. Configure exact `CORS_ORIGINS` for production.
- Failed sign-ins are rate-limited per normalized account and client address.

Production must set `APP_ENV=production`, `COOKIE_SECURE=true`, HTTPS-only `CORS_ORIGINS`, a strong `JWT_SECRET_KEY`, and a separate `DATA_ENCRYPTION_KEY` through the deployment secret manager. Do not use the local secret setup script in production. Use HTTPS at the public reverse proxy/load balancer and redirect HTTP to HTTPS.

## MongoDB

- Local loopback MongoDB may use plaintext transport only for development.
- Non-local MongoDB connections enable TLS with certificate and hostname validation. Production requires `MONGODB_TLS=true`; private CA bundles may be provided through `MONGODB_TLS_CA_FILE`.
- Do not set `tlsAllowInvalidCertificates`, disable certificate validation, expose the database publicly, or use an administrative database account for the application.
- Configure least-privilege database credentials and verify the provider's network policy, storage encryption, point-in-time recovery, and backup encryption in its control plane. Those cloud settings are not managed by this repository.

## Stored files and encryption scope

AES-256-GCM protects locally persisted PDFs, per-user FAISS indexes and metadata, and the development JSON database. Each encrypted payload is authenticated and bound to its storage purpose. Legacy plaintext local files are read compatibly and encrypted on load/reindex; `python scripts\migrate_local_storage.py` migrates existing local files and verifies vector-store pairs without deleting their contents.

The encryption key is separate from application data and source code, but is currently supplied through the ignored local `.env`. Back it up in a secure secret manager independently of database/file backups. Losing or rotating the key without decrypting and re-encrypting the data will make existing encrypted files unrecoverable. No automatic key-rotation workflow is provided.

MongoDB transaction, user, investigation, audit, and chat-history records are not application-layer encrypted because current queries and aggregations operate on those fields. Require encryption at rest from the MongoDB provider or host and restrict database and backup access. Filesystem ACLs should also restrict access to the backend service account.

## Backup, recovery, and retention

The repository does not configure automated backup schedules, retention periods, or immutable audit storage. For production:

1. Enable encrypted database snapshots and point-in-time recovery with a defined retention schedule.
2. Back up uploaded documents, vector indexes, and the encryption key through separate protected channels.
3. Perform periodic restore tests into an isolated environment, verify user/document counts and retrieval, then securely dispose of the test restore.
4. Define retention and legal-hold policies for transactions, investigations, audit history, chat, reports, and uploaded documents. Deleting a document in the application cannot remove copies retained in backups or snapshots.
5. Forward audit events to access-controlled, append-only storage if tamper resistance is required.

Application exception logs omit exception messages and request bodies, and Uvicorn access-log query strings are redacted. Do not put account identifiers or financial values in URL paths or query parameters. Configure centralized logs with access controls and retention limits.

## Remaining deployment checks

Repository code cannot establish whether the current host enables TLS termination, HSTS, WAF/rate limits, private database networking, managed encryption at rest, immutable logs, or encrypted backups. Verify each with the actual hosting and database providers before production use. The application audit log is not WORM-protected.
