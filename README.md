# BeyondTheOffer

Free careers site for students and freshers in India: tech jobs, government notifications, hackathons
and tech news, checked every morning and listed by deadline.

- Site: https://beyondtheoffer.vercel.app
- Instagram: https://www.instagram.com/beyond_the.offer

## What's here

| Folder | What it is | Runs on |
|---|---|---|
| `frontend/` | React + Vite site, plus `api/` (serverless functions) | Vercel, one project |
| `backend/` | Express + Mongoose API, served by `frontend/api/index.js` | The same Vercel project |
| `automation/` | Google Sheet → MongoDB sync, Instagram and WhatsApp posting | GitHub Actions |
| `docs/` | Daily research task, Meta app review, Instagram notes | |

## Run it locally

```bash
cd backend && npm install && npm run dev      # API on :5000
cd frontend && npm install && npm run dev     # site on :3000, /api goes to :5000
```

`backend/.env` needs `MONGO_URI`, `JWT_SECRET` and `PORT=5000`. `frontend/.env` needs `VITE_GOOGLE_CLIENT_ID`.
`npm run seed` in `backend/` creates the admin, or sets a new admin password.

## Deploy

**Vercel**: import this repo, set **Root Directory** to `frontend` and keep "Include files outside the root
directory" on. `node automation/set-vercel-env.cjs` writes every variable to `automation/secrets/vercel.env`;
import that file under Settings → Environment Variables. Everything else is in `frontend/vercel.json`.

**GitHub Actions**: `node automation/set-github-secrets.cjs` copies the secrets (needs `gh auth login`). It
leaves `DRY_RUN=true`, so nothing is posted until you set that variable to `false`. Keep the repo public:
the comment replies run all day, which only fits GitHub's free minutes on a public repo.

### Staying inside Vercel's free plan

- Public data (`/api/feed`, `/api/news`, `/api/views`, `/api/post-links`) is cached on Vercel's CDN and fetched
  without a login header, because the CDN never caches a request that has one.
- One project, one hop: the API is a function next to the site, in Mumbai like the database.
- Never poll a Vercel function on a timer. That is what paused the old project in December 2026.
- Pushes that don't touch `frontend/` or `backend/` don't start a build.

## Load test

`node loadtest/loadtest.mjs http://localhost:4000` sends 50, 100, then 500 visitors at once and prints the response
times and failures. Vercel forbids load testing without its authorization, so the script refuses the live site
unless you add `--authorized`. Add it only once Vercel has agreed in writing.

## Automation

The setup guide (accounts, keys, sheet layout, daily routine) is in [READMEINSTA.md](READMEINSTA.md).

### Try it locally without any keys

```bash
cd backend && npm install            # sync reuses the backend's Mongoose models
cd ../automation && npm install && npx playwright install chromium
npm run publish:sample               # renders fixtures/content-queue.sample.json → automation/renders/
npm run reel:sample                  # needs ffmpeg on PATH (or set FFMPEG_PATH)
```

### Extra settings beyond READMEINSTA.md

| Name | Where | What it does |
|---|---|---|
| `AUTOMATION_USER_EMAIL` | automation `.env`, GitHub secret | Admin account that synced items are attributed to (`postedBy` is required). Defaults to the first admin. |
| `IG_TOKEN_ISSUED_AT` | automation `.env`, GitHub secret | `YYYY-MM-DD` when the long-lived token was made. After 50 days the publisher warns. Run `node lib/instagram.js refresh` locally to get a new token; the new token is never printed in CI logs. |
| `DRY_RUN` | GitHub **variable** (not secret) | Scheduled publish runs stay dry until you set it to `false`. Manual runs use the checkbox instead. |
| `POST_SLOTS_IST`, `WEBSITE_URL` | GitHub variables | Optional overrides. |
| `WEBSITE_URL`, `AI_REPLY_MODE`, `ANTHROPIC_MODEL` | Vercel env | `AI_REPLY_MODE=draft` logs AI answers to `Comments_Log` instead of posting them. |

### Script flags

- `sync.js --dry-run --include-single --verbose`
- `publish.js --dry-run` (render + upload, ignores time slots), `--now` (ignore slots), `--id CQ-12`, `--sample [--format carousel|story|reel]`, `--check`
- `Format` in Content_Queue is `Carousel` (older `Story` and `Reel` rows are posted as carousels too). Slides are `Slide N: field | field` lines; the recap and "Comment JOB" slides are added automatically, and company logos come from `automation/lib/logos.js`. See docs/instagram-growth.md for the drafting brief.
- Item slides turn a field starting with `Apply by`, `Last date` or `Register by` into the deadline stub, and one starting with `Verified` into the green tag.

### How the site treats synced items

- Only `Status=Active` rows with `Verified` set to Official or Multi-source are synced. Rows are never deleted. Expired rows and passed deadlines get `isActive=false`, and the public lists hide them.
- Admin pages list everything, hidden items included. Synced items show an **Auto** tag, and hidden ones a **Hidden** tag.
- Editing an item in the admin panel sets `adminEdited=true`, and the sync never touches it again.

## License

MIT
