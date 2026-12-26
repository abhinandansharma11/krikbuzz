import express from "express";
import { auth } from "./auth.js";
import { one } from "./db.js";

function transcriptionEndpoint() {
  if (!process.env.AI_KEY || !process.env.AI_URL) return;
  try {
    const url = new URL(process.env.AI_URL);
    const prefix = url.pathname.match(/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\//i)?.[0];
    if (url.origin === "https://api.cloudflare.com" && prefix)
      return url.origin + prefix + "run/@cf/openai/whisper-large-v3-turbo";
  } catch {
    // Other providers can use the browser's built-in speech recognition.
  }
}

const endpoint = transcriptionEndpoint();
export const voiceRecording = Boolean(endpoint);

export const voiceQuestion = [
  auth,
  express.raw({ type: ["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"], limit: "512kb" }),
  async (req: express.Request, res: express.Response) => {
    if (!endpoint) return res.status(503).send("Recording transcription is unavailable.");
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      return res.status(400).send("No audio was received. Try recording again.");

    const now = Date.now();
    const quota = await one(
      `INSERT INTO auth_limits(key,expires,attempts) VALUES(?,?,1)
       ON CONFLICT(key) DO UPDATE SET
         expires=CASE WHEN auth_limits.expires<=? THEN excluded.expires ELSE auth_limits.expires END,
         attempts=CASE WHEN auth_limits.expires<=? THEN 1 ELSE auth_limits.attempts+1 END
       WHERE auth_limits.expires<=? OR auth_limits.attempts<8 RETURNING attempts`,
      "voice:" + req.user!.id, now + 60000, now, now, now,
    );
    if (!quota) return res.status(429).send("Too many voice questions. Try again in a minute.");

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + process.env.AI_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ audio: req.body.toString("base64"), language: "en" }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw Error("Transcription request failed");
      const result = await response.json();
      if (!result.success || typeof result.result?.text !== "string")
        throw Error("Transcription response was invalid");
      const transcript = result.result.text.trim();
      if (!transcript) return res.status(422).send("No speech detected. Try speaking closer to the microphone.");
      if (transcript.length > 300) return res.status(422).send("Please record a shorter question.");
      res.json({ transcript });
    } catch {
      res.status(502).send("The voice service could not transcribe that recording. Try again or type your question.");
    }
  },
];
