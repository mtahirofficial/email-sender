# Outbox

Send email that genuinely arrives from the sender's own Gmail or Outlook
address — not from a server-controlled "From" field. The user connects their
real mailbox with OAuth, and every send goes out through Google's or
Microsoft's own mail infrastructure, so SPF/DKIM/DMARC all pass normally and
nothing looks spoofed.

## How it works

1. A person creates an Outbox account (email + password, via Supabase Auth).
   This only signs them into the app itself.
2. From the dashboard they click **Connect Gmail** or **Connect Outlook**,
   which sends them through that provider's real OAuth consent screen,
   asking only for permission to *send* mail (`gmail.send` /
   `Mail.Send`) — never to read the inbox.
3. The resulting OAuth tokens are encrypted (AES-256-GCM) and stored in a
   Supabase Postgres table, scoped to that user with row-level security.
4. When they compose and send a message, the server looks up a valid
   (refreshing if needed) access token and calls the Gmail API or Microsoft
   Graph API directly. The email is sent by Google/Microsoft themselves, as
   that account — so the recipient's inbox shows the real, connected
   address as the sender.

Free-text "type any From address" was deliberately **not** built — that's
what's technically called email spoofing, and mail providers block or
spam-flag it. Connecting the real account via OAuth is the only way to make
this fully legitimate.

A **Sent** list on the dashboard shows every send attempt (successful and
failed) with recipient, subject and time, using a simple `email_logs` table.

An **HTML Tracking Element Test** module (`/email-test`) lets you send a
diagnostic email containing 14 different trackable HTML resources (img,
CSS background, video poster/source, audio, `<source>`, `<track>`, object,
embed, iframe, script, link, input[type=image], SVG image) plus a `<canvas>`
control that never fires — so you can see exactly which ones your mail
clients actually request. See "HTML Tracking Element Test module" below for
setup and usage.

## Stack

- **Next.js 14** (App Router) + TypeScript + Tailwind CSS
- **Supabase**: Auth (app login) + Postgres (encrypted token storage with RLS)
- **Gmail API** (`gmail.send` scope) and **Microsoft Graph API** (`Mail.Send`
  scope) for the actual sending

---

## 1. Set up Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Go to **SQL Editor → New query**, paste the contents of
   [`supabase/schema.sql`](./supabase/schema.sql), and run it. This creates
   the `connected_accounts` and `email_logs` tables with row-level security
   so a user can only ever read or write their own data.
   - Already ran an older version of `schema.sql` that only had
     `connected_accounts`? Just run
     [`supabase/migrations_add_email_logs.sql`](./supabase/migrations_add_email_logs.sql)
     instead — it only adds the new `email_logs` table.
3. Go to **Project Settings → API** and copy:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (server-only, keep secret)
4. Go to **Authentication → URL Configuration** and set:
   - Site URL: `http://localhost:3000` (or your deployed URL)
   - Redirect URLs: add `http://localhost:3000/auth/callback` (and your
     production equivalent later)
5. (Optional) Under **Authentication → Providers → Email**, you can disable
   "Confirm email" during local testing to skip the confirmation step.
6. Add these server-only environment variables to `.env.local` and your hosting
   environment to send branded signup, welcome, recovery, and password-change emails
   through your SMTP provider: `SMTP_HOST`, `SMTP_PORT` (587, or 465 for implicit TLS),
   `SMTP_USER`, `SMTP_PASS`, and `AUTH_EMAIL_FROM` (for example, `Outbox <hello@yourdomain.com>`).
   App-generated confirmation and recovery links/codes do not use Supabase's email sender.

## 2. Set up Google OAuth (for "Connect Gmail")

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) →
   create/select a project.
2. **APIs & Services → Library** → enable the **Gmail API**.
3. **APIs & Services → OAuth consent screen**:
   - User type: External (or Internal if using Google Workspace)
   - Add the scope `https://www.googleapis.com/auth/gmail.send`
   - While the app is in "Testing" mode, add your own Google account under
     **Test users** so you can connect it
   - (For real public use later, Google requires an app verification review
     for the `gmail.send` scope — expect this before launching to strangers)
4. **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: Web application
   - Authorized redirect URI: `http://localhost:3000/oauth/google/callback`
5. Copy the **Client ID** and **Client secret** into `.env.local`.

## 3. Set up Microsoft OAuth (for "Connect Outlook")

1. Go to the [Azure Portal](https://portal.azure.com/) → **App registrations
   → New registration**.
   - Supported account types: "Accounts in any organizational directory and
     personal Microsoft accounts" (so both work/school and @outlook.com/@hotmail.com work)
   - Redirect URI (Web): `http://localhost:3000/oauth/microsoft/callback`
2. **Certificates & secrets → New client secret** → copy the secret value
   immediately (it's only shown once).
3. **API permissions → Add a permission → Microsoft Graph → Delegated
   permissions** → add `Mail.Send`, `offline_access`, `User.Read`.
4. Copy the **Application (client) ID** and the client secret you created
   into `.env.local`.

## 4. Configure environment variables

```bash
cp .env.local.example .env.local
```

Fill in every value in `.env.local`. Generate the token-encryption key with:

```bash
openssl rand -hex 32
```

## 5. Run it

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), create an account,
connect Gmail and/or Outlook, and send a test email to yourself.

---

## Notes on going to production

- **Deploy** (Hostinger) and update `NEXT_PUBLIC_APP_URL`, the Supabase
  redirect URL, and both OAuth apps' redirect URIs to your real domain.
- **Google verification**: apps requesting `gmail.send` for more than a
  handful of test users need to pass Google's OAuth app verification
  (includes a homepage, privacy policy, and a short review). Budget a few
  days for this before a public launch.
- **Rate limits**: Gmail and Microsoft Graph both cap how many messages an
  account can send per day — fine for a personal tool or small team, but
  worth knowing if usage grows.
- **Token encryption key**: back it up somewhere safe. If it's lost, every
  stored refresh token becomes unreadable and every connected account must
  be reconnected.

## HTML Tracking Element Test module (admin only)

This tool is restricted to the account in `ADMIN_EMAIL`. It is checked on the
server (page and API routes return 404 for everyone else) and is not linked
or described anywhere in the public site.

### Setup
Run [`supabase/migrations_add_email_tracking_test.sql`](./supabase/migrations_add_email_tracking_test.sql)
in the Supabase SQL Editor (already included in `schema.sql` for fresh
installs). It reuses `NEXT_PUBLIC_APP_URL` to build tracking URLs. For local
testing, email clients must be able to reach the tracker from the internet;
`localhost:3000` is not reachable by Gmail's image proxy. Set
`EMAIL_TRACKING_BASE_URL` to a public tunnel URL forwarding to the local app.
In production, leave it unset to use `NEXT_PUBLIC_APP_URL`.

### Using it
1. Go to **Tracking Test** in the nav.
2. Click **New test** (an optional label like "Gmail web attempt" just helps
   you tell tests apart later) — this generates a unique test ID and a
   random, unguessable token per element type.
3. Pick a connected account and a recipient address, then **Send this
   test**. You can send the *same* test multiple times, to different
   addresses or the same address opened in different clients (Gmail web,
   Gmail mobile, Outlook web/desktop, Yahoo Mail, Apple Mail...) — every
   open reports back to the one test ID.
4. Open the email in each client you want to test, then click **Refresh
   results**.
5. Read the results table: **Requests** is a count of resource requests the
   tracking endpoint received for that element — a *signal*, not a
   confirmed human "open" (some providers pre-fetch/proxy images). "First
   Request" vs "Repeat Request" in the raw log distinguishes the first hit
   per element from any subsequent ones (e.g. an image reloaded on scroll).
   **Canvas** should always read 0 — it has no tracking URL and is the
   experiment's control.

### Design notes / deviations from the literal spec
- No JavaScript is used anywhere in the test email or the tracking
  endpoint — every test relies purely on the mail client's own static
  resource loading.
- Recipient/account are **not** fixed on the test itself, since the whole
  point is sending one test ID to several different clients — each send is
  just logged via the existing `email_logs` table instead.
- The tracking URL includes a per-(test, element) random token as a `?t=`
  query parameter (`/email-test/track/{testId}/{elementType}?t={token}`),
  not just the raw element type, so a guessed or copy-pasted URL can't
  pollute another test's results.
- A request with an invalid test ID, element type, or token still gets a
  correctly-typed minimal response (so nothing looks visibly broken) but is
  **not** recorded, to keep results honest.


## SEO, performance and public pages

- **Public landing page.** Signed-out visitors (and search crawlers) get a
  static, fast landing page at `/` (served from `/welcome` via a middleware
  rewrite, so the URL stays `/`). Signed-in users still land on the dashboard.
- **Legal pages.** `/privacy` and `/terms` ship with production-ready
  copy that matches what the app really does. Have a lawyer review them for
  your jurisdiction, and set `NEXT_PUBLIC_CONTACT_EMAIL` so a contact address
  appears. Set `NEXT_PUBLIC_ORGANIZATION_TELEPHONE` only when you have a public
  support phone number to publish. Google's OAuth verification asks for a homepage and privacy policy.
- **Technical SEO.** Per-page title and meta description, Open Graph and
  Twitter cards, canonical URLs, generated social image
  (`/opengraph-image`), `robots.txt`, `sitemap.xml`, web manifest, SVG icon,
  and JSON-LD (WebSite, SoftwareApplication, FAQPage) on the landing page.
  Agent resources include `/llms.txt`, a Markdown homepage alternate, WebMCP
  read-only tools, and an MCP Server Card at `/.well-known/mcp/server-card.json`.
  Signed-in screens are `noindex`.
- **After deploying**, submit `https://YOUR-DOMAIN/sitemap.xml` in Google
  Search Console and run the landing page through PageSpeed Insights.
- **Performance.** Landing, privacy and terms pages are static with no client
  JavaScript, fonts are self-hosted via `next/font` with two serif weights,
  there are no images to download, and the middleware skips the Supabase call
  for signed-out visitors and for tracking-pixel requests.
- **Accessibility.** Skip link, visible focus, 44px tap targets, WCAG AA
  colour contrast, labelled form controls and live regions for form feedback.

## AI drafting ("Generate with AI")

1. Run `supabase/migrations_add_ai_usage.sql` **and** `supabase/migrations_add_user_ai_keys.sql` in the Supabase SQL Editor.
2. Create free keys at [console.groq.com/keys](https://console.groq.com/keys),
   [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and (optional)
   [console.mistral.ai](https://console.mistral.ai) and add `GROQ_API_KEY`, `GEMINI_API_KEY` and/or
   `MISTRAL_API_KEY` in your Hostinger environment variables, then redeploy. Several Groq models are tried one
   after the other (each has its own free quota), then Gemini, then Mistral. A model that is rate limited is
   skipped for a while. Until a key exists the button shows "Coming soon".
3. On Compose, **Generate with AI** opens a dialog. Tick "Write a different
   message for each recipient" to get one editable version per recipient.

Keys stay on the server. Each account may write `AI_DAILY_LIMIT` drafts per day with the shared free AI
(default 40, sized for about 20 users on the free tiers) so one user can't use up the shared quota. A user who
adds their own Groq key under **Settings > AI writing** is written for with that key only and has no Outbox limit. Models
are detected automatically from each provider, because they retire models often;
leave `GROQ_MODEL` and `GEMINI_MODEL` blank unless you want to force one. Free-tier limits and data policies change, so check them.

## Sending log (Automation page)

A live log of today's emails, grouped by the address they are sent from (`components/automation/SendLog.tsx`, data from
`/api/automation/log`). The next email of each sender has a see-through countdown bar, an email being sent pulses, a sent one
says "Sent". It is read from the database, so it survives a refresh. Run `supabase/migrations_add_send_log.sql` once
(adds `outreach_queue.sending_at`); without it everything still works, only the "Sending..." moment is not shown.

## Inbox: replies and follow-ups (/inbox)

Shows your Gmail inbox (tab "Inbox": newest first, with search, including mail that was not sent
with Outbox). It helps you understand a thread and write an answer, and drafts
follow-ups for emails Outbox sent that nobody answered. Nothing is sent without you pressing Send; replies go out inside the same
Gmail conversation.

1. Run `supabase/migrations_add_inbox.sql` in the Supabase SQL Editor (adds `conversations`, `inbox_settings`, `connected_accounts.inbox_enabled`).
2. In Google Cloud > OAuth consent screen > Data access, add the scope `.../auth/gmail.readonly`.
3. Each user turns it on per Gmail account on the Inbox page ("Allow for ..."). Sending still works without it.

Things to know before real users:
- `gmail.readonly` is a **restricted** Google scope. While your app is in Testing (or unverified) you are limited to 100 test users and a warning screen. Going public needs Google's OAuth verification **and an annual third-party security assessment (CASA)**. Plan for it, or keep the Inbox for a small group.
- Google's Limited Use rules apply to Gmail data. Mailbox text is therefore sent **only to Groq** (never Gemini or Mistral, whose free plans may train on data). Check Groq's current terms before launch. Users need `GROQ_API_KEY` on the server or their own Groq key in Settings.
- Inbox lists and message text are read from Gmail when you look at them and are not stored. Stored per person: address, subject, status, a 300-character snippet of the latest reply.
- Each connected Gmail account has its own inbox (mailbox list on the left). To answer a reply you can either press "Understand and draft reply" or open "Write with my prompt", type what you want to say, and the AI writes the message from that.
- Follow-up rules (after N days, at most M) and notes for the AI are in **Settings** (connected accounts, AI key, follow-ups and notes for the AI). Name, photo, password and account deletion are on the **Profile** page. Each AI draft counts as one draft of the daily AI allowance.

## Spreadsheet automation (Google Sheets)

Link a sheet of websites and addresses, set an emails-per-day number, and each
day: **Prepare today's batch** (Outbox reads the sheet, takes the next unsent
addresses, and the AI writes a subject that mentions the website plus a
different message for each address) then review and **Send**. Sent addresses
get a tick (`✓ date`) in the sheet, and the next day starts from the next unsent
address. Rows can be added to the sheet at any time.

**Sheet layout** (columns are configurable, defaults B / C / D): the website
goes on its first row (column B); that website's emails go one per row in
column C, starting on the same row; a row with an empty website belongs to the
website above it. Column D receives the tick. Any non-empty cell in column D
counts as "already handled".

**One-time setup**
1. Run `supabase/migrations_add_automation.sql` in the Supabase SQL Editor. Existing installs must also run `supabase/migrations_add_multiple_automations.sql` after `migrations_add_reconnect_and_drafts.sql` and `migrations_add_scheduled_automation.sql` to link more than one sheet.
2. Google Cloud Console: enable the **Google Sheets API**, and add the scope
   `https://www.googleapis.com/auth/spreadsheets` to the OAuth consent screen.
3. In the app, Automation > **Enable Google Sheets** (one extra Google consent
   for the connected Gmail account), then import the sheet link.
4. Sending uses the connected Gmail account, so keep each day's number inside
   Gmail's limits. `AI_DAILY_LIMIT` (default 40) is the free shared AI allowance; people who need more add their own Groq key in Settings.

Each linked spreadsheet has its own prompt, sender limits, saved review batch,
and daily schedule. Choose a linked sheet at the top of Automation to work on it;
the scheduled runner checks every enabled sheet independently. Existing installs
should run `supabase/migrations_add_multiple_automations.sql` once after the
automation, reconnect-and-drafts, and scheduled-automation migrations.

Notes: the Sheets scope is a sensitive Google scope, so beyond test users it needs
Google's app verification (like `gmail.send`). Every send is recorded in the
database as well as in the sheet, so a failed tick is back-filled instead of
re-sending. The daily count follows the timezone of the browser that imported the sheet.

## Extra sheet columns (optional)

Under "Columns" on the Automation page, **+ Add column** lets you name more columns of your sheet (a letter and a header, up to 8),
for example `F` = "Owner name". Mention the header in your instructions (click the chip under the prompt to insert `{Owner name}`)
and the AI uses that row's value in its message. Empty cells are skipped for that row. The values (like the website) are sent to the
AI provider as data, never as instructions; email addresses are not. Run `supabase/migrations_add_extra_columns.sql` once. Changes
apply after "Save and re-import", for the button batch and for the daily schedule.

## Connection health, reconnecting and saved drafts

- Run `supabase/migrations_add_reconnect_and_drafts.sql` (adds `needs_reconnect` and the saved-batch table).
- "Reconnect" appears on an account only when Google/Microsoft has stopped accepting its saved connection.
  A dead refresh token can never be regenerated by the app (it needs the person to approve access again),
  so the fix for the 7-day expiry is Google Cloud > Google Auth platform > Audience > **Publish app**
  (In production), then reconnect each account once.
- Unsent compose text is kept in the browser, and the automation batch is saved on the server, so a
  reconnect never loses what is already written.

## AI presets

"Write with AI" shows ready-made prompts (guest post inquiry, follow-up, and so on) as buttons; picking one fills
the prompt box so the user can edit it. They work out of the box. To let the admin edit them, run
`supabase/migrations_add_ai_presets.sql`, then open Admin > AI presets and press "Install the built-in presets".

## Scheduled automation (per-account limits, daily schedule)

1. Run `supabase/migrations_add_scheduled_automation.sql` (after the earlier automation migrations), then run `supabase/migrations_add_multiple_automations.sql` to enable multiple independent sheets.
2. Sheet layout: one row per website. Defaults: domain in B, all its emails in E (comma separated), a sent column F that
   receives `✓ address` marks, and only rows where D says `Yes` are used (change or clear this on the Automation page).
3. On the Automation page set **Per day** for every sending account (Gmail and Outlook), then turn on the **Daily schedule**
   and choose the start time and the pause between emails. The AI prompt (with presets) is the one under "Your sheet".
4. How it runs: at the start time the emails for every account are written and queued with spaced send times; every tick sends
   what is due. A tick happens (a) once a minute while the Automation page is open, and (b) whenever
   `GET/POST /api/cron/automation` is called with `Authorization: Bearer $CRON_SECRET`.
5. For runs with your computer off, add a Hostinger cron job (see "Hosting on Hostinger" below).

## Hosting on Hostinger

Needs a Hostinger plan with Node.js apps (Business web hosting, or Cloud). Names in hPanel may differ slightly.

1. hPanel > Websites > Add Website > **Node.js web app**. Upload this zip (or connect a GitHub repository). Next.js is
   detected automatically; choose Node 20 or newer. The build needs memory (2 GB or more is recommended).
2. **Add every environment variable before the first build** (the `NEXT_PUBLIC_*` ones are baked in while building):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL` (your
   real https domain, no trailing slash), `NEXT_PUBLIC_CONTACT_EMAIL`, `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` (optional), `GROQ_API_KEY` and/or
   `GEMINI_API_KEY`, `MISTRAL_API_KEY` (optional), `CRON_SECRET`, and optionally `ADMIN_EMAIL`, `AI_DAILY_LIMIT`.
3. Deploy. Then change every address that pointed at the old site to the new domain: Supabase Authentication > URL
   Configuration (Site URL and `/auth/callback`), the Google OAuth redirect `https://DOMAIN/oauth/google/callback`
   and the Microsoft one `https://DOMAIN/oauth/microsoft/callback`.
4. Keep the same `TOKEN_ENCRYPTION_KEY` you used before, or every connected mailbox must be reconnected.
5. **Background runs:** open Admin > Scheduler in the app. It shows the exact cron command with your domain filled in.
   In hPanel go to Advanced > Cron Jobs, add a job every 5 minutes with that command (the secret must be written into the
   command; cron jobs do not get the app's environment variables). Hostinger Node.js apps run on demand, so these
   calls also keep the app awake.
