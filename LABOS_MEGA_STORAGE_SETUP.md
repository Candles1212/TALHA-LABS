# TALHA LABS LabOS — MEGA storage integration

## Purpose

Use MEGA as a secondary file-storage and backup destination for LabOS exports and generated report files. The live, searchable LabOS workspace remains in its existing authenticated Supabase database until a separately reviewed migration is designed and tested.

MEGA Drive is file storage, not a transactional database. Do not put a live SQLite database or other actively written database file inside a cloud-sync folder.

## Security boundary

- Never place a MEGA password, recovery key, session token, or account secret in HTML, browser JavaScript, GitHub, or Vercel environment variables.
- MEGA account authorization must happen on the user's own Windows PC using MEGA's own client.
- Patient-identifying exports must be encrypted before they are synchronized or uploaded.
- Do not sync the current plain JSON export until a passphrase-based encrypted backup format and verified restore flow are implemented.
- Keep access limited to the authorized laboratory administrator. Do not create public share links for patient records.
- Backups are not a substitute for a tested restore procedure or qualified clinical review.

## Intended Windows setup

1. Install MEGA's official Windows desktop/command-line client from its official download page: https://mega.nz/cmd
2. Sign in locally to the MEGA account in the MEGA client. Do not share the password with the website developer or paste it into chat.
3. Create a dedicated local folder, for example:
   `Documents/TALHA LABS DATA/EncryptedBackups`
4. In the MEGA client, configure that folder to synchronize to a dedicated MEGA cloud folder:
   `/TALHA-LABS/EncryptedBackups`
5. Keep the local folder private to the Windows account used by the lab administrator.
6. Confirm a test file appears in the matching MEGA folder, then delete the test file from both locations.
7. Only after LabOS encrypted backup/restore has been implemented and tested, place encrypted backup files in this sync folder.

## App integration planned

The admin Settings & Backup page should eventually include:

- Storage provider status: MEGA backup folder (PC sync)
- Backup export: encrypted archive with a user-entered passphrase
- Restore: validate/decrypt, show backup timestamp and record counts, then require a second confirmation
- Integrity check and restore test
- Clear warning that this is a backup destination, not the live database
- No public share links and no patient data in application logs

## Current state

This document records the setup plan only. The MEGA account has not been connected, no MEGA credentials were received, no patient data was uploaded, and no production deployment or database migration was performed.

The current LabOS JSON export is not encrypted. Treat it as sensitive and do not synchronize it to a cloud folder until the encrypted backup feature is implemented.
