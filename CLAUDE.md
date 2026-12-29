# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

WikiDuel (https://wikiduel.ch) is a set of mobile-first browser games built on French Wikipedia. The interface, code comments and commit messages are in French. GitHub repository: YORICKK/WikiDuel. Firebase project: `wikiduel`.

## Commands

Always use `firebase.cmd` on Windows: PowerShell blocks the `firebase` script.

```powershell
node dev-server.js                                  # local site on http://localhost:3000 (preview config "wikiduel" in .claude/launch.json)
node tools/smoke-test.js                            # headless test (Chrome/Edge via puppeteer-core); also runs as the hosting predeploy step
firebase.cmd deploy --only hosting --project wikiduel
firebase.cmd deploy --only database --project wikiduel     # rules only (database.rules.json)
firebase.cmd deploy --only functions --project wikiduel    # in bash, set FUNCTIONS_DISCOVERY_TIMEOUT=60 first
```

Notes:
- There is no build step, linter or test framework.
- The smoke test is the only automated check. It fails the deploy if the home page throws, a solo game does not load an article, a friends room cannot be created, the "Mes parties et stats" screen does not open, or the legal pages are not served. Set `SMOKE_ROOT=<dir>` to test another copy.
- `tools/` and `functions/` each have their own `node_modules`. Run `npm install` in each folder.

## Architecture

### Front end: static pages, no framework, no bundler

Hosting serves the repository root as is (`"public": "."`). `firebase.json` excludes `tools/`, `functions/`, `marketing/` and the config files. With `cleanUrls`, `/quiz` serves `quiz.html`.

**The games.** Each game is one self-contained HTML file: inline CSS, the markup of every screen, and one large inline script.
- `index.html`: the Wikipedia race. It covers the friends, solo, ranked and ghost modes, the daily challenge, badges, achievements, the auction market, the ranking, the admin stats screen and WikiDuel+.
  - Screens are `<section class="screen">` elements, switched by `show(id)`.
  - Articles are fetched by each player's browser directly from fr.wikipedia.org.
- `quiz.html`: the photo quiz. It covers solo, friends rooms, the daily quiz and infinite mode.
  - Questions come from `quiz-data/questions.json`. Images come from `quiz-data/img/`.
- `wikiguess.html`: the WikiGuess team game, similar to Time's Up.
  - Personalities are looked up on Wikipedia.
  - The room state lives in `guessRooms/`.

**Shared files.**
- `refonte.css`: the common visual style (the "carnet d'explorateur" design). It is loaded after each page's own CSS and overrides it.
- `modes.js`: the "+" menu of other games in the top bar. To add a game to that menu, add an entry to `GAMES`.
- `reminder.js`: the opt-in for the 18:00 daily push reminder (`WDRemind`).
- `demain.js`: the "come back tomorrow" card on the end screens (`WDDemain`): day streak, next gift, countdown, one main button. Its `GIFTS` are copied by hand from `STREAK_GIFTS` in `functions/index.js`, so keep the two in sync.
- `fx.js`: the animated backgrounds (`WDFx`), shown full screen after a 10/10 in the quiz and used as profile banners. The server grants them (`users/<uid>/fx`), and the player picks one (`users/<uid>/banner`). Borders (`BORDERS`, won in `users/<uid>/bd`, chosen in `users/<uid>/border`) are independent of banners and are won only in the quiz's sudden death: the server draws them, 1 chance in 50 per right answer, or 1 in 40 for a player who already owned all of series 1; keep `BORDERS` and `BD_IDS` in sync, as well as `bdOdds` (quiz.html) with `BD_ODDS` and `BD_ODDS_S1` (functions), and `BONUS_MAX` (quiz.html) with the limit of 50 in `database.rules.json`. The Wikipedia race never gives banners or borders, only badges usable as profile pictures. Its `LIST` ids are copied by hand into `FX_IDS` in `functions/index.js`, so keep the two in sync. The other banner groups are copied the same way: series 2 (`RARE` / `FX_RARE`, open from 1 January 2027, only for a player who already owns all of series 1 in `FX_IDS`), daily quiz (`DAILY` / `FX_DAILY`, only for a 10/10 in the daily quiz, kept secret until won) and events (`EVENT` / `FX_EVENT`, given to anyone who finishes a quiz between two dates, or for a feat: `trounoir` needs 10 right answers in sudden death, `FX_BONUS` on the server). Counter banners (`COUNT` / `FX_COUNT`), shown with the events in the "Spécial" tab, are open to everyone: each banner needs 100 right answers on a theme (50 for `bobine` and `faune`), all quiz modes included (sudden death excluded), counted by `countAnswers` in `users/<uid>/qn`. The page shows only the counter ("12/100") and never says what it counts: keep the theme secret from players. `trounoir` shows the best game out of 20 (10 questions + 10 in sudden death), saved by `saveBest` in `qn/trounoir`. A series holds 12 banners at most: once series 2 has 12, new ones start a series 3, which opens to players who own all of series 2.
- `sw.js`: the service worker. It does no caching, only an offline page and push notifications.
- `firebase-config.js`: the public Firebase config.

**Firebase SDK.** Pages load the compat SDK 10.12.2 from gstatic and use the namespaced API (`firebase.database()`, `db.ref(...)`).
- Sign-in is anonymous by default.
- Google sign-in is needed for ranked games, a persistent profile and WikiDuel+.

**Static pages.** `comment-jouer`, `course-wikipedia`, `quiz-photo`, `plus` (WikiDuel+ benefits; every WikiDuel+ link points to it), `cgv` and `confidentialite` are static content and SEO pages that use `legal.css`.

**Pages served by functions.** `/defi` and `/jour` rewrite to the `sharePage` function. `/defis` rewrites to the `defisPage` function.

### Back end: `functions/index.js` (Cloud Functions v2, region europe-west1, Node 22)

The server owns everything a player must not be able to forge. The rules in `database.rules.json` make these paths read-only for clients: `users/` (Elo, XP, badges, premium), `results/`, `badges/`, `counters/` and `auctions/`. The server writes them in response to client writes or callable functions.

**Database triggers.**
- `rateRound`: verifies each step of a ranked path against Wikipedia and computes Elo.
- `matchmake`: pairs players from `queue/`.
- `verifyDaily` and `dailyGaveUp`: validate daily challenge runs.
- `quizSoloXp` and `quizDailyXp`: award quiz XP.
- `pruneSoloHistory`: trims old solo games from `history/`.
- `logClientError`: records client errors.

**Callable functions.**
- Market: `createAuction`, `bid`, `cancelAuction`.
- Progress: `claimAchievements`.
- Ghost races: `findGhost`, `startGhost`.
- Ranked ghosts (created by players): `rgList`, `rgCreate`, `rgStart`, `rgDelete`.
- Accounts: `setAvatar`, `deleteAccount`.
- Payment: `createCheckout` (Stripe).
- Admin: `adminStats`, `planDailyNow`. Both are restricted to `ADMIN_UIDS` signed in with Google.

**Scheduled work.** There is only one scheduled function, `tick`, which runs every 5 minutes. `dueJobs()` decides which jobs run at each Zurich time:
- auctions: every 5 minutes;
- idle rooms: every 15 minutes;
- badge classification: every hour;
- ghosts: 00:10;
- cleanup: 04:00;
- push reminder: 18:00;
- `planDaily`: 21:00.

To add a job, add it to `JOBS` and `dueJobs`. Do not create a new `onSchedule`: Cloud Scheduler allows only 3 free jobs.

**Daily challenges.** `planDays` and `generateDaily` create them automatically two days ahead in `daily/<YYYY-MM-DD>`. All dates use the Europe/Zurich time zone.

**Achievements.** `functions/achievements.js` defines the achievements and classifies badges through Wikidata. Its `ACH` list is copied by hand into `index.html` for display, so keep the two in sync.

**Secrets.** Secrets are set with `firebase functions:secrets:set` and never appear in the code: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `VAPID_PRIVATE_KEY`. WikiDuel+ is a one-time payment of 2 CHF (`PREMIUM_PRICE`).

### Tools (`tools/`, never deployed)

- **Content generators:**
  - `make-quiz.js` builds the quiz bank from Wikidata and Commons. Image files get neutral hashed names so the file name does not reveal the answer. `quiz-extra.json` lists the hand-picked items (films and the additions to the other themes); `node tools/make-quiz.js extra` adds only the missing ones. Leave out any date for new items: the script then spreads them over the next 4 Mondays (25% each, `from` field, all game modes), so that daily quizzes already played never change. Deploy before the first Monday. New capitals for the flag questions go by hand into `CAPITAL_FROM` in `quiz.html`, on the same 4 Mondays and never before the country's flag. `since` is the older field: it only gates the daily quiz. To retire an item, give it an `until` date in `questions.json` instead of deleting it.
  - `make-themes.js` builds `themes.json`.
  - `make-daily.js` writes daily seeds by hand.
  - `make-og*.js` and `make-favicon.js` generate the preview images and the icons.
- **Video generators** for Instagram and TikTok (1080×1920):
  - `make-video.js` and `make-quiz-video.js` film the live game, which must be running on the dev server.
  - `make-merci-video.js` films `marketing/*.html` frame by frame through a `window.seek(t)` hook.
  - `make-sound.js` synthesises the soundtrack, so no music has copyright issues.
  - All of them need `ffmpeg` on the PATH or a supplied path.
  - Rendered `.mp4` files are gitignored.

## Rules specific to this project

- **Never reveal an upcoming daily challenge** (start and target) anywhere public: videos, posts, commits, share pages. The page `/defis` must only list past days.
- **Never write test data to the production database.** Test in the local preview by intercepting `db.ref` writes or by using an in-memory fake. Errors thrown during a preview test can otherwise end up in the production `errors/`.
- **Never copy player data into the repository.** Any data exported for analysis goes in a temporary folder and is deleted afterwards.
- **Banners and borders are won only in the quiz** (`quiz.html`), never in the Wikipedia race, WikiGuess, the market or WikiDuel+. The race gives only badges usable as profile pictures. Any new challenge that grants one must be a quiz challenge, checked by the server.
- Any change to the permissions of a database path must be made in both `database.rules.json` and the matching server function.
- Commit messages are in French and describe the change from the player's point of view. Look at `git log` for the style.
