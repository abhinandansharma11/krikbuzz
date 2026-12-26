import type { Express, Request, RequestHandler } from "express";
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { one, run, tx } from "./db.js";
import { mailConfigured, sendCode } from "./mail.js";

type Account = {
  id: number;
  email: string;
  name: string;
  role: "fan" | "admin";
  email_verified: boolean;
};
type Purpose = "verify" | "reset";

declare global {
  namespace Express {
    interface Request {
      account?: Account;
      user?: Account;
    }
  }
}

const derive = promisify(scrypt);
const tenMinutes = 600_000;
const codeCooldown = 60_000;
const invalidCode = "Invalid or expired code. Check your email or request a new code.";
const deliveryUnavailable = "Email delivery is temporarily unavailable. Try again later.";
const accountFields = "id,email,name,role,email_verified";
const verificationMode = process.env.REQUIRE_EMAIL_VERIFICATION ?? "false";
if (verificationMode !== "true" && verificationMode !== "false")
  throw Error("REQUIRE_EMAIL_VERIFICATION must be true or false.");
const needsEmailVerification = (user: Account) => verificationMode === "true" && !user.email_verified;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const makeToken = () => randomBytes(32).toString("hex");
const sessionToken = (req: Request) => req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
const validCode = (code: unknown): code is string => typeof code === "string" && /^\d{6}$/.test(code);
const validPassword = (password: unknown, min = 8): password is string =>
  typeof password === "string" && password.length >= min && password.length <= 256;

function normalizedEmail(input: unknown) {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@,<>;:"]+@[^\s@,<>;:"]+\.[^\s@,<>;:"]+$/.test(email)
    ? email
    : null;
}

async function hash(value: string, salt = randomBytes(16).toString("hex")) {
  return salt + ":" + ((await derive(value, salt, 64)) as Buffer).toString("hex");
}

async function matchesHash(value: string, stored: string) {
  const [salt, key] = stored.split(":");
  if (!salt || !/^[0-9a-f]{128}$/.test(key || "")) return false;
  const computed = await hash(value, salt);
  return timingSafeEqual(Buffer.from(stored), Buffer.from(computed));
}

export async function configureAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return;
  const email = normalizedEmail(ADMIN_EMAIL);
  if (!email || !validPassword(ADMIN_PASSWORD, 12))
    throw Error("Use a valid admin email and a password of 12 to 256 characters");
  await tx(async () => {
    const existing = await one("SELECT id,role,admin_config_hash FROM users WHERE email=? FOR UPDATE", email);
    if (existing?.role === "fan") throw Error("Admin email already registered by fan");
    // Apply changes to the configured password while keeping mailbox resets across restarts.
    if (existing?.admin_config_hash && await matchesHash(ADMIN_PASSWORD, existing.admin_config_hash)) return;
    const configuredHash = await hash(ADMIN_PASSWORD);
    const result = await run(
      `INSERT INTO users(email,name,hash,role,email_verified,admin_config_hash)
       VALUES(?, 'Match admin', ?, 'admin', true, ?)
       ON CONFLICT(email) DO UPDATE SET hash=excluded.hash,
         email_verified=true, admin_config_hash=excluded.admin_config_hash WHERE users.role='admin'`,
      email, configuredHash, configuredHash,
    );
    if (!result.rowCount) throw Error("Admin email already registered by fan");
    if (existing) {
      await run("DELETE FROM sessions WHERE uid=?", existing.id);
      await run("DELETE FROM email_codes WHERE uid=?", existing.id);
    }
  });
}

async function newSession(user: Account) {
  const token = makeToken();
  const verificationRequired = needsEmailVerification(user);
  const expires = Date.now() + (verificationRequired ? 30 * 60_000 : 604800000);
  await run("INSERT INTO sessions(token,uid,expires) VALUES(?,?,?)", digest(token), user.id, expires);
  return { user, token, verificationRequired };
}

export const loadAccount: RequestHandler = async (req, res, next) => {
  req.body ??= {};
  const token = sessionToken(req);
  if (token) {
    req.account = await one(
      `SELECT ${accountFields} FROM users JOIN sessions ON uid=id WHERE token=? AND expires>?`,
      digest(token), Date.now(),
    );
    // Reapply the current policy even to tokens issued before it changed.
    if (req.account && !needsEmailVerification(req.account)) req.user = req.account;
  }
  next();
};

export const auth: RequestHandler = (req, res, next) => {
  if (req.user) return next();
  res.sendStatus(req.account ? 403 : 401);
};

function limitAttempts(action: string, limit: number): RequestHandler {
  return async (req, res, next) => {
    const now = Date.now();
    await run("DELETE FROM auth_limits WHERE expires<=?", now);
    const entry = await one(
      `INSERT INTO auth_limits VALUES(?,?,1) ON CONFLICT(key) DO UPDATE
       SET attempts=auth_limits.attempts+1 WHERE auth_limits.attempts < ?
       RETURNING attempts`,
      action + ":" + req.ip, now + tenMinutes, limit,
    );
    if (!entry) return res.status(429).send("Too many attempts. Try again in a few minutes.");
    next();
  };
}

type Delivery = "sent" | "cooldown" | "unavailable";
async function issueCode(user: Account, purpose: Purpose): Promise<Delivery> {
  if (!mailConfigured) return "unavailable";
  const now = Date.now();
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const codeHash = await hash(code);
  const entry = await tx(async () => {
    const current = await one("SELECT email_verified FROM users WHERE id=? FOR UPDATE", user.id);
    if (!current || (purpose === "verify" && current.email_verified)) return;
    return one(
      `INSERT INTO email_codes(uid,purpose,code_hash,expires,sent_at) VALUES(?,?,?,?,?)
       ON CONFLICT(uid,purpose) DO UPDATE SET code_hash=excluded.code_hash,
       reset_token=NULL, expires=excluded.expires, sent_at=excluded.sent_at, attempts=0
       WHERE email_codes.sent_at<=? RETURNING uid`,
      user.id, purpose, codeHash, now + tenMinutes, now, now - codeCooldown,
    );
  }, null);
  if (!entry) return "cooldown";
  try {
    await sendCode(user.email, purpose, code);
    return "sent";
  } catch {
    // Keep the resend cooldown even if the relay rejects the message.
    console.error("Krikbuzz could not deliver an account email via SMTP.");
    return "unavailable";
  }
}

// Called with the account row locked so a code can only be used once.
async function checkCode(uid: number, purpose: Purpose, code: string) {
  const record = await one("SELECT code_hash,attempts,expires FROM email_codes WHERE uid=? AND purpose=?", uid, purpose);
  if (!record?.code_hash || record.expires <= Date.now() || record.attempts >= 5) return false;
  if (await matchesHash(code, record.code_hash)) return true;
  await run("UPDATE email_codes SET attempts=attempts+1 WHERE uid=? AND purpose=?", uid, purpose);
  return false;
}

export function registerAuth(app: Express) {
  app.post(["/api/auth/signup", "/api/auth/login"], limitAttempts("sign-in", 120), async (req, res) => {
    const signup = req.path.toLowerCase().replace(/\/$/, "") === "/api/auth/signup";
    const { password, name } = req.body;
    const email = normalizedEmail(req.body.email);
    if (!email || !validPassword(password))
      return res.status(400).send("Use a valid email and 8 to 256 password characters.");

    if (signup) {
      if (typeof name !== "string" || !name.trim() || name.length > 40) return res.sendStatus(400);
      if (verificationMode === "true" && !mailConfigured) return res.status(503).send(deliveryUnavailable);
      const passwordHash = await hash(password);
      const result = await tx(async () => {
        const user: Account | undefined = await one(
          `INSERT INTO users(email,name,hash,role) VALUES(?,?,?,'fan')
           ON CONFLICT(email) DO NOTHING RETURNING ${accountFields}`,
          email, name.trim(), passwordHash,
        );
        if (user) return newSession(user);
      }, null);
      if (!result) return res.status(409).send("Email already registered. Sign in or reset your password.");
      const delivery = result.verificationRequired ? await issueCode(result.user, "verify") : undefined;
      return res.json({ ...result, delivery });
    }

    const credentials = await one("SELECT id,hash FROM users WHERE email=?", email);
    if (!credentials || !await matchesHash(password, credentials.hash))
      return res.status(401).send("Incorrect email or password.");
    const result = await tx(async () => {
      const user: Account | undefined = await one(
        `SELECT ${accountFields} FROM users WHERE id=? AND hash=? FOR UPDATE`,
        credentials.id, credentials.hash,
      );
      if (user) return newSession(user);
    }, null);
    if (!result) return res.status(401).send("Incorrect email or password.");
    const delivery = result.verificationRequired ? await issueCode(result.user, "verify") : undefined;
    res.json({ ...result, delivery });
  });

  app.post("/api/auth/verify-email/resend", limitAttempts("resend", 60), async (req, res) => {
    if (!req.account || req.user) return res.status(401).send("Sign in again to verify your email.");
    const delivery = await issueCode(req.account, "verify");
    if (delivery === "unavailable") return res.status(503).send(deliveryUnavailable);
    if (delivery === "cooldown") return res.status(429).send("Wait a minute before requesting another code.");
    res.sendStatus(204);
  });

  app.post("/api/auth/verify-email", limitAttempts("verify", 120), async (req, res) => {
    if (!req.account || req.user) return res.status(401).send("Sign in again to verify your email.");
    const { code } = req.body;
    if (!validCode(code)) return res.status(400).send(invalidCode);
    const uid = req.account.id;
    const token = sessionToken(req)!;
    const result = await tx(async () => {
      const user: Account | undefined = await one(
        `SELECT ${accountFields} FROM users WHERE id=? FOR UPDATE`, uid,
      );
      if (!user || user.email_verified ||
        !await one("SELECT 1 FROM sessions WHERE token=? AND expires>?", digest(token), Date.now()) ||
        !await checkCode(uid, "verify", code)) return;
      await run("UPDATE users SET email_verified=true WHERE id=?", uid);
      await run("DELETE FROM email_codes WHERE uid=? AND purpose='verify'", uid);
      await run("DELETE FROM sessions WHERE uid=?", uid);
      return newSession({ ...user, email_verified: true });
    }, null);
    if (!result) return res.status(400).send(invalidCode);
    res.json(result);
  });

  app.post("/api/auth/forgot-password", limitAttempts("forgot", 60), async (req, res) => {
    const email = normalizedEmail(req.body.email);
    if (!email) return res.status(400).send("Enter a valid email address.");
    if (!mailConfigured) return res.status(503).send(deliveryUnavailable);
    const user: Account | undefined = await one(`SELECT ${accountFields} FROM users WHERE email=?`, email);
    if (user) void issueCode(user, "reset").catch(() => console.error("Password reset email request failed."));
    res.status(202).json({ message: "If an account uses that email, we’ll send a reset code." });
  });

  app.post("/api/auth/reset-password/verify", limitAttempts("reset-code", 120), async (req, res) => {
    const email = normalizedEmail(req.body.email);
    const { code } = req.body;
    if (!email || !validCode(code)) return res.status(400).send(invalidCode);
    const result = await tx(async () => {
      const user = await one("SELECT id,role FROM users WHERE email=? FOR UPDATE", email);
      if (!user || !await checkCode(user.id, "reset", code)) return;
      const token = makeToken();
      await run(
        "UPDATE email_codes SET code_hash=NULL,reset_token=?,expires=? WHERE uid=? AND purpose='reset'",
        digest(token), Date.now() + tenMinutes, user.id,
      );
      return { token, minPasswordLength: user.role === "admin" ? 12 : 8 };
    }, null);
    if (!result) return res.status(400).send(invalidCode);
    res.json(result);
  });

  app.post("/api/auth/reset-password", limitAttempts("reset", 120), async (req, res) => {
    const email = normalizedEmail(req.body.email);
    const { token, password, confirmPassword } = req.body;
    if (!email || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      return res.status(400).send("Verify your reset code first.");
    if (!validPassword(password) || password !== confirmPassword)
      return res.status(400).send("Use matching passwords of 8 to 256 characters.");
    const result = await tx(async () => {
      const user = await one("SELECT id,role FROM users WHERE email=? FOR UPDATE", email);
      if (!user || !await one(
        "SELECT 1 FROM email_codes WHERE uid=? AND purpose='reset' AND reset_token=? AND expires>?",
        user.id, digest(token), Date.now(),
      )) return "invalid";
      if (user.role === "admin" && !validPassword(password, 12)) return "short";
      await run("UPDATE users SET hash=?,email_verified=true WHERE id=?", await hash(password), user.id);
      await run("DELETE FROM email_codes WHERE uid=?", user.id);
      await run("DELETE FROM sessions WHERE uid=?", user.id);
      return "ok";
    }, null);
    if (result === "invalid") return res.status(400).send("Reset authorization expired. Request another code.");
    if (result === "short") return res.status(400).send("Use at least 12 password characters for an admin account.");
    res.sendStatus(204);
  });

  app.post("/api/logout", async (req, res) => {
    const token = sessionToken(req);
    if (!token || !req.account) return res.sendStatus(401);
    await run("DELETE FROM sessions WHERE token=?", digest(token));
    res.sendStatus(204);
  });
}
