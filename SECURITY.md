# EnterpriseX Security Architecture

## Authentication & Session Security
- **Short-lived JWT Access Tokens:** 15-minute expiration, signed with `JWT_ACCESS_SECRET`, verified for issuer (`enterprisex-api`) and audience (`enterprisex-web`).
- **Rotating Refresh Tokens:** Cryptographically random 48-byte tokens stored solely as **SHA-256 hashes** in PostgreSQL (`RefreshToken.tokenHash`).
- **Reuse Detection:** Presenting an already-used or revoked refresh token immediately revokes the entire token `familyId` and the parent `Session`, recording an `AUTH_REFRESH_REUSE_DETECTED` audit event.
- **HttpOnly Cookies & CSRF:** Access/refresh tokens are set as `HttpOnly`, `SameSite=Lax` (`Secure` in HTTPS prod). Double-submit CSRF cookie (`ex_csrf` / `X-CSRF-Token`) protects cookie-authenticated mutations.
- **Password Hashing:** `bcryptjs` with cost factor 10.
- **Rate Limiting:** Dedicated stricter auth limiter + general API limiter.
- **Headers & CORS:** `helmet` enabled, explicit origin allowlist (`CORS_ORIGINS`), correlation ID (`X-Correlation-Id`) on every request/response.

## Authorization & Separation of Duties (SoD)
- **Tenant Isolation:** Every query filters on authenticated `req.auth.organizationId`. Composite foreign keys reinforce tenant boundaries inside PostgreSQL.
- **Self-Approval Forbidden:** Users can never approve their own Purchase Orders, Requisitions, or Adjustments (`ERROR_CODES.SEPARATION_OF_DUTIES`).
- **Admin Bypass Forbidden:** `ERP_ADMIN` intentionally omits `po:approve`, `approval:decide`, `inventory:adjust_approve`, and `payment:record` permissions, AND runtime checks explicitly reject `ERP_ADMIN` approval attempts.
- **Monetary Approval Limits:** Checked against `ApprovalLimit` per `(organizationId, roleCode, entityType)`.
- **Service-to-Service Auth:** Express authenticates to Python services via constant-time compared `X-Service-Token`.
- **Webhook Integrity:** Sandbox webhooks require valid `HMAC-SHA256` signature (`X-EnterpriseX-Signature`) over raw body + duplicate `eventId` protection.
- **CSV Formula Injection Prevention:** Cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'` in both Express and Python exporters.
- **XSS Protection:** AI assistant responses render via pure React `SafeMarkdown` (zero `dangerouslySetInnerHTML`).
