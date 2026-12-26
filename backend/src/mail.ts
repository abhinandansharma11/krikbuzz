import nodemailer from "nodemailer";

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
const port = Number(SMTP_PORT || 587);
const localRelay = ["localhost", "127.0.0.1", "::1"].includes(SMTP_HOST || "");
const transport =
  SMTP_HOST && SMTP_FROM && Number.isInteger(port) && port > 0 && port <= 65535 &&
  ((SMTP_USER && SMTP_PASS) || (localRelay && !SMTP_USER && !SMTP_PASS))
    ? nodemailer.createTransport({
        host: SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: !localRelay && port !== 465,
        auth: SMTP_USER && SMTP_PASS ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
        disableFileAccess: true,
        disableUrlAccess: true,
      })
    : undefined;

export const mailConfigured = Boolean(transport);
export async function sendCode(email: string, purpose: "verify" | "reset", code: string) {
  if (!transport) throw Error("SMTP is not configured");
  const action = purpose === "verify" ? "verify your email" : "reset your password";
  await transport.sendMail({
    from: SMTP_FROM,
    to: email,
    subject: "Krikbuzz Live · " + (purpose === "verify" ? "Verify your email" : "Password reset"),
    text: `Use this code to ${action} on Krikbuzz Live: ${code}

This code expires in 10 minutes. If you did not request it, you can ignore this message.`,
  });
}
