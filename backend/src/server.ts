import express from "express";
import { one, all, run, tx } from "./db.js";
import type { Ball } from "./game.js";
import type { WebSocket } from "ws";
import { fileURLToPath } from "node:url";
type Peer = WebSocket & { last: number; replaying: boolean; pending?: boolean };
import { WebSocketServer } from "ws";
import { auth, configureAdmin, loadAccount, registerAuth } from "./auth.js";
import { createClient } from "redis";
import * as push from "web-push";
import { fresh, deliver, bucket, points, target } from "./game.js";
import { moderate, line, answer, selectHighlights } from "./ai.js";
import { voiceQuestion, voiceRecording } from "./voice.js";
const env = process.env,
  app = express(),
  path = "/api/matches/demo";
const latest = async (): Promise<Ball> =>
  (await one("select data from balls order by seq desc limit 1"))?.data;
const board = () =>
  all(
    "select users.id,name,sum(coalesce(points,0))::int points from picks join users on uid=users.id group by users.id order by points desc,users.id limit 100",
  );
await configureAdmin();
app.use(express.json({ limit: "8kb" }), loadAccount);
registerAuth(app);
const hub = new WebSocketServer({ noServer: true, maxPayload: 1024 });
function send(ws: WebSocket, b: unknown) {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > 8e6) return ws.terminate();
  ws.send(JSON.stringify(b));
}
function broadcast(b: Record<string, any>) {
  for (let ws of hub.clients as Set<Peer>) {
    if (b.type === "ball") {
      if (b.seq <= ws.last) continue;
      if (ws.replaying || b.seq > ws.last + 1) {
        if (!ws.replaying) replay(ws);
        else ws.pending = true;
        continue;
      }
      ws.last = b.seq;
    }
    send(ws, b);
  }
}
function replay(ws: Peer) {
  catchUp(ws).catch(() => ws.terminate());
}
async function catchUp(ws: Peer) {
  ws.pending = false;
  if (ws.readyState !== 1) return;
  ws.replaying = true;
  let rows = await all(
    "select data from balls where seq>? order by seq limit 64",
    ws.last,
  );
  for (let r of rows) {
    let b = r.data;
    send(ws, b);
    ws.last = b.seq;
  }
  if (rows.length === 64 || ws.pending)
    setTimeout(() => replay(ws), ws.bufferedAmount > 256000 ? 60 : 0);
  else ws.replaying = false;
}
let pub: ReturnType<typeof createClient> | undefined;
if (env.REDIS_URL) {
  pub = createClient({ url: env.REDIS_URL, disableOfflineQueue: true });
  let sub = pub.duplicate();
  for (let c of [pub, sub]) {
    c.on("error", (e) => console.error(e.message));
    await c.connect();
  }
  await sub.subscribe("krikbuzz:demo", (msg) => broadcast(JSON.parse(msg)));
}
function emit(b: Record<string, any>) {
  if (pub)
    pub.publish("krikbuzz:demo", JSON.stringify(b)).catch(() => broadcast(b));
  else broadcast(b);
}
if (env.VAPID_PUBLIC)
  push.setVapidDetails(
    env.VAPID_CONTACT!,
    env.VAPID_PUBLIC,
    env.VAPID_PRIVATE!,
  );
app.get("/api/push", async (req, res) => res.json({ key: env.VAPID_PUBLIC }));
app.post("/api/push", auth, async (req, res) => {
  let { endpoint } = req.body;
  if (
    !env.VAPID_PUBLIC ||
    typeof endpoint !== "string" ||
    !/^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com)\//.test(
      endpoint,
    )
  )
    return res.sendStatus(400);
  await run(
    "insert into subscriptions values(?,?) on conflict(endpoint) do update set data=excluded.data",
    endpoint,
    JSON.stringify(req.body),
  );
  res.sendStatus(204);
});
async function enrich(b: Ball) {
  if (b.wicket && env.VAPID_PUBLIC)
    for (let r of await all("select * from subscriptions"))
      push
        .sendNotification(r.data, b.commentary, { TTL: 30 })
        .catch(async (e) => {
          if ([404, 410].includes(e.statusCode))
            await run("delete from subscriptions where endpoint=?", r.endpoint);
        });
  b.commentary = await line(b);
  await run("update balls set data=? where seq=?", JSON.stringify(b), b.seq);
  emit({ type: "commentary", seq: b.seq, text: b.commentary });
  if (b.score.done) {
    let s = b.score,
      top = s.bat.slice().sort((a, c) => c.runs - a.runs)[0];
    let highlights = [
      s.runs + "/" + s.wickets + " in " + s.overs + " overs",
      top.name + " · " + top.runs + " runs",
      s.extras + " extras",
      "Run rate " + s.rate,
    ];
    let data = {
      type: "summary",
      round: s.round,
      innings: s.innings,
      highlights: await selectHighlights(highlights),
    };
    await run("insert into summaries values(?,?)", b.seq, JSON.stringify(data));
    emit(data);
  }
}
async function tick(force = false) {
  let b = await tx(async () => {
    let prev = await latest();
    if (!force && prev && Date.now() - prev.at < 2350) return;
    let b = deliver(prev?.score || fresh(), (prev?.seq || 0) + 1);
    await run(
      "insert into balls values(?,?,?)",
      b.seq,
      JSON.stringify(b),
      b.at,
    );
    if (b.complete || b.score.done) {
      let args = [b.round, b.innings, b.over];
      for (let p of await all(
        "select * from picks where round=? and innings=? and over_no=?",
        ...args,
      ))
        await run(
          "update picks set points=? where uid=? and round=? and innings=? and over_no=?",
          points(p.bucket, bucket(b.overRuns)),
          p.uid,
          ...args,
        );
      if (b.score.done)
        await run(
          "delete from picks where round=? and innings=? and points is null",
          b.round,
          b.innings,
        );
    }
    return b;
  });
  if (b) {
    emit(b);
    if (b.complete || b.score.done)
      emit({ type: "board", board: await board() });
    enrich(b).catch(console.error);
  }
  return b;
}
await tick();
setInterval(() => tick().catch(console.error), 200);
app.get("/api/health", async (req, res) => res.json({ status: "ok" }));
app.get("/api/matches", async (req, res) =>
  res.json([
    {
      id: "demo",
      teams: ["India", "Australia"],
      status: "live",
      ...(await latest()),
    },
  ]),
);
app.get(path + "/balls", async (req, res) => {
  let n = Number(req.query.since ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) return res.sendStatus(400);
  res.json({
    balls: (
      await all("select data from balls where seq>? order by seq", n)
    ).map((r) => r.data),
  });
});
app.get(path + "/leaderboard", async (req, res) =>
  res.json({ leaderboard: await board() }),
);
app.get(path + "/state", async (req, res) =>
  res.json({
    balls: (await all("select data from balls order by seq desc limit 36")).map(
      (r) => r.data,
    ),
    board: await board(),
    chat: (
      await all(
        "select chat.id,name,text,at from chat join users on uid=users.id order by chat.id desc limit 60",
      )
    ).reverse(),
    summary:
      (await one("select data from summaries order by seq desc limit 1"))
        ?.data ?? null,
    pick: await one(
      'select *,over_no as "over" from picks where uid=? and points is null order by round desc,innings desc,over_no desc',
      req.user?.id || 0,
    ),
    user: req.user,
    voiceRecording,
  }),
);
app.post(path + "/simulate", auth, async (req, res) =>
  req.user!.role === "admin" ? res.json(await tick(true)) : res.sendStatus(403),
);
app.post(path + "/predictions", auth, async (req, res) => {
  let { round, innings, over, bucket } = req.body;
  if (
    !["0-5", "6-10", "11+"].includes(bucket) ||
    !Number.isInteger(over) ||
    !Number.isInteger(innings)
  )
    return res.sendStatus(400);
  let ok = await tx(async () => {
    let n = target((await latest()).score);
    return (
      n &&
      (!round || round === n.round) &&
      innings === n.innings &&
      over === n.over &&
      (
        await run(
          "insert into picks values(?,?,?,?,?,null) on conflict do nothing",
          req.user!.id,
          n.round,
          innings,
          over,
          bucket,
        )
      ).rowCount
    );
  });
  if (!ok) return res.status(409).send("Over locked or already predicted.");
  emit({ type: "board", board: await board() });
  res.status(201).json({ innings, over, bucket });
});
app.post(path + "/chat", auth, async (req, res) => {
  let { text } = req.body,
    uid = req.user!.id;
  if (typeof text !== "string" || !text.trim() || text.length > 280)
    return res.sendStatus(400);
  if (
    !(await tx(async () => {
      await run("delete from limits where at<=?", Date.now() - 10000);
      if ((await one("select count(*) n from limits where uid=?", uid)).n >= 5)
        return false;
      return await run("insert into limits values(?,?)", uid, Date.now());
    }))
  )
    return res
      .status(429)
      .send("Five messages per 10 seconds. Try again shortly.");
  let safe = await moderate(text);
  if (safe === null)
    return res.status(503).send("Moderation temporarily unavailable.");
  if (!safe) return res.status(422).send("Please keep the chat respectful.");
  let at = Date.now(),
    id = (
      await run(
        "insert into chat(uid,text,at) values(?,?,?) returning id",
        uid,
        text,
        at,
      )
    ).rows[0].id;
  let item = { id, name: req.user!.name, text, at, type: "chat" };
  emit(item);
  res.status(201).json(item);
});
app.post(path + "/ask/voice", ...voiceQuestion);
app.post(path + "/ask", auth, async (req, res) => {
  let q = req.body.question;
  if (typeof q !== "string" || !q.trim() || q.length > 300)
    return res.sendStatus(400);
  res.json({ answer: await answer((await latest()).score, q) });
});
const assets = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
app.use(express.static(assets));
app.get("/match/demo", (req, res) => res.sendFile(assets + "index.html"));
const errors: express.ErrorRequestHandler = (err, req, res, next) => {
  console.error(err.message);
  res.sendStatus(err.status || 500);
};
app.use(errors);
const server = app.listen(env.PORT || 3000, () =>
  console.log("Krikbuzz on port", env.PORT || 3000),
);
server.on("upgrade", (req, socket, head) => {
  void (async () => {
    const high = (await latest()).seq;
    let url = new URL(req.url!, "http://localhost"),
      since = Number(url.searchParams.get("since") ?? high);
    if (
      url.pathname != "/ws" ||
      url.searchParams.get("matchId") !== "demo" ||
      !Number.isSafeInteger(since) ||
      since < 0 ||
      since > high
    )
      return socket.destroy();
    hub.handleUpgrade(req, socket, head, (socketPeer) => {
      const ws = socketPeer as Peer;
      ws.on("error", () => ws.terminate());
      ws.last = since;
      replay(ws);
    });
  })().catch(() => socket.destroy());
});
