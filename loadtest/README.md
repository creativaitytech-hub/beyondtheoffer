# API load tests (Grafana k6)

Runs the real API code on this computer with a throwaway database, sends 10 to 500 virtual users at it and
writes a report. Production is never touched: every script stops unless the server identifies itself as staging.

## Run it from Windows PowerShell

Once:

```powershell
winget install --id GrafanaLabs.k6 -e
cd "P:\Professional\New Folder\BeyondTheOffer\beyondtheofffer"
npm install --prefix backend
npm install --prefix loadtest
```

Close PowerShell and open it again, so it finds `k6`. If `npm` is blocked by "running scripts is disabled",
use `npm.cmd` instead of `npm`.

Then, from the project folder:

```powershell
node loadtest/run.mjs --quick          # checks that everything works, about 5 minutes
node loadtest/run.mjs                  # the full test, about 25 minutes
```

Close heavy programs first and keep the laptop plugged in: the test and the server share its processor.

Open the newest report:

```powershell
Invoke-Item (Get-ChildItem loadtest\results\*\report.html | Sort-Object LastWriteTime | Select-Object -Last 1)
```

Useful options, in any combination:

| Option | What it does |
|---|---|
| `--suites journeys,spike` | Only these: `public-read`, `auth-read`, `write`, `journeys`, `spike`, `soak` |
| `--levels 100,500` | Only these numbers of users |
| `--hold 60` | Seconds at each number of users (20 by default) |
| `--soak-users 200 --soak-minutes 30` | A longer sustained test |
| `--profiles free` | Only with the free-plan limits, or `code` for only the code's speed |
| `--probe-live https://beyondtheoffer.vercel.app` | Also times 5 single page visits, one a second, to measure network distance |

## What's here

| File | Job |
|---|---|
| `discover.mjs` | Reads the routes in `backend/` and `frontend/api/` and writes `endpoints.json`: who may call each one, whether it writes, what it depends on. A new endpoint shows up in the report as not tested until a script uses it |
| `k6/public-read.js` | Public, read-only endpoints |
| `k6/auth-read.js` | Signed-in, read-only endpoints (student and admin) |
| `k6/write.js` | Endpoints that change data, plus log in |
| `k6/journeys.js` | Realistic people: visitors, students logging in, sign-ups, an admin posting a job. Also the sustained test |
| `k6/spike.js` | 10 to 500 people within 5 seconds, then back |
| `staging/server.mjs` | The staging copy and its test database |
| `run.mjs`, `report.mjs` | Runs everything, writes `results/<time>/report.md` and `report.html` |
| `config.json` | Pass marks, platform limits, simulated delays |

## The two profiles

- **code**: no CDN and no quotas. Shows what the code itself can do.
- **free**: adds Vercel's CDN in front, Atlas M0's 100 database operations per second, Google Sheets' 60 reads and
  writes a minute, and one CPU thread for password hashing. Closer to the real site.

Sources for the limits: [Atlas M0](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/),
[Google Sheets](https://developers.google.com/workspace/sheets/api/limits),
[Vercel Hobby](https://vercel.com/docs/plans/hobby).

## Credentials

There are none to set. The staging server invents its accounts, passwords and tokens at every start, keeps them in
`loadtest/.runtime/` (git-ignored, deleted when it stops) and never prints them. They work nowhere else. It never
reads a `.env` file, and calls to any real outside service are refused.

## Testing the live site

Vercel's [fair-use rules](https://vercel.com/docs/limits/fair-use-guidelines) forbid load testing without their
authorization, preview deployments included. Once you have it in writing:

```powershell
node loadtest/run.mjs --live https://beyondtheoffer.vercel.app --vercel-authorized --levels 500
```

That runs only `public-read.js`. Nothing can point the write tests at the live site.

## What a passing report means

It proves the API code holds up in staging, not that the live site handles 500 people: Vercel's scaling, Atlas and
the network aren't part of it. The report says which sizes were demonstrated, and where.
