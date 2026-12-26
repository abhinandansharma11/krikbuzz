import pg from "pg";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { fresh, deliver, points, bucket } from "./backend/dist/game.js";
import { answer } from "./backend/dist/ai.js";
import WebSocket from "ws";
import { SMTPServer } from "smtp-server";
test("extras, over boundary, wicket, chase and reset", () => {
  let s = fresh();
  for (let c of ["Wd", "Nb", "1", "2", "0", "4", "6", "W"])
    s = deliver(s, 1, c).score;
  assert.equal(s.overs, "1.0");
  assert.equal(s.rate, 15);
  assert.equal(s.wickets, 1);
  assert.equal(s.extras, 2);
  s.legal = 119;
  s = deliver(s, 2, "0").score;
  assert.ok(s.done);
  s = deliver(s, 3, "6").score;
  assert.equal(s.innings, 2);
  s = deliver(s, 4, "6").score;
  s = deliver(s, 5, "6").score;
  assert.ok(s.done);
  assert.equal(deliver(s, 6, "1").round, 2);
});
test("buckets", () => {
  assert.deepEqual([5, 6, 10, 11].map(bucket), ["0-5", "6-10", "6-10", "11+"]);
  assert.deepEqual(
    [1, 6, 11].map((n) => points("0-5", bucket(n))),
    [10, 3, 0],
  );
});
test("unsupported questions refused", async () =>
  assert.match(await answer(fresh(), "Who scored 999 yesterday?"), /can’t/));

async function fixture(t) {
  const schema = "test_" + Date.now();
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query("CREATE SCHEMA " + schema);
  await db.query("SET search_path TO " + schema);
  const mailbox = [];
  const smtp = new SMTPServer({
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, session, done) {
      let message = "";
      stream.setEncoding("utf8");
      stream.on("data", (part) => (message += part));
      stream.on("end", () => {
        mailbox.push({ to: session.envelope.rcptTo[0].address, message });
        done();
      });
      stream.on("error", done);
    },
  });
  await once(smtp.listen(0, "127.0.0.1"), "listening");
  async function readCode(to, action) {
    for (let i = 0; i < 100; i++) {
      const index = mailbox.findIndex((mail) => mail.to === to && mail.message.includes(action + " on Krikbuzz Live"));
      if (index !== -1) return mailbox.splice(index, 1)[0].message.match(/Krikbuzz Live:\s*(\d{6})/)?.[1];
      await wait(30);
    }
    assert.fail("No email received for " + action);
  }
  let child;
  const sockets = [];
  const base = "matches/demo/";
  const call = (url, body, token) =>
    fetch("http://127.0.0.1:38187/api/" + url, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "exit");
    child.kill();
    await closed;
  }
  async function start({ mode, smtpEnabled = false, invalid = false, voiceStub = false } = {}) {
    await stop();
    const env = {
      ...process.env,
      PORT: 38187,
      PGOPTIONS: "-c search_path=" + schema,
      ADMIN_EMAIL: "a@test.org",
      ADMIN_PASSWORD: "test-password",
      AI_KEY: voiceStub ? "voice-test-token" : "",
      AI_URL: voiceStub ? "https://api.cloudflare.com/client/v4/accounts/" + "0".repeat(32) + "/ai/v1/chat/completions" : "",
      REDIS_URL: "",
      VAPID_PUBLIC: "",
      SMTP_HOST: smtpEnabled ? "127.0.0.1" : "",
      SMTP_PORT: smtp.server.address().port,
      SMTP_USER: "",
      SMTP_PASS: "",
      SMTP_FROM: smtpEnabled ? "mail@test.org" : "",
    };
    if (mode === undefined) delete env.REQUIRE_EMAIL_VERIFICATION;
    else env.REQUIRE_EMAIL_VERIFICATION = mode;
    const preload = `globalThis.fetch = async (url, request) => {
      if (String(url).endsWith("/run/@cf/openai/whisper-large-v3-turbo")) {
        if (!JSON.parse(request.body).audio) return new Response(null, { status: 400 });
        return Response.json({ success: true, result: { text: "What is the score?" } });
      }
      if (String(url).endsWith("/ai/v1/chat/completions"))
        return Response.json({ choices: [{ message: { content: "0" } }] });
      throw Error("Unexpected outbound test request");
    };`;
    const args = voiceStub ? ["--import", "data:text/javascript," + encodeURIComponent(preload)] : [];
    child = spawn(process.execPath, [...args, "backend/dist/server.js"], {
      env, stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    if (invalid) {
      const [code] = await once(child, "close");
      assert.notEqual(code, 0);
      assert.match(stderr, /REQUIRE_EMAIL_VERIFICATION must be true or false/);
      return;
    }
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) assert.fail(stderr);
      try {
        if ((await call("health")).ok) return;
      } catch {
        // The isolated server is still starting.
      }
      await wait(100);
    }
    assert.fail("The isolated API server did not start.");
  }
  t.after(async () => {
    for (let s of sockets) s.terminate();
    await stop();
    smtp.close();
    await db.query("DROP SCHEMA " + schema + " CASCADE");
    await db.end();
  });
  return { db, start, call, base, sockets, readCode };
}

const originalPassword = "test-password";
const askScore = { question: "What is the score?" };

async function checkPasswordReset({ call, base, readCode }, email, sessions) {
  const password = "new-test-password";
  const known = await call("auth/forgot-password", { email });
  const unknown = await call("auth/forgot-password", { email: "unknown@test.org" });
  assert.equal(known.status, 202);
  assert.equal(unknown.status, 202);
  assert.deepEqual(await known.json(), await unknown.json());
  assert.equal((await call("auth/reset-password", { email, password, confirmPassword: password })).status, 400);
  const code = await readCode(email, "reset your password");
  assert.match(code, /^\d{6}$/);
  const wrongCode = code === "000000" ? "000001" : "000000";
  assert.equal((await call("auth/reset-password/verify", { email, code: wrongCode })).status, 400);
  const verified = await call("auth/reset-password/verify", { email, code });
  assert.equal(verified.status, 200);
  const { token } = await verified.json();
  assert.equal((await call("auth/reset-password/verify", { email, code })).status, 400);
  assert.equal((await call("auth/reset-password", { email, token, password, confirmPassword: "different" })).status, 400);
  const reset = { email, token, password, confirmPassword: password };
  const resets = await Promise.all([call("auth/reset-password", reset), call("auth/reset-password", reset)]);
  assert.deepEqual(resets.map((response) => response.status).sort(), [204, 400]);
  for (const oldToken of sessions)
    assert.equal((await call(base + "ask", askScore, oldToken)).status, 401);
  assert.equal((await call("auth/login", { email, password: originalPassword })).status, 401);
  assert.equal((await call("auth/login", { email, password })).status, 200);
}

test("standard signup, password recovery, and switching email verification on", { timeout: 90000 }, async (t) => {
  const setup = await fixture(t);
  const { db, start, call, base, readCode } = setup;
  await start();
  const email = "standard@test.org";
  const credentials = { email, password: originalPassword };
  const signup = await call("auth/signup", { ...credentials, name: "Standard Fan", role: "admin" });
  assert.equal(signup.status, 200);
  const fan = await signup.json();
  assert.match(fan.token, /^[a-f0-9]{64}$/);
  assert.equal(fan.user.email, email);
  assert.equal(fan.user.role, "fan");
  assert.equal(fan.user.email_verified, false);
  assert.equal(fan.verificationRequired, false);
  const login = await call("auth/login", credentials);
  assert.equal(login.status, 200);
  const session = await login.json();
  assert.match(session.token, /^[a-f0-9]{64}$/);
  assert.deepEqual(session.user, fan.user);
  assert.equal(session.verificationRequired, false);
  assert.equal((await call(base + "ask", askScore, fan.token)).status, 200);
  assert.equal((await call(base + "chat", { text: "Great match" }, fan.token)).status, 201);
  const { prediction } = (await (await call("matches")).json())[0];
  assert.equal((await call(base + "predictions", { ...prediction, bucket: "6-10" }, fan.token)).status, 201);
  assert.equal((await call(base + "simulate", {}, fan.token)).status, 403);
  const admin = await (await call("auth/login", { email: "a@test.org", password: originalPassword })).json();
  assert.equal(admin.user.role, "admin");
  assert.equal((await call(base + "simulate", {}, admin.token)).status, 200);
  assert.equal((await call("auth/forgot-password", { email })).status, 503);
  assert.equal((await db.query("SELECT email_verified FROM users WHERE email=$1", [email])).rows[0].email_verified, false);

  await start({ mode: "invalid", invalid: true });
  await start({ mode: "false", smtpEnabled: true, voiceStub: true });
  const voice = await fetch("http://127.0.0.1:38187/api/" + base + "ask/voice", {
    method: "POST",
    headers: { Authorization: "Bearer " + fan.token, "Content-Type": "audio/wav" },
    body: Buffer.from("test audio"),
  });
  assert.equal(voice.status, 200);
  assert.deepEqual(await voice.json(), { transcript: askScore.question });
  const recoveryEmail = "recovery@test.org";
  const recoveryCredentials = { email: recoveryEmail, password: originalPassword };
  const recoveryFan = await (await call("auth/signup", { ...recoveryCredentials, name: "Recovery Fan" })).json();
  assert.equal(recoveryFan.verificationRequired, false);
  const recoveryLogin = await (await call("auth/login", recoveryCredentials)).json();
  await checkPasswordReset(setup, recoveryEmail, [recoveryFan.token, recoveryLogin.token]);

  await start({ mode: "true", smtpEnabled: true });
  for (const token of [fan.token, session.token]) {
    assert.equal((await call(base + "ask", askScore, token)).status, 403);
    assert.equal((await call(base + "chat", { text: "Hello" }, token)).status, 403);
    assert.equal((await call(base + "predictions", { ...prediction, bucket: "0-5" }, token)).status, 403);
    assert.equal((await (await call(base + "state", undefined, token)).json()).user, undefined);
  }
  assert.equal((await call(base + "simulate", {}, admin.token)).status, 200);
  const pending = await (await call("auth/login", credentials)).json();
  assert.equal(pending.verificationRequired, true);
  assert.equal(pending.user.email_verified, false);
  let code = await readCode(email, "verify your email");
  assert.match(code, /^\d{6}$/);
  assert.equal((await call("auth/verify-email/resend", {}, pending.token)).status, 429);
  await db.query("UPDATE email_codes SET expires=0,sent_at=0 WHERE uid=$1 AND purpose='verify'", [fan.user.id]);
  assert.equal((await call("auth/verify-email", { code }, pending.token)).status, 400);
  assert.equal((await call("auth/verify-email/resend", {}, pending.token)).status, 204);
  code = await readCode(email, "verify your email");
  const wrong = code === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < 5; attempt++)
    assert.equal((await call("auth/verify-email", { code: wrong }, pending.token)).status, 400);
  assert.equal((await call("auth/verify-email", { code }, pending.token)).status, 400);
  await db.query("UPDATE email_codes SET sent_at=0 WHERE uid=$1 AND purpose='verify'", [fan.user.id]);
  assert.equal((await call("auth/verify-email/resend", {}, pending.token)).status, 204);
  code = await readCode(email, "verify your email");
  const verified = await (await call("auth/verify-email", { code }, pending.token)).json();
  assert.equal(verified.verificationRequired, false);
  assert.equal(verified.user.email_verified, true);
  assert.equal((await call(base + "ask", askScore, verified.token)).status, 200);
  assert.equal((await call(base + "ask", askScore, fan.token)).status, 401);
});

test("API and 50 simultaneous sockets with email verification enabled", { timeout: 60000 }, async (t) => {
  const setup = await fixture(t);
  const { start, call, base, sockets, readCode } = setup;
  await start({ mode: "true", smtpEnabled: true });
  assert.deepEqual(await (await call("health")).json(), { status: "ok" });
  let fan = await (
    await call("auth/signup", {
      email: "b@test.org",
      name: "Fan",
      password: "test-password",
      role: "admin",
    })
  ).json();
  assert.equal(fan.user.role, "fan");
  assert.equal(fan.verificationRequired, true);
  assert.equal((await call(base + "chat", { text: "Hello" }, fan.token)).status, 403);
  const verificationCode = await readCode("b@test.org", "verify your email");
  assert.match(verificationCode, /^\d{6}$/);
  const pending = fan.token;
  assert.equal((await call("auth/verify-email", { code: verificationCode === "000000" ? "000001" : "000000" }, pending)).status, 400);
  fan = await (await call("auth/verify-email", { code: verificationCode }, pending)).json();
  assert.equal(fan.verificationRequired, false);
  assert.equal((await call("auth/verify-email", { code: verificationCode }, pending)).status, 401);
  let admin = await (
    await call("auth/login", { email: "a@test.org", password: "test-password" })
  ).json();
  assert.equal((await call(base + "simulate", {}, fan.token)).status, 403);
  assert.equal((await call(base + "simulate", {})).status, 401);
  let b = (await (await call("matches")).json())[0];
  let pick = { ...b.prediction, bucket: "6-10" };
  let results = await Promise.all(
    [1, 2].map(() => call(base + "predictions", pick, fan.token)),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  function socket(n) {
    let s = new WebSocket("ws://127.0.0.1:38187/ws?matchId=demo&since=" + n);
    sockets.push(s);
    s.balls = [];
    s.on("message", (raw) => {
      let d = JSON.parse(raw);
      if (d.type === "ball") s.balls.push([d.seq, Date.now() - d.at]);
    });
    return s;
  }
  await Promise.all(
    Array.from({ length: 50 }, () => once(socket(b.seq), "open")),
  );
  let tick = async () =>
    (await call(base + "simulate", {}, admin.token)).json();
  await wait(2600);
  assert.ok(sockets.every((s) => s.balls.length));
  let last;
  do {
    last = await tick();
  } while (last.over < 2);
  assert.equal((await call(base + "predictions", pick, fan.token)).status, 409);
  do {
    last = await tick();
  } while (!last.complete);
  let expected = (
    await (await call(base + "balls?since=" + b.seq)).json()
  ).balls.filter((x) => x.seq <= last.seq).map((x) => x.seq);
  async function waitForReplay(peers) {
    for (let i = 0; i < 40 && peers.some((s) => s.balls.length < expected.length); i++)
      await wait(50);
    for (let s of peers)
      assert.deepEqual(
        s.balls.slice(0, expected.length).map((a) => a[0]),
        expected,
      );
  }
  await waitForReplay(sockets);
  let max = Math.max(...sockets.flatMap((s) => s.balls.map((a) => a[1])));
  console.log("Max local latency (ms)", max, "deliveries", expected.length);
  assert.ok(max < 1000);
  let replay = socket(b.seq);
  await once(replay, "open");
  await waitForReplay([replay]);
  assert.equal(
    (await (await call(base + "leaderboard")).json()).leaderboard[0].points,
    points(pick.bucket, bucket(last.overRuns)),
  );
  for (let i = 0; i < 6; i++)
    assert.equal(
      (await call(base + "chat", { text: i ? "Hello" : "idiot" }, fan.token))
        .status,
      [422, 201, 201, 201, 201, 429][i],
    );
  assert.match(
    (
      await (
        await call(
          base + "ask",
          { question: "Who is the top scorer?" },
          fan.token,
        )
      ).json()
    ).answer,
    /runs/,
  );
  await checkPasswordReset(setup, "b@test.org", [fan.token]);
});
test("model adapter accepts grounded output and rejects invented numbers", async (t) => {
  const { createServer } = await import("node:http");
  const { line, moderate, selectHighlights } = await import("./backend/dist/ai.js");
  const b = deliver(fresh(), 1, "4");
  let output = "999 runs";
  const provider = createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify({ choices: [{ message: { content: output } }] }));
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const saved = { ...process.env };
  t.after(() => {
    provider.close();
    for (const k of ["AI_KEY", "AI_URL"])
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
  });
  process.env.AI_KEY = "stub";
  process.env.AI_URL = "http://127.0.0.1:" + provider.address().port;
  assert.equal(await line(b), b.commentary);
  assert.doesNotMatch(await answer(b.score, "What is the score?"), /999/);
  output = "0";
  assert.equal(await line(b), b.batter + " faces " + b.bowler + ": four runs.");
  output = "9";
  assert.equal(await line(b), b.commentary);
  const highlights = ["140/5 in 20 overs", "Sharma scored 60", "8 extras", "Run rate 7"];
  output = "[2, 1, 0]";
  assert.deepEqual(await selectHighlights(highlights), [highlights[2], highlights[1], highlights[0]]);
  output = "```json\n[3, 0, 1]\n```";
  assert.deepEqual(await selectHighlights(highlights), [highlights[3], highlights[0], highlights[1]]);
  for (const invalid of ["[0, 0, 1]", "[0, 1, 4]", '[0, 1, "2"]', "999 runs"]) {
    output = invalid;
    assert.deepEqual(await selectHighlights(highlights), highlights.slice(0, 3));
  }
  output = "BLOCK";
  assert.equal(await moderate("sample"), false);
  output = "SAFE";
  assert.equal(await moderate("sample"), true);
});
