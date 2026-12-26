# AGENTS.md — BeyondTheOffer

Project memory for coding agents. Read this before changing anything.

## What this is

BeyondTheOffer is a free careers site for students/freshers in India: tech jobs,
government job notifications, hackathons/quizzes, and tech news. The site is a
MERN app plus a Google-Sheets → MongoDB → Instagram automation pipeline.

Live site: https://beyondtheoffer.vercel.app
Repo: https://github.com/creativaitytech-hub/beyondtheoffer (branch `main`)
Instagram: https://www.instagram.com/beyond_the.offer

## Layout

```
frontend/     React 18 + Vite SPA (the one Vercel project, root directory `frontend`)
  api/        Vercel functions: index (the whole backend/ API), instagram-webhook, admin-sheet, post-links
  api/_lib/   Shared sheets/instagram/replies code (bundled by Vercel)
  src/        pages, components, hooks, utils, index.css design system
backend/      Express + Mongoose API, served by frontend/api/index.js
  db.js, cache.js  shared connection; CDN cache headers for public answers
  controllers/ auth, feed, job, quiz, news, view
  models/      User, Job, Quiz, News
  routes/      authRoutes etc.  server.js exports the app (no listen on Vercel)
automation/   Node scripts run by GitHub Actions (sync, publish, reels, insights)
  lib/        config, sheets, mongo, instagram, cloudinary, render, mapping, replies
  templates/  reel.html (reels, story videos, carousel slides), brand.json
.github/workflows/  sync.yml (6-hourly), autopost.yml (10:00 + 18:30 IST), publish.yml (admin button only)
docs/         meta-app-review.md (Meta Advanced Access submission notes)
```

## Commands

- Backend dev: `cd backend; npm install; npm run dev` (port 5000, nodemon)
- Backend seed admin: `cd backend; npm run seed` (asks for the email and password; also resets an existing admin's)
- Frontend dev: `cd frontend; npm install; npm run dev` (port 3000, Vite proxies `/api` → :5000)
- Frontend build: `cd frontend; npm run build`
- Automation: `cd automation; npm install; npx playwright install chromium`
  - `npm run sync` / `sync:dry`
  - `npm run publish` / `publish:dry` / `publish:sample`
  - Carousel preview without the sheet: `node publish.js --dry-run --sample --id CQ-SAMPLE-1` → `renders/CQ-SAMPLE-1/`
  - Job reel preview (local only, never posts): `node jobreel.js --sample` or `node jobreel.js --id <CQ-ID>` → `renders/reel-preview/<ID>/reel.mp4`
  - `npm run insights`

- Load test: `node loadtest/run.mjs --quick` (k6 against a local staging copy; loadtest/README.md). Never load test
  the live site: Vercel's fair-use rules forbid it without their written authorization. After adding an endpoint, run
  `node loadtest/discover.mjs` and call it from a script in `loadtest/k6/`

There is no test suite and no lint/typecheck script configured. Verify with
`npm run build` (frontend) and by running the relevant script with `--dry-run`
for automation. Do not invent a test framework.

## Environment (names only — never print values)

- backend/.env: `MONGO_URI`, `JWT_SECRET`, `PORT`
- frontend/.env: `VITE_GOOGLE_CLIENT_ID`
- Vercel env (`node automation/set-vercel-env.cjs` collects them): `MONGO_URI`, `JWT_SECRET`,
  `VITE_GOOGLE_CLIENT_ID`, `SHEET_ID`, `GOOGLE_SA_JSON_B64`, `IG_*`, `WEBSITE_URL`, `GH_DISPATCH_TOKEN`,
  `CRON_SECRET`, `POST_SLOTS_IST`, optional `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `AI_REPLY_MODE`
- automation/.env: see `automation/.env.example` (Mongo, Sheets, IG, Cloudinary, GH token)

`.env`, `automation/secrets/`, `automation/renders/`, `node_modules`, `dist`,
`build`, `.vercel`, `*.local` are gitignored. Never commit or log secrets.
`automation/.env` and `backend/.env` exist locally but must stay ignored.

## Backend API

Base `/api`. Auth via `Authorization: Bearer <jwt>` (`protect` + `adminOnly` live in
`controllers/authController.js`).

- `POST /auth/register`, `POST /auth/login`, `POST /auth/google`
- `GET /auth/me` (auth), `GET /auth/users` (admin)
- `GET /feed` (public, CDN-cached: open jobs, events and the student count, only the fields the site shows)
- `GET/POST /jobs`, `PUT/DELETE /jobs/:id` (admin only; the list includes hidden items)
- `GET/POST /quizzes`, `PUT/DELETE /quizzes/:id` (admin only; the list includes hidden items)
- `GET /news?limit=`, `DELETE /news/:id` (soft-hides, admin-only)
- `GET /views` (total site visits, edge-cached 30 s), `POST /views` (records one visit: every open, refresh and page change, `countView` in `utils/publicApi.js`; returns the new total; public)

Models: `User` (hashes password with bcrypt; JWT 1d or 100y if `rememberMe`),
`Job` (`postedBy` required; `jobKind` tech|govt; optional auto fields `externalId`,
`origin`, `verified`, `isActive`, `adminEdited`, `extra`), `Quiz` (`createdBy`;
event types hackathon|quiz|ctf|contest), `News` (`externalId` unique),
`Stat` (`key` unique, `value`; holds `siteViews`).

## Frontend

`src/App.jsx` owns auth state (localStorage/sessionStorage `user`) and themes.
All calls are same-origin `/api`. In dev Vite proxies to :5000; in production
`frontend/vercel.json` sends the API routes to `frontend/api/index.js`. Public data goes through
`utils/publicApi.js` (no login header, so Vercel's CDN can cache it); signed-in calls use axios.
Pages load in one chunk per area: `pages/student.js`, `pages/admin.js`, `Auth.jsx`, `Legal.jsx`.

Routes: visitor (`/`, `/news`, `/links/:id`, legal) → auth (`/login`, `/register`)
→ student app (`/`, `/news`, `/saved`, `/me`) → admin (`/admin`, `/admin/feed`,
`/admin/jobs`, `/admin/quizzes`). Old `/jobs` and `/quizzes` redirect.

- Jobs + quizzes are merged into one row shape in `hooks/useOpps.js`.
- Saved items are localStorage-only (`bto-saved`), not server-side.
- Dates: `utils/deadline.js`, `utils/sheetDate.js` (free-form sheet dates).
- Styling is one vanilla CSS design system in `src/index.css`; light/dark via
  `data-theme`. No Tailwind/CSS modules. Use CSS variables already defined.
- `@react-oauth/google` for Google login; `react-hot-toast` for notifications;
  `react-icons/hi` for icons; plain axios for HTTP.

## Automation pipeline

1. Claude scheduled task researches and writes rows + drafts to Google Sheet
   "BeyondTheOffer Feed" (tabs: Tech_Jobs, Govt_Jobs, Hackathons_Quizzes,
   Tech_News, Content_Queue, Run_Log, Comments_Log, Insights).
2. `sync.yml` runs `automation/sync.js`: only `Status=Active` and
   `Verified=Official|Multi-source` rows (Single-source only with
   `--include-single`) become Mongo docs, keyed by `externalId`. Never deletes:
   expired rows/deadlines set `isActive=false`. Documents with `adminEdited=true`
   are never overwritten.
3. `publish.yml` runs `automation/publish.js` every 30 min: renders approved
   `Content_Queue` rows as white carousels with real company logos (`lib/post.js` +
   `templates/post.html`, logos from `lib/logos.js`; Playwright HTML → JPEG), uploads to
   Cloudinary and publishes to Instagram. Every format (old Reel/Story drafts too) posts as a
   carousel, except job posts (tech, govt, events) whose `Format` is Reel: the Carousel | Reel
   switch on each post in `/admin/feed` (`set-format` in admin-sheet.js) sets it and rebuilds the
   preview. `preview.js` then renders the "batch line" metro Reel (`lib/metroReel.js` +
   `templates/metro.html`, our own look in the brand colours: the openings are stations on one metro
   line, a train runs stop to stop, a flip-letter departure board counts the stops, a boarding pass
   prints per company (batch, role, gate = city, pay), a platform announcement plugs the site and the
   close asks to tag a friend and comment; no footage, Mixkit music from `lib/music.js` plus a station
   chime; every reel uses it), uploads it as `.../preview/jobreel.mp4`, and publish.js
   posts that exact video (every reel asks to be a trial reel, `REEL_TRIAL` defaults to auto in the workflows, `off` stops it; Instagram refused that
   permission for this app on Nov 19, and a refused trial falls back to a normal reel). News/AI are always carousels. Any other mp4 preview (old voiced reels)
   is skipped until it is regenerated. `reels.js`/`lib/voice.js` remain only for the admin "Publish to YouTube" button on
   older reels (`lib/youtube.js`). `DRY_RUN` repo variable
   defaults to true; manual dispatch uses the checkbox. `--check` is the cheap
   due-check. `--now` ignores slots; `--id` targets one row.
4. `frontend/api/instagram-webhook.js` handles comments/DMs: verifies
   `X-Hub-Signature-256`, replies publicly, DMs links, logs to Comments_Log,
   answers questions with Claude when `ANTHROPIC_API_KEY` is set
   (`AI_REPLY_MODE=draft` logs instead of posting). Reply rules live in
   `frontend/api/_lib/replies.js`; `automation/lib/replies.js` re-exports them so
   both stay in sync. `instagram-replies.yml` runs `automation/comments.js --loop` in GitHub Actions
   (`_lib/commentsync.js`, a pass a minute) to answer whatever the webhook missed; it must not call
   Vercel: polling the function every 30 s used up the Hobby plan and Vercel paused the site on Dec 14.
   Each run queues the next (`gh workflow run`) so there is no gap; the cron is the backup. The
   first DM asks them to follow @beyond_the.offer and tap DONE (`followgate.js`); once they follow,
   one message has an "Open on WhatsApp" button (`Content_Queue.WA_Channel_Link`, which publish.js
   saves after the channel post; the channel itself for older posts) and an "Open on website" button
   (`/links/<ID>`). The WhatsApp post also carries the `/links/<ID>` page.
4b. `autopost.yml` runs `automation/autopost.js --slot carousel` once a day at 19:00 IST (backup
   19:45): one carousel of 7-10 items, the topic turning by IST day through `TOPIC_ROTATION`
   (tech → news → govt); a topic with under 7 free items hands the day to the next one that has 7+,
   then to the first one with 4+. GitHub's cron for it ran 6.5 h late on Dec 22 and not at all on
   Dec 23, so `comments.js --loop` (instagram-replies.yml, running all day) also dispatches it once a
   day between 19:00 and 23:00 IST, with `dry_run` = the `DRY_RUN` variable. No more automatic reels: the owner posts their own clips by hand. Manual
   dispatch takes `topic` and `over_limit`. A `--dry-run` reports the daily limit but still picks and
   renders. Hard rules, also enforced in publish.js for every path: at most `DAILY_POST_LIMIT` (1)
   posts per IST day counting the owner's hand-posted reels (`postsToday()` in `lib/instagram.js`;
   `--over-limit` overrides), and no company posted in the last 14 days goes out again
   (`recentlyPosted`/`repostKey` in `frontend/api/_lib/queue.js`, applied by `planQueue`). Each
   carousel slide gets alt text and the cover is shared to the Story as a 9:16 frame
   (`renderStoryFrame` in `lib/post.js`, "NEW POST" over the cover, no other text): the Graph API
   can't add a link or post sticker to a Story, so the Story tags @beyond_the.offer (a tap opens the
   profile, where the post is first; `STORY_SHARE=off` stops it). For a real post sticker, publish.js
   also WhatsApps the owner the post link with "Add post to your story" (`storyReminder`, to
   `WA_NOTIFY_TO` or the linked number's own chat; `node whatsapp.js --id <CQ-ID> --remind`).
   The daily research task no longer drafts Content_Queue rows (docs/daily-task-prompt.md).
4c. WhatsApp community + channel: after every Instagram post, `publish.js` (`shareOnWhatsApp`) posts
   the post's apply links into the community's announcements group and the WhatsApp channel
   (`postToWhatsApp` in `automation/lib/whatsapp.js`; one failing doesn't stop the other;
   Baileys as a linked device; there is no official API for communities). The session is kept in
   MongoDB (`whatsapp_auth` collection), so GitHub Actions needs only `MONGO_URI`. Link once with
   `node whatsapp.js --login` (or `--pair <phone>`); `--test`, `--groups`, `--id <CQ-ID> [--channel|--community|--remind] [--dry-run]`;
   `whatsapp.yml` does test/repost by hand. A WhatsApp failure never fails the Instagram post (Run_Log
   gets `whatsapp FAILED`). `WHATSAPP=off` stops it, `WHATSAPP_CHANNEL=off` skips the channel,
   `WA_GROUP_JID`/`WA_CHANNEL_JID` override the targets. The links are `COMMUNITY_URL` and
   `CHANNEL_URL` in `frontend/api/_lib/replies.js`; DMs, job captions and the reel's announcement
   point to the community. The linked number must own or admin the channel (`--groups` shows it).
5. `frontend/api/post-links.js` publicly serves the apply links for one post
   (`/links/:id`). `frontend/api/admin-sheet.js` is the admin UI bridge to the
   sheet and the GitHub "Post now" dispatch (requires an admin bearer token).

All shared sheet/IG code lives in `frontend/api/_lib/` because Vercel only
bundles files inside the frontend project. Prefer editing there, not duplicating
in `automation/lib/`.

## Deployment

- Everything on the web → one Vercel project, root directory `frontend/`, region `bom1` (next to Atlas).
  `frontend/vercel.json` also installs `backend/`; only pushes touching either folder start a build.
- Free plan rules: public GETs stay CDN-cacheable (`backend/cache.js`), nothing polls a Vercel function.
- DB → MongoDB Atlas.
- Automation → GitHub Actions using repository secrets/variables.

## Conventions and gotchas

- Keep admin mutations setting `adminEdited: true` so sync won't clobber them.
- Deletions are soft hides (`isActive=false`) for synced content.
- Dates from sheets are end-of-day IST (`18:29:59 UTC`); frontend uses IST-style
  date helpers. Keep timezone handling consistent (`TIMEZONE=Asia/Kolkata`).
- Google Sheet tab/column names are contract with the daily task; don't rename
  without updating `automation/lib/mapping.js`, `frontend/api/_lib/sheets.js`,
  and `admin-sheet.js`.
- `AUTOMATION_USER_EMAIL` (or first admin) is the `postedBy`/`createdBy` owner for
  synced docs; these refs are required.
- API is same-origin by design (some Indian networks fail to reach the backend
  domain); don't reintroduce a direct backend base URL in the frontend.
- Keep comments sparse and in the existing style; the codebase uses plain JS,
  functional React components, and no TypeScript.
- Prefer code over docs when they disagree, and update docs if you change behavior.

## Safe defaults

- Run automation with `--dry-run` first; never publish to Instagram or mutate the
  sheet/Mongo unless explicitly asked.
- Don't commit, push, or create PRs unless asked.
- Don't print env values or sheet contents containing personal data.
