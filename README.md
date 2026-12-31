# REPutation training app

Live at https://app.reputationcoaching.co.uk. Plain HTML, CSS and JavaScript on GitHub Pages, with Supabase for logins, data and videos. No build step: edit a file, commit it, and the site updates in a few minutes.

**This repo is public.** Never put these in it: an athlete's name, email or plan, or any key that starts `sb_secret_`.

| File | What it's for |
|---|---|
| `index.html` | The screens |
| `styles.css` | The look. Change the yellow with `--yellow` at the top |
| `app.js` | How the app works. Lift videos are in `VIDS` near the top |
| `coach.js`, `coach.css` | The coach dashboard |
| `coach-plan.js` | Copy for Claude and Import changes, on an athlete's page in the dashboard |
| `rest.js` | The rest timer in strength sessions, and keeping the screen on while it's used |
| `readiness.js` | The Readiness tab and its import, for athletes who are switched on |
| `config.js` > `readinessFeeds` | One athlete's daily readiness files, made by Claude chat. They're public, so only link your own |
| `history.js` | Past lifts and runs in the Progress tab, for the same athletes as Readiness |
| `food.js` | The Food tab, and its switch and panel on the dashboard, for athletes who are switched on |
| `agreement.js` | Coaching agreements: sending them, and agreeing to them |
| `data.js` | Everything that talks to Supabase |
| `config.js` | The Supabase address and publishable key |
| `privacy.html` | Privacy notice |
| `supabase/schema.sql` | Tables and security rules. Run once |
| `supabase/own-workouts.sql` | The table for workouts athletes add themselves. Run once, after `schema.sql` |
| `supabase/remove-videos.sql` | Lets the coach remove watched videos. Run once, after `schema.sql` |
| `supabase/garmin-consent.sql` | Records whether an athlete agrees to their Garmin data being used. Run once, after `schema.sql` |
| `supabase/change-plan.sql` | Lets the coach change a plan from the dashboard, and undo it. Run once, after `schema.sql` |
| `supabase/readiness.sql` | The table for the Readiness numbers, and how to switch an athlete on. Run once, after `garmin-consent.sql` |
| `supabase/history.sql` | The table for past lifts and runs. Run once, after `readiness.sql` |
| `supabase/health-checks.sql` | The table for health checks. Run once, after `schema.sql` |
| `supabase/check-ins.sql` | The table for weekly check-ins, and the on/off switch. Run once, after `schema.sql` |
| `supabase/agreements.sql` | The table for coaching agreements. Run once, after `schema.sql` |
| `supabase/food.sql` | The tables for the Food tab. Run once, after `schema.sql` |
| `supabase/functions/food-read` | Works out the calories and macros in new foods, using Claude |
| `supabase/login-email.html` | Wording of the login code email |
| `tests/security-test.ps1` | Proves athletes can't see each other's data |

## First-time setup

### 1. Supabase project
1. Create a project at supabase.com. Region: **West Europe (London)**. Save the database password in your password manager.
2. **SQL Editor > New query**: paste all of `supabase/schema.sql` and press Run. Then do the same with `supabase/own-workouts.sql`, `supabase/remove-videos.sql`, `supabase/garmin-consent.sql`, `supabase/change-plan.sql`, `supabase/readiness.sql`, `supabase/history.sql`, `supabase/agreements.sql`, `supabase/health-checks.sql`, `supabase/food.sql` and `supabase/check-ins.sql`.
3. **Authentication > Sign In / Providers**: turn **off** "Allow new users to sign up". Under Email, set the code length to **6**.
4. **Settings > API Keys**: copy the project address and the **publishable** key into `config.js`.

### 2. Email
In Private Email, create the mailbox and an app password for it. Then in Supabase, **Authentication > Emails**:

| SMTP setting | Value |
|---|---|
| Sender email | the mailbox, like `jamie@reputationcoaching.co.uk` |
| Sender name | `REPutation Hybrid Coaching` |
| Host | `mail.privateemail.com` |
| Port | `465` |
| Username | the full email address |
| Password | the app password |

In the email templates, open **Magic link or OTP**. Subject: `Your REPutation login code`. Body: paste `supabase/login-email.html`.

### 3. Website
1. Create a public repo and upload everything in this folder.
2. **Settings > Pages**: deploy from the `main` branch, root folder. Custom domain: `app.reputationcoaching.co.uk`.
3. In Namecheap, **Domain List > Manage > Advanced DNS > Add New Record**: type `CNAME Record`, host `app`, value `jamiejones2766.github.io`, TTL Automatic.
4. When GitHub shows the domain as checked, tick **Enforce HTTPS**.

### 4. Security test (before any real data)
1. **Authentication > Users > Add user**: make two test users with passwords, with Auto Confirm User ticked.
2. Give them the names `Test A` and `Test B`, and a plan each.
3. In PowerShell, in this folder: `powershell -ExecutionPolicy Bypass -File tests\security-test.ps1`
4. Every line should say PASS. Run it again whenever the database rules change.

## Adding an athlete
1. **Authentication > Users > Add user**: their email, any long random password (they'll never use it), Auto Confirm User ticked.
2. In the SQL Editor: `select private.add_person('their@email.com', 'Their name');`
3. Add their plan with `private.add_plan`: email, block name, start date (a Monday), settings, plan. Copy the last athlete's private SQL file and change it.
4. Ask them to open the site on their phone, add it to the home screen, then log in from the icon.

A new block is a new `add_plan` with a new start date. The app switches to it on that day, and older blocks stay in a "Training block" menu. Running `add_plan` again with the **same** start date replaces that plan and keeps its logs, so don't reorder exercises in sessions they've already logged.

## Changing a plan
Dashboard > open the athlete > **Copy for Claude**, and paste it into Claude chat. When you've agreed what to change, ask for "the changes to import", then **Import changes** and paste them in. Sessions that are already logged can't change, and changes written for one athlete can't be imported into another. **Import changes** also has an undo.

Once you've changed a plan this way, don't run that athlete's original SQL file again: it would put the old plan back.

## Setting a session time
On an athlete's page, click a session, then **Set time**. It only changes the line under the session's title. Logged sessions can't be changed, and the app doesn't send the athlete a message.

## Coach calendar

**Calendar** on the dashboard shows a month of one Google Calendar. Google keeps the only copy, so a change in either place shows in both (click **Refresh** to see new changes from Google). Entries whose title starts with "PT", "Gym coaching" or "Event:" can be added, changed and deleted here. Everything else is only shown.

Saving a PT also updates the time in that athlete's plan, if the first name matches and the plan has a session with JJ that day. The box says what will change before you save. It never moves a session to another day, and changes made in Google itself don't reach the plan.

The page never talks to Google itself. It asks `supabase/functions/coach-calendar`, which checks the login belongs to the coach first. To set it up:

1. In Google Cloud, make a project, switch on the Google Calendar API, make a service account and download a JSON key for it.
2. In Google Calendar, share the calendar with the service account's email, with "Make changes to events".
3. In Supabase > Edge Functions, make a function called `coach-calendar` and paste in `index.ts`. Add two secrets: `GOOGLE_SERVICE_ACCOUNT` (the whole key file) and `COACH_CALENDAR_ID` (from the calendar's settings). Never put either in this repo.

## Food log

Off for everyone until you switch it on: Dashboard > open the athlete > **Food**. You can set targets for a normal day there, and rest, hard and carb load days are worked out from them. The athlete then sees a Food tab and has to agree before anything is stored. Switching it off hides the tab and keeps what they've logged. If the athlete stops it themselves, everything they've logged is deleted.

Only days they've finished count towards averages. The type of day comes from what they've logged, then their plan: any session with effort 7 or more, or an added workout of 60 minutes or more, makes it a hard day. Until it's logged, words like "threshold" or "intervals" in the plan do the same. They can change it with a tap.

To set it up:

1. Run `supabase/food.sql` in the SQL Editor.
2. In the Claude Console, make an API key just for this, and set a monthly spend limit.
3. In Supabase > Edge Functions, make a function called `food-read` and paste in `index.ts`. Add the secret `ANTHROPIC_API_KEY`. Never put the key in this repo.

Plain food is estimated. If someone names a brand or restaurant that isn't saved, it searches the web first and shows the page the figures came from. Photos can be of a label, a pack or a plate, and plates are always marked as a rough guess.

Web searches cost extra on top of Claude (up to 3 for each lookup), and have to be allowed in the Claude Console. If they aren't, it estimates instead.

Foods they've logged before don't use Claude. Each athlete can look up 80 new foods a day, to stop a fault running up a bill.

## Hiding an athlete
Dashboard > open the athlete > **Hide**. They leave the list, "This week" and "To look at", and their new logs won't show there. It's only remembered on that computer, and nothing changes in their app. **Hidden**, under the list, brings them back.

## Deleting an athlete
Dashboard > open the athlete > **See what they see** > scroll to the bottom > type their name > **Delete everything**. This removes their login, plan, logs and videos for good. Copies you've saved to your computer aren't touched, so delete those yourself, including every backup file with them in. Then download a fresh backup.

## Backups
The free Supabase plan makes no backups. Once a week: Dashboard > **Download a backup**. The file holds everyone's profiles, plans, logs, added workouts and food logs. It holds health information, so keep it somewhere private and never put it in this repo. It doesn't include form videos or login emails.

To restore: the four lists in the file (`profiles`, `plans`, `logs`, `own_workouts`) are the rows of the four tables. Put them back in that order in the SQL Editor. An athlete whose login was deleted needs a new login first, and their old `id` swapped for the new one throughout.

