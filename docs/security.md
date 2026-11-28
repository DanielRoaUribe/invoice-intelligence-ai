# Backend security

## Authentication

`POST /api/auth/login` verifies an email and password and returns a JWT bearer
access token. Login emails are trimmed and lowercased. Passwords are hashed
with Node.js `scrypt` using a random salt; plaintext passwords and password
hashes are never returned by the API. Access tokens use HS256, a fixed issuer
and audience, and a 15-minute expiry.

Set `JWT_SECRET` in the process environment or root `.env`. Use at least 32
random bytes; never commit the secret. Generate one with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Each protected request verifies the token and checks that its user remains
active; current role changes therefore take effect without waiting for token
expiry. Health and login are public. User management, reconciliation, and
discrepancy routes are protected.

## Roles

| Role | Permissions |
| --- | --- |
| `ADMIN` | Manage users; read reconciliations/discrepancies; run reconciliations; record discrepancy decisions. |
| `AP_ANALYST` | Read reconciliation/discrepancy data; run reconciliations; record discrepancy decisions. |
| `VIEWER` | Read reconciliation/discrepancy data only. |

Discrepancy review is available at
`PATCH /api/discrepancies/:id/status` with one of `ACKNOWLEDGED`, `RESOLVED`,
or `FALSE_POSITIVE`. Allowed transitions are `OPEN` to any of those statuses,
and `ACKNOWLEDGED` to either terminal decision. Resolved and false-positive
records cannot be reopened through this API. Every change records the actor
and before/after status in `AuditLog`. This workflow does not approve or pay
invoices.

## Creating the first administrator

Apply database migrations first. The one-time bootstrap command only creates
an administrator if the `User` table is empty. It reads the email and password
from process environment variables, hashes the password, creates an audit
record, and never prints credentials. Example using PowerShell prompts:

```powershell
$env:BOOTSTRAP_ADMIN_EMAIL = Read-Host "Administrator email"
$securePassword = Read-Host "Administrator password (12-128 characters)" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:BOOTSTRAP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  npm run auth:bootstrap-admin --workspace=@invoice-intelligence/api
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  Remove-Item Env:\BOOTSTRAP_ADMIN_EMAIL
  Remove-Item Env:\BOOTSTRAP_ADMIN_PASSWORD
}
```

The bootstrap requires `DATABASE_URL`. Configure `JWT_SECRET` before starting
the API. Use a unique password stored in an approved password manager. The
bootstrap refuses to run after any user exists; subsequent accounts must be
created by an administrator through `POST /api/auth/users`.

## Operational limits

- Access tokens are short-lived but there is no refresh-token or token
  revocation list. Deactivating a user blocks the next authenticated request.
- Login rate limiting and multi-factor authentication are not implemented.
- The initial administrator bootstrap is intended for a trusted operator
  environment and should not be exposed as an HTTP endpoint.
- Errors use a consistent safe response; credentials, tokens, and database
  connection details are not included in API error messages.

Keep local `.env` files out of version control. `.env.example` contains
placeholders only.
