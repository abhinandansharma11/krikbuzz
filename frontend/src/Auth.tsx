import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { request, type User } from "./useMatch";

type Step = "login" | "signup" | "verify" | "forgot" | "reset-code" | "new-password";
type Session = {
  user: User & { email: string };
  token: string;
  verificationRequired: boolean;
  delivery?: "sent" | "cooldown" | "unavailable";
};

const titles: Record<Step, string> = {
  login: "Welcome back.",
  signup: "Create an account",
  verify: "Verify your email",
  forgot: "Reset your password",
  "reset-code": "Enter your reset code",
  "new-password": "Choose a new password",
};
const actions: Record<Step, string> = {
  login: "Sign in",
  signup: "Send verification code",
  verify: "Verify and sign in",
  forgot: "Send reset code",
  "reset-code": "Verify code",
  "new-password": "Save new password",
};
const auth = "/api/auth/";

export function Auth({
  dialog,
  done,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  done: (user: User) => void;
}) {
  const [step, go] = useState<Step>("login");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [minLength, setMinLength] = useState(8);
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef("");
  const resetToken = useRef("");
  const attempt = useRef(0);
  const signIn = step === "login" || step === "signup";
  const codeStep = step === "verify" || step === "reset-code";

  useEffect(() => {
    if (dialog.current?.open) form.current?.querySelector("input")?.focus();
  }, [dialog, step]);

  function change(next: Step, message = "") {
    go(next);
    setError("");
    setNotice(message);
  }

  function complete(result: Session) {
    sessionStorage.token = result.token;
    pending.current = "";
    dialog.current?.close();
    done(result.user);
  }

  async function sendCodeAgain() {
    const current = ++attempt.current;
    setBusy(true);
    setError("");
    try {
      if (step === "verify") {
        await request(auth + "verify-email/resend", {}, pending.current);
        if (current === attempt.current) setNotice("A new verification code was sent.");
      } else {
        const result = await request<{ message: string }>(auth + "forgot-password", { email }, "");
        if (current === attempt.current) setNotice(result.message);
      }
    } catch (e) {
      if (current === attempt.current) setError((e as Error).message);
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const current = ++attempt.current;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      if (signIn) {
        const result = await request<Session>(auth + step, data, "");
        if (current !== attempt.current) return;
        if (!result.verificationRequired) return complete(result);
        pending.current = result.token;
        setEmail(result.user.email);
        change("verify", result.delivery === "sent"
          ? "We sent a six-digit code to your email."
          : result.delivery === "cooldown"
            ? "Use the code from your most recent verification email."
            : "We couldn’t send a code right now. You can try sending it again.");
      } else if (step === "verify") {
        const result = await request<Session>(auth + "verify-email", data, pending.current);
        if (current === attempt.current) complete(result);
      } else if (step === "forgot") {
        const result = await request<{ message: string }>(auth + "forgot-password", data, "");
        if (current !== attempt.current) return;
        setEmail(email.trim().toLowerCase());
        change("reset-code", result.message);
      } else if (step === "reset-code") {
        const result = await request<{ token: string; minPasswordLength: number }>(
          auth + "reset-password/verify", { ...data, email }, "",
        );
        if (current !== attempt.current) return;
        resetToken.current = result.token;
        setMinLength(result.minPasswordLength);
        change("new-password");
      } else {
        if (data.password !== data.confirmPassword) throw Error("The passwords don’t match.");
        await request(auth + "reset-password", { ...data, email, token: resetToken.current }, "");
        if (current !== attempt.current) return;
        resetToken.current = "";
        change("login", "Password updated. Sign in with your new password.");
      }
    } catch (e) {
      if (current === attempt.current) setError((e as Error).message);
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  return (
    <dialog
      id="auth"
      ref={dialog}
      aria-labelledby="auth-title"
      onClose={() => {
        attempt.current++;
        pending.current = "";
        resetToken.current = "";
        setEmail("");
        setBusy(false);
        form.current?.reset();
        change("login");
      }}
    >
      <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
      <div className="photo" />
      <form key={step} ref={form} onSubmit={submit}>
        <small>KRIKBUZZ LIVE</small>
        <h2 id="auth-title">{titles[step]}</h2>
        {step === "signup" && (
          <label>Name<input name="name" required maxLength={40} autoComplete="name" /></label>
        )}
        {(signIn || step === "forgot") && (
          <label>
            Email
            <input name="email" type="email" required maxLength={254} autoComplete="email"
              value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
        )}
        {codeStep && (
          <label>
            Code for {email}
            <input name="code" required inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} placeholder="Six-digit code" />
          </label>
        )}
        {(signIn || step === "new-password") && (
          <label>
            {step === "new-password" ? "New password" : "Password"}
            <input name="password" type="password" required maxLength={256}
              minLength={step === "new-password" ? minLength : 8}
              autoComplete={step === "login" ? "current-password" : "new-password"} />
          </label>
        )}
        {step === "new-password" && (
          <label>
            Confirm new password
            <input name="confirmPassword" type="password" required minLength={minLength}
              maxLength={256} autoComplete="new-password" />
          </label>
        )}
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Please wait…" : actions[step]}</button>
        {step === "login" && (
          <button type="button" disabled={busy} onClick={() => change("forgot")}>Forgot password?</button>
        )}
        {codeStep && (
          <button type="button" disabled={busy} onClick={sendCodeAgain}>Send another code</button>
        )}
        <button type="button" disabled={busy} onClick={() => change(step === "login" ? "signup" : "login")}>
          {step === "login" ? "Create an account" : "Back to sign in"}
        </button>
      </form>
    </dialog>
  );
}
