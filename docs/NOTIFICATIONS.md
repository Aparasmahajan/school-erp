# Messages to parents and staff

The app sends three kinds of message:

| Kind | Goes to | When | By |
|---|---|---|---|
| **Absence** | The student's main contact (else the first guardian with a usable phone number) | Today's register is saved with the student marked Absent, and the school has turned absence messages on. Sent after a wait (School settings, 30 minutes by default) | The school's choice of SMS or WhatsApp |
| **Fee reminder** | The main contact of each overdue student | Someone with "Send fee reminders" presses **Send reminders** on Overdue fees. A student reminded in the last 7 days is skipped | SMS or WhatsApp, as above |
| **Login link** | A parent being given a login, or a new member of staff | The person giving the login picks "Send the link by" | Email, SMS or WhatsApp |

Messages are listed on **Administration → Messages** (`messages.view`: office and principal),
where a failed one can be sent again and a waiting one stopped.

## How sending works

- Every message is a row in the `messages` table (the outbox and its history). The API
  sends due rows every 30 seconds, and straight away after a change that queues one.
- **Checked again just before sending.** An absence message is cancelled if the student is
  no longer marked absent, is on approved leave for the day, the day has passed, or the
  school turned absence messages off. A login link is cancelled if the person has already
  set a password. Correcting a mark within the wait cancels the message.
- **Retries.** A provider that is unreachable or busy (timeouts, HTTP 429/5xx, SMTP 4xx) is
  tried again after 1, 5, 30 and 120 minutes; after the fifth try the message is Failed. A
  refusal that won't change (bad number, unapproved template, wrong key) fails at once.
- **Login links are made when sent**, never stored: the row keeps the person, and a fresh
  7-day link is signed at sending time.
- **Pace on Google Sheets.** Each result is one row update (a Sheets read and write), so on
  Sheets the API sends 10 messages per 30-second pass, about 20 a minute, leaving room in
  the Sheets quota for everyone else. 80 fee reminders take about 4 minutes.
- **Privacy.** Phone numbers, emails and texts stay in the school's own storage. Lists show
  phone numbers masked. The audit trail (and so the Control console) gets only counts, the
  kind and the channel. Provider keys live in `apps/api/.env`, never in the spreadsheet.

## Setting up a provider

Each channel is off until its provider is set in `apps/api/.env`. Restart the API after a
change; its start-up line says which channels are on.

```ini
# SMS through Twilio
SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM=SUNSCH          # DLT-registered sender ID in India, or a Twilio number

# WhatsApp through Meta's WhatsApp Cloud API
WHATSAPP_PROVIDER=meta
WHATSAPP_TOKEN=EAAG...      # a permanent system-user token
WHATSAPP_PHONE_NUMBER_ID=1055...
WHATSAPP_LANGUAGE=en        # the language the templates were approved in

# Email over SMTP (Google Workspace, Zoho, any mail host)
EMAIL_PROVIDER=smtp
SMTP_URL=smtps://office%40school.in:app-password@smtp.gmail.com:465
EMAIL_FROM=Sunrise Public School <office@school.in>

# Added to 10-digit numbers typed without a country code
PHONE_COUNTRY_CODE=91
```

`SMS_PROVIDER=log` (and the same for WhatsApp and email) prints messages in the API's
console instead of sending them. The demo school (`DEMO_SEED=true`) uses it by default; it
is refused in production.

Phone numbers are read as typed on the profile: `98290 41962`, `098290-41962` and
`+91 98290 41962` all work. A number that can't be read is skipped and counted ("no phone
number on file").

## The wording to register

SMS in India must match a template registered on the DLT portal (through the school's
SMS provider), and WhatsApp business messages must use a template Meta has approved.
Register exactly these texts; the variables are filled in order. On DLT each `{{n}}` is a
`{#var#}`.

**Absence**, WhatsApp template name `school_absent` (category Utility)

> Dear {{1}}, {{2}} ({{3}}) is absent from school today, {{4}}. If you did not expect this, please call the school. - {{5}}

1 guardian's name · 2 student's first name · 3 class, e.g. 7-B · 4 date, e.g. 8 Dec 2026 · 5 school name

**Fee reminder**, `school_fees_due` (Utility)

> Dear {{1}}, fees of Rs {{2}} for {{3}} ({{4}}) are overdue since {{5}}. Please pay at the school office. - {{6}}

1 guardian · 2 amount, e.g. 12,500 · 3 student's first name · 4 class · 5 oldest due date · 6 school

**Login link**, `school_invite` (Utility; WhatsApp may ask for Authentication instead)

> Dear {{1}}, {{2}} has made you a login for its school app. Set your password within 7 days: {{3}}

1 the person's name · 2 school · 3 the link (about 250 characters, so this SMS is 3 parts)

**Password reset**, `school_password_reset` (Utility; WhatsApp may ask for Authentication)

> Dear {{1}}, use this link within 1 hour to set a new password for the {{2}} school app: {{3}} If you did not ask for this, ignore this message.

1 the person's name · 2 school · 3 the link

Email uses the same texts, with the subjects "{{2}} is absent today", "Fees overdue for
{{3}}", "Your login for {{2}}" and "Reset your password for {{2}}".

Invite and reset links are made when the message is sent, never stored: the message log
shows "(sign-in link)" in their place. A reset message goes only to the account's own email
or phone as it is at sending time; if either changed since it was asked for, it is cancelled.

## Not built yet

- A short link for invites (fewer SMS parts), and sign-in by one-time code.
- Delivery reports from the provider (sent ≠ delivered).
- Messages in Hindi or other languages; wording the school can edit.
- Parents choosing how they are reached, or opting out.
- Sending from the console when a school goes offline (see ROADMAP, Platform).
