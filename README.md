# Krikbuzz Live · Cinematic edition

Open the **root folder** in VS Code. It contains npm workspaces for the React frontend and Express backend. The server serves both the compiled frontend and API on one port. Run all commands below at the root.

## Option A — run with Docker Compose

1. Copy .env.example to .env (PowerShell: `Copy-Item .env.example .env`).
2. Set POSTGRES_PASSWORD to a unique long alphanumeric value. Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters) before first startup. Set AI_KEY for live model use. Compose supplies the internal DATABASE_URL and REDIS_URL.
3. Run `docker compose up --build`. Visit http://localhost:3000 and optionally http://localhost:3001. Both services share the PostgreSQL volume and Redis. To run tests in a running container use `docker compose exec first npm test`. Stop with `docker compose down`. Keep the volume to retain data.

## Option B — run with Node.js 24 and PostgreSQL

1. Create an empty PostgreSQL database named krikbuzz with a login that owns the database. Copy .env.example to .env and set DATABASE_URL to your actual connection URL. Encode reserved characters in passwords. Leave REDIS_URL blank for one server. POSTGRES_PASSWORD is for Compose only. Configure admin credentials as above.
2. Run `npm ci` then `npm run build`. This type-checks both workspaces and produces frontend/dist and backend/dist. Repeat the build after changes.
3. Optional migration **before starting the server**: stop the old app, back up the SQLite file, and run `node --env-file=.env backend/dist/import-legacy.js "/path/to/match.sqlite"`. This uses the old app's schema and requires an empty target. It copies accounts with their password hashes, balls, picks, chat and summaries. Sessions and push subscriptions are excluded. Log in again and resubscribe. The old ZIP contains no user data, so skip this step for a new install.
4. Run `npm start`. Open http://localhost:3000 or http://localhost:3000/match/demo. The database tables are created at startup. Public signup creates a fan only. Use the same sign-in form for the configured admin. Keep the password in .env private.
5. Run `npm test` with a development database URL. The suite creates a temporary schema, requires CREATE permission on the database and uses port 38187. Use a direct PostgreSQL connection that supports PGOPTIONS, not a transaction pooler.

## Project layout

- frontend/src/App.tsx — React components and role-aware controls
- frontend/src/useMatch.ts — typed match state, REST requests, WebSocket recovery and last-known score
- frontend/src/ground.ts — Three.js stadium and cricket ball
- frontend/public — original styles, artwork, pre-React intro and service worker
- backend/src/server.ts — Express routes, sessions, WebSocket hub and Redis
- backend/src/db.ts — PostgreSQL pool, schema and advisory-locked transactions
- backend/src/game.ts — cricket rules and shared ball/innings types
- backend/src/ai.ts — model adapter and grounded responses
- backend/src/import-legacy.ts — optional one-time migration only
- test.mjs — Node test runner and live API tests

## Email verification modes

- `REQUIRE_EMAIL_VERIFICATION=false` is the default and matches the assignment API contract. Signup and login return a usable Bearer token immediately, and fans can predict, chat, and use Ask AI. Signup works without SMTP. The account's email remains unverified until ownership is proven through an email code.
- `REQUIRE_EMAIL_VERIFICATION=true` adds email ownership verification for production. New fans and existing fans with unverified email addresses get a six-digit code. Their tokens can be used for verification or sign-out. Protected match endpoints apply the current mode on each request, including for existing tokens. The configured admin can still sign in with the provisioned credentials.
- Password recovery always requires SMTP and a valid OTP in either mode. After verifying the reset code, enter the new password twice. Codes expire after 10 minutes, allow five attempts, and can be resent after one minute. A successful reset revokes old sessions. A reset of the admin password survives restarts, and changing `ADMIN_PASSWORD` explicitly sets a new configured password.
- Set the same mode in both instances. For two local Node processes, save `Krikbuzz/.env`, stop both with Ctrl+C, and start both again. Run `npm start` in the first terminal and set `$env:PORT = "3001"` before `npm start` in the second. For Compose, run `docker compose up -d --build --force-recreate first second` to pick up the current files and environment. For a hosted service, update the shared environment variable and redeploy both replicas together. Startup rejects values other than `true` or `false`.

## Integration settings

- For email verification and password reset, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` in .env locally and as server environment variables on deployment. For Gmail, use `smtp.gmail.com`, port `465`, the sender's Gmail address for `SMTP_USER` and `SMTP_FROM`, and a Google app password for `SMTP_PASS`. Google requires 2-Step Verification and may restrict app passwords on some accounts. Other authenticated SMTP providers work with port 465 or STARTTLS on port 587. Check that your host permits outbound connections to your relay's port. Keep the SMTP password private. [Google app passwords](https://support.google.com/mail/answer/185833)
- Set AI_KEY, AI_MODEL and AI_URL for an OpenAI-compatible chat completions endpoint. The default URL and model use OpenAI. Restart after editing .env. At a ball every ~2.4 seconds, expect about 36,000 commentary requests per day plus chat, questions and summaries. Check quota and cost before enabling. Chat text, questions and simulated cricket facts are sent to the configured provider. No key means deterministic local commentary, known question patterns and a basic profanity filter only. This mode does not satisfy a live LLM assessment.
- The ball commits and broadcasts first. A separate model call writes a line using a constrained grammar. Only exact combinations of the supplied batter, bowler and valid result phrases pass validation. Commentary updates use the same seq. Model timeouts retain the initial factual line. Questions map to supported intents, with model classification for paraphrases. The server computes every returned figure from a stored innings snapshot. Unknown intents receive a refusal. A classifier can still misunderstand a paraphrase. Summary selection uses three verified highlight indices. Chat blocks obvious abuse locally and uses the configured model for other messages. An unavailable configured moderator fails closed with 503.
- For Web Push run `npx web-push generate-vapid-keys`. Put the generated values in VAPID_PUBLIC and VAPID_PRIVATE, and set VAPID_CONTACT to mailto:your-address. Sign in and tap the bell on HTTPS or localhost. Toggle off on the same device. Supported subscription hosts are listed in server.mjs. Browser permissions and service support vary. Microphone input uses browser speech recognition where available.
- Open the site online once before checking offline mode. The service worker caches the app shell. The last scorecard is stored locally and updates resume after reconnect. Clear site data when switching to an unrelated database.

## Deploy and scale

Use an always-on Node 24 service with HTTPS, persistent PostgreSQL and WebSocket upgrades at /ws. Build from the repository root with npm ci and npm run build. Start with npm start. Set a shared REDIS_URL for multiple instances and isolate unrelated deployments on separate Redis services. Keep secrets outside Git. The clock and picks share a PostgreSQL transaction-level advisory lock, so concurrent servers cannot advance the same delivery twice. Redis distributes committed events. A peer replaying while a new ball commits performs another ordered read before switching to live delivery.

At 100,000 fans the first areas to measure are serialized payload volume, socket output queues and replay storms. Use compact deltas, bounded buffers, horizontally sharded gateways, a durable event stream, partitioned PostgreSQL storage and a single elected producer. Add edge quotas for signup, login and AI traffic, provider spending limits, log monitoring, backups and an archive policy before public production use. Ball and chat history grow indefinitely. Use recent cursors for replay.

## Contract and walkthrough

- GET /api/health and /api/matches. Only demo exists. POST /api/auth/signup with email, password (8+ characters) and name, or /api/auth/login with email and password. Both return user and token. When verificationRequired is false, the token grants immediate access and lasts seven days. When it is true, the token lasts 30 minutes and allows verification and sign-out. POST /api/auth/verify-email with code and that Bearer token returns the verified session. POST /api/auth/verify-email/resend requests another code. Passwords use salted scrypt. Public signup always grants fan. POST /api/logout revokes the session.
- POST /api/auth/forgot-password with email requests an OTP. POST /api/auth/reset-password/verify with email and code exchanges it for a one-use token. POST /api/auth/reset-password with email, token, password and confirmPassword completes the reset.
- Under /api/matches/demo, GET /balls?since=SEQ returns {balls}. GET /state supplies the recent window, current pick, chat and leaderboard. GET /leaderboard returns {leaderboard}. Open /ws?matchId=demo&since=SEQ on the same host with ws or wss. Keep the last processed ball seq. Replay reads ordered batches of 64 from PostgreSQL. Live deliveries are withheld for that socket until replay catches up. Commentary, board, summary and chat have separate message types. Only ball advances the cursor. The page displays a rolling window of 36 deliveries. Sequence never resets between games.
- POST /predictions with innings, over and bucket (0-5, 6-10, 11+). Use the latest ball's prediction object for the current one-based target. Include its optional round to guard against stale picks. The server checks the next available over and inserts under a unique user/round/innings/over key in one transaction. The first delivery locks an over even if illegal. Adjacent buckets get 3, correct 10, otherwise 0. Final partial overs settle at innings end. Unplayed picks are void. Leaderboard totals accumulate across demo games.
- POST /chat with text (280 characters). Five attempts per rolling ten seconds, 422 for abuse, 429 for excess attempts. POST /ask with question. Try “Who is the top scorer?”, “What is the score?” and “How many wickets?”. POST /simulate with {} is admin-only and adds one delivery.
- Simulated wides and no-balls add one extra, wickets are bowled, and trajectories are illustrative. The interactive ground appears on WebGL devices. The static image remains available when WebGL is unavailable.
- Test deployed latency separately from local results using clocks synchronized with the server. The supplied suite opens 50 local sockets, checks sequence equality against REST and reconnect replay, verifies roles, scoring, duplicate rejection, moderation, rate limits and Q&A. The model response tests use a local stub. Live providers, push delivery and Redis are outside npm test.

## Cinematic edition

Opening the root page plays a short horizontal light sweep that reveals the Krikbuzz Live logo. The intro ends automatically, and Escape or Tab dismisses it immediately. Reduced motion and deep links such as /match/demo bypass the sequence. Match data can load during the intro. The WebGL view initializes separately after the opening. Drag horizontally to orbit the stadium, switch camera views or replay a delivery. The turf, crowd, lights and stands are procedural, and shot directions are illustrative. Without WebGL the app uses the stadium image.
