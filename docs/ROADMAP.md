# Roadmap

Roughly in order. Each module adds capabilities to `packages/core/src/capabilities.ts`,
tables to `tables.ts` (new columns at the end only), and routes guarded the same way.

## Next

1. ~~Bulk import students~~ **Built**: Students → Import (`/students/import`,
   `POST /api/students/import`). CSV file or cells pasted from Google Sheets/Excel, column
   matching, a dry-run check with per-row problems, all-or-nothing save (up to 1,000 rows),
   one audit entry. Not yet: reading a Google Sheet by link, or .xlsx files directly.
2. ~~Fees~~ **Built**: fee heads; charges per class, whole school or one student; collection
   counter with partial payments and printable receipts (`SPS/26-27/00042`, never reused);
   day book by payment mode; overdue list (class teachers see their class); concessions
   and receipt cancellation behind sensitive capabilities. Whole rupees only. Not yet:
   automatic late fees, a waiver request/approval flow, transport routes as their own
   module, online payment, scheduled (automatic) fee reminders.
3. ~~Leave~~ **Built**: staff apply for their own leave and the principal approves it
   (nobody approves their own); class teachers and the office record student leave, approved
   at once when the recorder may approve it. Approved student leave pre-fills "Leave" in an
   unsaved register; waiting requests are flagged; staff attendance shows "On leave". Not
   yet: leave balances per type, half days, a holiday calendar (only Sundays are skipped),
   changing already-saved registers when leave is approved late, and messages about leave
   decisions.
4. ~~Parent logins~~ **Built**: "Give login" on a guardian in the student's profile
   (`parents.manage`, office and principal) creates an invite link, or adds the child to a
   login the email already has (siblings, a teacher who is also a parent). Parents land on
   "My children": today's mark and recent days, the year's attendance, fees due and receipts,
   leave with "Ask for leave" (waits for the class teacher). Removing the last link ends the
   PARENT role at once; a class teacher can't drop a guardian who has a login by editing the
   student. Not yet: sign-in by phone number/OTP,
   online fee payment, a parent changing their own contact details, and hiding one guardian's
   phone number from another (separated parents).
5. ~~Notifications~~ **Built**: an outbox (`messages` table) sent by the API every 30 s with
   retries; SMS (Twilio), WhatsApp (Cloud API templates) and email (SMTP), each off until set
   up. Absence messages after today's register is saved (School settings: on/off, a wait so
   corrections cancel them, SMS or WhatsApp); fee reminders from Overdue fees (`fees.remind`,
   once a week per student); login links sent by email/SMS/WhatsApp for parents and staff;
   a message log with resend/stop (`messages.view`). See `NOTIFICATIONS.md`. Not yet:
   delivery reports, short invite links, other languages or school-edited wording, parents
   choosing their channel or opting out.
6. ~~Password reset~~ **Built**: "Forgot your password?" on the sign-in page sends a one-hour,
   one-time link to the account's own email or phone; the office can send the same link from
   Staff or a student's guardian without ever seeing it. "My account" (click your name) has
   change password (other devices are signed out) and "sign out everywhere". Not yet: an
   admin command on the server for a school with no email or SMS set up, a list of signed-in
   devices, two-step sign-in.

## Then

- ~~Exams and marks, report cards~~ **Built**: exams per set of classes with papers (subject,
  maximum marks, date) per class; one marks sheet per paper per section, entered by that
  subject's teacher or the class teacher (`exams.marks`, subject-level OWN_SECTIONS); grades
  from bands the school edits (CBSE A1–E and 33% by default); section results; a printable
  report card per exam or for the whole year side by side. Publishing (`exams.publish`)
  shows results to parents on "My children" and locks marks; changing them then needs
  `exams.amend` and is recorded with old and new marks. Not yet: weighted final results
  (e.g. UT 10% + HY 30% + Annual 60%), co-scholastic grades and remarks, ranks, a message
  to parents when results are published, publishing one class at a time.
- Timetable; period-wise attendance for subject teachers (`OWN_SECTIONS` mark reach).
- Audit log viewer for the principal.
- Suspicious check-in flags (see GEOFENCED_ATTENDANCE.md).
- Windows app: token in the OS keychain, auto-update, verify WebView2 location prompt.

## Platform

Every school runs its own install in its own place (own server, own spreadsheet or
database). Schools never share a server, and all run the same code and table structure.
That makes these the platform priorities:

- **Schema versions and migrations**: store the schema version in each school's settings
  and ship numbered migrations that each install applies on start-up, so one release
  updates schools that are on different versions safely.
- **Fleet tooling**: a config file per school and a script to deploy and update each install.
- ~~Central overview~~ **Built**: the Control console (`apps/control`) with per-school
  worker-thread reporting. Next for it: alerts by email/WhatsApp when a school goes
  offline, a yearly archive of its `events` tab, and an "open the school's app" support
  login that is time-limited and logged in the school's own audit trail.
- **Server-side admin commands**: reset a principal's password, suspend an account, issue
  an invite, run by whoever has access to that school's server.
- **Backups per school**: scheduled copies of the spreadsheet or database.
- **Custom fields** per school (house, bus route…) instead of per-school schemas.
- Year-end archive of the attendance tab.
- **Database, one per school**: SQLite (a single file next to the API, no database server)
  suits a one-school server; Postgres where a school's server is a managed cloud machine.
  Write the store, copy from Sheets with a script, retire the Sheets quota workarounds.
  Trigger: ~1,500 students or slow pages.
