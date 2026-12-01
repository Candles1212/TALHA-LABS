# TALHA LABS LabOS — feature-parity implementation

This branch adds a private LabOS workspace using TALHA LABS styling. Its functional scope is based on the publicly documented Easy Pathology Lab / Easy Pathology Lab With Images feature set from Easy One Soft. It is an independent implementation; no proprietary source code, assets, or copied report templates are included.

## Included in this branch
- Private `/labos/` workspace page with TALHA LABS blue/green/teal design.
- Patient registration and searchable patient list.
- Test catalogue with departments, prices, units, reference ranges and fixed comments.
- Test orders with selectable tests, multiple rate lists, additional service charges, discounts and payment amount.
- Result draft entry with flags/comments.
- Report preview and browser print/PDF workflow.
- Invoice view/print, balance display and local JSON backup/restore.
- Report appearance settings: title, accent colour, header/footer text, one/two-column setting and previous-result option.
- Initial Supabase SQL schema with single-admin allow-list and RLS policies.

## Critical activation boundary
The HTML workspace currently runs in **local preview mode** using browser localStorage. Do not enter real patient information or issue clinical reports from it. SMS/email/WhatsApp delivery, signed/verified report publication, barcode generation, uploaded letterhead images, and secure PDF storage need configured backend services and must be implemented and tested before live use.

The connected Supabase project discovered for this workspace is currently **INACTIVE**. No project was restored, no database migration was applied, no real data was changed, and no deployment was made. The SQL migration is a reviewable starting point only.

## Before production
1. Restore or create a dedicated Supabase project with the owner's approval.
2. Configure Supabase Auth and explicitly allow-list the one administrator in `lab_admins`; public registration must remain disabled.
3. Review and apply the migration in development, then test RLS and backup/restore.
4. Replace localStorage operations with authenticated database calls.
5. Add private Storage for report PDFs and signed, short-lived access links.
6. Add provider-backed SMS/email/WhatsApp only after credentials, consent and delivery testing.
7. Implement barcode label output, multi-format invoices, image headers/footers and versioned report templates.
8. Have qualified laboratory personnel validate all reference intervals, report wording, approval steps and operational requirements before any clinical use.

## Local preview
Open `/labos/index.html` through the repository's static preview server. The workspace is not linked from public navigation and has `noindex,nofollow` metadata.
