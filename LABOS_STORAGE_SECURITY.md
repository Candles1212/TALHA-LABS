# TALHA LABS LabOS — how patient data is stored and protected

## Where data lives
Patient, order, result and billing data is saved in the TALHA LABS Supabase database (table `labos_workspace`). It is not stored in the browser, and there is no Google Drive or other third-party drive integration in the website code.

## Protection layers
1. **Single approved administrator.** Sign-ups are blocked for every other email (migration `202612010003`). Row-level security allows only the admin account to read or write data. The public (anon) role has no access.
2. **No delete on the live row.** The admin role can read, insert and update the workspace row, but not delete it.
3. **Automatic version history (migration `202612020001`).** The database keeps earlier copies of the workspace (newest 100). A version is saved whenever records are removed, and at most once every 15 minutes otherwise. The admin can restore one from *Settings & Backup > Cloud Version History*. History cannot be edited or deleted from the website.
4. **Encrypted backups only.** *Download Encrypted Backup* locks the whole workspace with a passphrase (AES-256-GCM, PBKDF2 with 310,000 iterations) inside the browser. The passphrase is never stored or sent anywhere. Plain, unencrypted JSON export and import were removed.
5. **Encrypted backup before reset.** *Reset Workspace* first downloads an encrypted backup, then needs the exact confirmation phrase and a second confirmation.
6. **Auto sign-out.** The admin is signed out after 15 minutes of inactivity and the on-screen data is cleared.
7. **Unsaved-change warning.** The browser warns before closing the tab while a save is still running or has failed.
8. **Hardened page headers** (`vercel.json`) for `/labos`: no caching, no search indexing, no framing, strict content-security policy that only allows the app's own scripts and the Supabase project.

## One-time step after merging
Run `supabase/migrations/202612020001_labos_workspace_history.sql` once in the Supabase dashboard (SQL Editor). Until it is run, LabOS keeps working but version history will show an error.

## Keep this safe
- Download an encrypted backup regularly and keep the file in a private place. Keep the passphrase separately; if it is lost the backup cannot be opened.
- Use a strong, unique admin password and keep the admin email account secure.
- Do not paste patient data into chats, emails or public places.
- Qualified laboratory staff must still verify results and reference ranges before any report is released.
