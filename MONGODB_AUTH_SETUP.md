# MongoDB Authentication Migration — Deployment Checklist

This branch replaces Supabase Auth with MongoDB-backed accounts and server-side sessions. Existing LabOS patient/workspace/result documents are not deleted or reset.

## Required Vercel environment variables

- `MONGODB_URI`: existing Atlas connection string; keep private.
- `RESEND_API_KEY`: API key from your Resend account.
- `RESEND_FROM`: sender such as `TALHA LABS <no-reply@YOUR-VERIFIED-DOMAIN>`. Verify the sender domain with Resend before sending patient emails.
- `ADMIN_BOOTSTRAP_TOKEN`: temporary long random secret for first admin account setup. Never put it in source code or send it to patients.

Optional:
- `ADMIN_EMAIL`: defaults to `ahmedcottage@gmail.com`.
- `MONGODB_DB`: defaults to `talha_labs`.

After setting these in Vercel Project → Settings → Environment Variables, redeploy the preview.

## First administrator login

1. Open `/login/` and enter the authorized admin email.
2. Enter a new password of at least 12 characters.
3. Click **First-time admin setup** and enter the temporary `ADMIN_BOOTSTRAP_TOKEN`.
4. Once the admin setup succeeds, remove `ADMIN_BOOTSTRAP_TOKEN` from Vercel and redeploy. The endpoint is one-time and will refuse to run after an admin exists.

## Patient accounts and verification

Patients can register from the login or patient portal page. They must verify their email before linking a laboratory patient record. In LabOS → Settings → Patient Account Verification, the administrator can send a verification link to an unverified account, or a password-reset link to an already verified account. Links are one-use and expire.

Supabase user passwords cannot be migrated into MongoDB because the old provider does not expose password hashes. Existing patients should register with the same email used by the lab, or the admin can send an account link. Their MongoDB patient/result/workspace data remains in place.

## Security checks before production

- Test admin login, patient registration, verification, password reset, patient-record linking, report access, and logout.
- Confirm a patient cannot access `/api/labos-storage` and an unverified account cannot access reports.
- Keep MongoDB backups and test restore.
- Do not delete the old Supabase project until production tests pass and the account migration is complete.
