import React, { useRef, useState, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Radio,
  Target,
  MessagesSquare,
  Sparkles,
  Trophy,
  ArrowUpRight,
  ArrowRight,
  Bell,
  RotateCcw,
  Mic,
  Send,
  ArrowUp,
  CircleUser,
} from "lucide-react";
import { useMatch, request, api, type PickData } from "./useMatch";
import { Auth } from "./Auth";
import { useVoiceQuestion } from "./useVoiceQuestion";
import { VoiceMeter } from "./VoiceMeter";
import type { Score, Ball } from "../../backend/src/game";
const tabs = [
  ["live", "Live", Radio],
  ["predict", "Predict", Target],
  ["chat", "Chat", MessagesSquare],
  ["ask", "Ask AI", Sparkles],
  ["rank", "Rank", Trophy],
] as const;
const media = matchMedia("(max-width:850px)");
const noticeIcons = {
  bell: Bell,
  account: CircleUser,
  predict: Target,
  chat: MessagesSquare,
  ask: Sparkles,
  voice: Mic,
  admin: Radio,
};
type NoticeSource = keyof typeof noticeIcons;
type Notice = { source: NoticeSource; text: string; error?: boolean };

function InlineNotice({ value }: { value: Notice }) {
  const Icon = noticeIcons[value.source];
  return (
    <div className="inline-notice" data-error={!!value.error} role="status">
      <Icon aria-hidden="true" />
      <span>{value.text}</span>
    </div>
  );
}
function route() {
  let hash = location.hash.slice(1);
  return tabs.some((t) => t[0] === hash)
    ? hash
    : hash === "home" || location.pathname !== "/match/demo"
      ? "home"
      : "live";
}
function Nav({ tab, bottom = false }: { tab: string; bottom?: boolean }) {
  return (
    <nav id={bottom ? "bottom" : "top"} hidden={bottom && tab === "home"}>
      {tabs.map(([id, title, Icon]) => (
        <a key={id} href={"#" + id} className={tab === id ? "active" : ""}
          aria-current={tab === id ? "page" : undefined}>
          <Icon />
          {title}
        </a>
      ))}
    </nav>
  );
}
const chip = (c: string, i: number) => (
  <span key={i} className={"chip c" + c}>
    {c}
  </span>
);
function Scoreboard({ s }: { s: Score }) {
  const ind = s.first || s,
    need = ind.runs + 1 - s.runs,
    left = 120 - s.legal;
  const state = s.first
    ? s.done
      ? need <= 0
        ? "Australia win"
        : need === 1
          ? "Match tied"
          : "India win"
      : "Australia need " +
        need +
        " from " +
        left +
        " · RRR " +
        ((need * 6) / left).toFixed(2)
    : "India batting · CRR " + s.rate.toFixed(2);
  const team = (name: string, t: Score | null) => (
    <div>
      <b>{name}</b>
      <strong>{t ? t.runs + "/" + t.wickets : "—"}</strong>
      <span>{t ? t.overs + " overs" : "Yet to bat"}</span>
    </div>
  );
  return (
    <>
      <div className="teams">
        {team("🇮🇳 India", ind)}
        <span className="vs">VS</span>
        {team("🇦🇺 Australia", s.first ? s : null)}
      </div>
      <div className="strip">
        {state}
        {s.free && !s.done ? " · FREE HIT" : ""}
      </div>
    </>
  );
}
function Innings({ s }: { s: Score }) {
  return (
    <>
      <h3 style={{ marginTop: 22 }}>
        {s.innings === 1 ? "India" : "Australia"} · {s.runs}/{s.wickets}
      </h3>
      <p>Batting · runs (balls)</p>
      {s.bat.map((p, j) => (
        <div className="item" key={p.name}>
          {p.name}
          {p.out ? " · out" : s.pair[0] === j ? " *" : ""}
          <b>
            {p.runs} ({p.balls})
          </b>
        </div>
      ))}
      <p>Extras {s.extras} · Bowling W/R (balls)</p>
      {Object.entries(s.bowling).map(([name, p]) => (
        <div className="item" key={name}>
          {name}
          <b>
            {p.wickets}/{p.runs} ({p.balls})
          </b>
        </div>
      ))}
    </>
  );
}
async function alerts() {
  const { key } = await request<{ key: string }>("/api/push");
  if (!key) return "Wicket alerts require server push keys.";
  let reg = await navigator.serviceWorker.ready,
    sub = await reg.pushManager.getSubscription();
  if (sub) {
    await sub.unsubscribe();
    return "Alerts off";
  }
  sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  await request("/api/push", sub);
  return "Wicket alerts on";
}
function App() {
  const { state, set, status, refresh } = useMatch(),
    { balls, board, chat, user, pick, summary } = state,
    b: Ball | undefined = balls[0],
    s = b?.score,
    n = b?.prediction;
  const [tab, change] = useState(route),
    home = tab === "home",
    [mobile, resize] = useState(media.matches),
    [stats, showStats] = useState(false),
    [notice, setNotice] = useState<Notice>(),
    [response, reply] = useState<string[]>([]),
    [top, view] = useState(false),
    [ready, enable] = useState(false),
    [accountOpen, setAccountOpen] = useState(false),
    [failed, fallback] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    account = useRef<HTMLDivElement>(null),
    accountButton = useRef<HTMLButtonElement>(null),
    messages = useRef<HTMLDivElement>(null),
    question = useRef<HTMLInputElement>(null);
  const [stage] = useState(() => {
    const node = document.createElement("div");
    node.id = "scene";
    return node;
  });
  const scene = useRef<ReturnType<typeof import("./ground").mount> | null>(
    null,
  );
  const voice = useVoiceQuestion(tab === "ask" && !!user, !!state.voiceRecording, ask,
    (text) => showNotice("voice", text, true));
  const recording = voice.status === "recording";
  const sendRecording = recording && voice.record;
  function login() {
    dialog.current?.showModal();
  }
  function showNotice(source: NoticeSource, text: string, error = false) {
    setNotice({ source, text, error });
  }
  function actionError(source: NoticeSource, error: unknown) {
    showNotice(source, (error as Error).message, true);
  }
  async function signOut() {
    const token = sessionStorage.token;
    sessionStorage.removeItem("token");
    setAccountOpen(false);
    set((state) => ({ ...state, user: undefined, pick: undefined }));
    reply([]);
    accountButton.current?.focus();
    await request("/api/logout", {}, token).catch(() =>
      showNotice("account", "Couldn’t confirm sign-out with the server.", true));
  }
  useEffect(() => {
    function onRouteChange() {
      setAccountOpen(false);
      change(route());
    }
    function onResize() { resize(media.matches); }
    function relogin() {
      sessionStorage.removeItem("token");
      setAccountOpen(false);
      set((x) => ({ ...x, user: undefined, pick: undefined }));
      login();
    }
    window.addEventListener("hashchange", onRouteChange);
    media.addEventListener("change", onResize);
    window.addEventListener("relogin", relogin);
    if ("serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    function init() {
      import("./ground")
        .then((m) => {
          scene.current = m.mount(stage);
          enable(true);
        })
        .catch(() => fallback(true));
    }
    if (document.getElementById("opening"))
      window.addEventListener("introend", init, { once: true });
    else init();
    return () => {
      window.removeEventListener("hashchange", onRouteChange);
      media.removeEventListener("change", onResize);
      window.removeEventListener("relogin", relogin);
      window.removeEventListener("introend", init);
    };
  }, []);
  useEffect(() => {
    if (!accountOpen) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !account.current?.contains(event.target))
        setAccountOpen(false);
    }
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountOpen(false);
        accountButton.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", onEscape);
    };
  }, [accountOpen]);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);
  useLayoutEffect(() => {
    document.getElementById(home ? "preview" : "pitch")?.append(stage);
    scene.current?.draw();
  }, [home]);
  useEffect(() => {
    scene.current?.play(b);
  }, [b?.seq, ready]);
  useEffect(() => {
    if (messages.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [chat, tab]);
  useEffect(() => {
    if (!notice) return;
    let timer = setTimeout(() => setNotice(undefined), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  const locked = !!(
    n &&
    pick &&
    n.innings === pick.innings &&
    n.round === pick.round &&
    n.over === pick.over
  );
  async function predict(bucket: string) {
    if (!user) return login();
    if (!n) return;
    const data: PickData = { ...n, bucket };
    await request(api + "predictions", data);
    set((x) => ({ ...x, pick: data }));
    showNotice("predict", "Prediction locked");
  }
  async function send(e: React.FormEvent<HTMLFormElement>, ask = false) {
    e.preventDefault();
    if (!user) return login();
    const input = e.currentTarget.querySelector("input")!,
      text = input.value.trim();
    if (!text || input.disabled) return;
    input.disabled = true;
    try {
      if (ask) {
        const result = await request<{ answer: string }>(api + "ask", {
          question: text,
        });
        reply([text, result.answer]);
      } else await request(api + "chat", { text });
      input.value = "";
    } catch (e) {
      actionError(ask ? "ask" : "chat", e);
    } finally {
      input.disabled = false;
      input.focus();
    }
  }
  function ask(q: string) {
    const el = question.current!;
    if (el.disabled) return showNotice("ask", "Wait for the current answer before asking again.");
    el.value = q.slice(0, 300);
    el.form?.requestSubmit();
  }
  function hidden(id: string) {
    return mobile
      ? tab !== id
      : !(tab === id || (tab === "live" && id !== "ask"));
  }
  return (
    <>
      <header className={notice?.source === "bell" || notice?.source === "account" ? "header-with-notice" : undefined}>
        <a href="#home" className="brand">
          <img src="/mark.svg" alt="" />
          Krikbuzz<span>LIVE</span>
        </a>
        <Nav tab={tab} />
        <div className="bell-actions" hidden={!user || !("PushManager" in window)}>
          <button
            id="bell"
            aria-label="Wicket alerts"
            onClick={() => alerts()
              .then((text) => showNotice("bell", text, text === "Wicket alerts require server push keys."))
              .catch(() => showNotice("bell", "Push failed. Check browser notifications.", true))}
          >
            <Bell />
          </button>
          {notice?.source === "bell" && <InlineNotice value={notice} />}
        </div>
        <div className="account-actions" ref={account}>
          <button
            id="account"
            ref={accountButton}
            aria-expanded={user ? accountOpen : undefined}
            aria-controls={user ? "account-dropdown" : undefined}
            onClick={() => (user ? setAccountOpen(!accountOpen) : login())}
          >
            <span>{user?.name.trim().split(/\s+/, 1)[0] || "Sign in"}</span>
          </button>
          <div id="account-dropdown" hidden={!user || !accountOpen}>
            <button type="button" onClick={signOut}>Sign out</button>
          </div>
          {notice?.source === "account" && <InlineNotice value={notice} />}
        </div>
      </header>
      <main id="landing" hidden={!home}>
        <section className="hero">
          <div className="copy">
            <small>
              <b className="dot" /> T20 &nbsp; / &nbsp; SIMULATED LIVE MATCH
            </small>
            <h1>
              Every ball.
              <br />
              Every <em>heartbeat.</em>
            </h1>
            <p>
              Follow the action, call the next over and ask the match anything.
            </p>
            <a className="primary" href="#live">
              Enter live match <ArrowUpRight />
            </a>
          </div>
          <a id="ticker" href="#live">
            {s ? (
              <>
                <b>IND vs AUS</b>
                <strong>
                  {s.first ? "AUS" : "IND"} {s.runs}/{s.wickets}
                </strong>
                <span>{s.overs} ov</span>
                <em>↗</em>
              </>
            ) : (
              "Connecting to the ground…"
            )}
          </a>
        </section>
        <section className="experience">
          <div>
            <small>THE MATCH CENTRE</small>
            <h2>Read the field.</h2>
            <p>
              Drag to rotate the ground. Follow the latest shot as it happens.
            </p>
            <a href="#predict" className="primary">
              Predict the next over <ArrowRight />
            </a>
          </div>
          <div id="preview" />
        </section>
      </main>
      <main hidden={home} id="match">
        <div className="bar">
          <small>IND v AUS &nbsp; / &nbsp; T20 DEMO</small>
          <span id="status" role="status">
            {status}
          </span>
        </div>
        <section id="score" aria-live="polite">
          {s ? <Scoreboard s={s} /> : "Loading score…"}
        </section>
        <div className="workspace">
          <section id="left" hidden={mobile && tab !== "live"}>
            <article id="ground">
              <div className="row">
                <h3>Live ground</h3>
                <button
                  id="view"
                  hidden={failed}
                  onClick={() => view(scene.current?.toggle() ?? false)}
                >
                  {top ? "Side view" : "Top view"}
                </button>
              </div>
              <div id="pitch" />
              <div className="row">
                <span id="recent">{s?.recent.map(chip)}</span>
                <button
                  id="replay"
                  hidden={failed}
                  onClick={() => scene.current?.play(b)}
                >
                  <RotateCcw /> Replay
                </button>
              </div>
            </article>
            <article id="feed">
              <div className="row">
                <button
                  id="comm"
                  className={!stats ? "active" : ""}
                  onClick={() => showStats(false)}
                >
                  Commentary
                </button>
                <button
                  id="card"
                  className={stats ? "active" : ""}
                  onClick={() => showStats(true)}
                >
                  Scorecard
                </button>
              </div>
              <div id="entries">
                {stats && s ? (
                  <>
                    {s.first && <Innings s={s.first} />}
                    <Innings s={s} />
                  </>
                ) : (
                  <>
                    {summary && (
                      <p>
                        Game {summary.round} · Innings {summary.innings}{" "}
                        highlights
                        <br />
                        {summary.highlights.join(" · ")}
                      </p>
                    )}
                    {balls.map((x) => (
                      <div className="item" key={x.seq}>
                        <small>{x.ball}</small>
                        {chip(x.code, x.seq)}
                        <span>{x.commentary}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </article>
          </section>
          <aside>
            <article id="predict-panel" hidden={hidden("predict")}>
              <small>NEXT OVER</small>
              <h3 id="prompt">
                {!b
                  ? "Loading…"
                  : n
                    ? "Over " + n.over + " · How many runs?"
                    : "Final over in progress"}
              </h3>
              <div id="options">
                {n &&
                  ["0-5", "6-10", "11+"].map((c) => (
                    <button
                      key={c}
                      disabled={locked}
                      className={locked && pick?.bucket === c ? "active" : ""}
                      onClick={() => predict(c).catch((error) => actionError("predict", error))}
                    >
                      {c}
                    </button>
                  ))}
              </div>
              <p id="picked">
                {locked
                  ? "Prediction locked · " + pick?.bucket
                  : "Select a bucket to submit."}
              </p>
              {notice?.source === "predict" && <InlineNotice value={notice} />}
              <details>
                <summary>Scoring rules</summary>Correct +10, adjacent +3,
                otherwise 0. One pick per over. Locks on the first delivery,
                including extras.
              </details>
            </article>
            <article id="rank-panel" hidden={hidden("rank")}>
              <h3>Leaderboard</h3>
              <div id="leaders">
                {board.length ? (
                  board.map((r, i) => (
                    <div className="item" key={r.id}>
                      <small>#{i + 1}</small>
                      {r.name}
                      <b>{r.points} pts</b>
                    </div>
                  ))
                ) : (
                  <p>Make the first prediction to join.</p>
                )}
              </div>
            </article>
            <article id="chat-panel" hidden={hidden("chat")}>
              <h3>Fan chat</h3>
              <div id="messages" role="log" ref={messages}>
                {chat.length ? (
                  chat.map((c) => (
                    <p key={c.id}>
                      <b>{c.name}</b> {c.text}
                    </p>
                  ))
                ) : (
                  <p>Start the conversation.</p>
                )}
              </div>
              <form onSubmit={(e) => send(e)}>
                <input
                  maxLength={280}
                  required
                  placeholder="Send a message"
                  aria-label="Message"
                />
                <button aria-label="Send">
                  <Send />
                </button>
              </form>
              {notice?.source === "chat" && <InlineNotice value={notice} />}
            </article>
            <article id="ask-panel" hidden={hidden("ask")}>
              <h3>
                <Sparkles /> Ask the match
              </h3>
              <p>Current innings</p>
              <div id="questions">
                {[
                  "Who is the top scorer?",
                  "What is the score?",
                  "How many wickets?",
                  "What is the run rate?",
                ].map((q) => (
                  <button key={q} onClick={() => ask(q)}>
                    {q}
                  </button>
                ))}
              </div>
              <div id="answers" role="log">
                {response.length > 0 && (
                  <>
                    <b>{response[0]}</b>
                    <p>{response[1]}</p>
                  </>
                )}
              </div>
              <form onSubmit={(e) => send(e, true)}>
                <input
                  ref={question}
                  required
                  maxLength={300}
                  placeholder="Ask about the score…"
                  aria-label="Question"
                />
                <button
                  type="button"
                  id="mic"
                  hidden={!voice.available}
                  disabled={voice.status === "starting" || voice.status === "sending" ||
                    (voice.status === "recording" && !voice.record)}
                  aria-pressed={voice.status === "recording"}
                  aria-label={sendRecording ? "Stop recording and send" : "Voice question"}
                  onClick={() => user ? voice.listen() : login()}
                >
                  <Mic />
                </button>
                <button
                  type={sendRecording ? "button" : "submit"}
                  aria-label={sendRecording ? "Send recorded question" : "Ask"}
                  disabled={voice.status === "starting" || voice.status === "sending"}
                  onClick={sendRecording ? voice.listen : undefined}
                >
                  <ArrowUp />
                </button>
              </form>
              {recording && <VoiceMeter stream={voice.stream} />}
              {(voice.status === "starting" || voice.status === "sending") && (
                <p id="voice-status" role="status">
                  {voice.status === "starting" ? "Opening microphone…" : "Transcribing your question…"}
                </p>
              )}
              {(notice?.source === "voice" || notice?.source === "ask") && <InlineNotice value={notice} />}
            </article>
            <article hidden={user?.role !== "admin"} id="admin">
              <small>ADMIN CONTROLS</small>
              <h3>Match simulator</h3>
              <p id="sequence">Running · Delivery #{b?.seq}</p>
              <button
                className="primary"
                id="trigger"
                onClick={() => request(api + "simulate", {}).catch((error) => actionError("admin", error))}
              >
                Trigger delivery
              </button>
              {notice?.source === "admin" && <InlineNotice value={notice} />}
            </article>
          </aside>
        </div>
      </main>
      <Nav tab={tab} bottom />
      <Auth
        dialog={dialog}
        done={(u) => {
          set((x) => ({ ...x, user: u }));
          if (home) location.hash = "live";
          refresh().catch(() => showNotice("account", "Couldn’t refresh your account details.", true));
        }}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
