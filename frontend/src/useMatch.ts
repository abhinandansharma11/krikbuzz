import { useEffect, useState, useRef } from "react";
import type { Ball } from "../../backend/src/game";
export type User = { id: number; name: string; role: "fan" | "admin" };
export type PickData = NonNullable<Ball["prediction"]> & { bucket: string };
type Rank = { id: number; name: string; points: number };
type Message = { id: number; name: string; text: string };
type Summary = { round: number; innings: number; highlights: string[] };
type Match = {
  balls: Ball[];
  board: Rank[];
  chat: Message[];
  user?: User;
  pick?: PickData;
  summary?: Summary;
  voiceRecording?: boolean;
};
type Event =
  | (Ball & { type: "ball" })
  | ({ type: "chat" } & Message)
  | ({ type: "summary" } & Summary)
  | { type: "board"; board: Rank[] }
  | { type: "commentary"; seq: number; text: string };
export const api = "/api/matches/demo/";
export async function request<T = void>(
  url: string,
  data?: unknown,
  token = sessionStorage.token || "",
): Promise<T> {
  const res = await fetch(url, {
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    if (res.status === 401 && url.startsWith(api) && token === sessionStorage.token)
      window.dispatchEvent(new Event("relogin"));
    throw Error((await res.text()).slice(0, 150));
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
export function useMatch() {
  const [state, set] = useState<Match>({ balls: [], board: [], chat: [] });
  const [status, statusSet] = useState("Connecting…");
  const last = useRef(0);
  async function refresh(initial = false) {
    const token = sessionStorage.token || "";
    const data = await request<Match>(api + "state", undefined, token);
    set((prev) => ({
      ...data,
      balls: initial ? data.balls : prev.balls,
      ...((sessionStorage.token || "") === token ? {} : { user: prev.user, pick: prev.pick }),
    }));
    return data;
  }
  useEffect(() => {
    let socket: WebSocket | undefined,
      timer: number,
      closed = false;
    async function connect() {
      try {
        if (!last.current) {
          const data = await refresh(true);
          last.current = data.balls[0].seq;
        }
        if (closed) return;
        const ws = new WebSocket(
          (location.protocol === "https:" ? "wss" : "ws") +
            "://" +
            location.host +
            "/ws?matchId=demo&since=" +
            last.current,
        );
        socket = ws;
        ws.onopen = () => {
          statusSet("● LIVE");
          refresh().catch(() => {});
        };
        ws.onclose = retry;
        ws.onmessage = (e) => {
          const b: Event = JSON.parse(e.data);
          if (b.type === "ball") {
            if (b.seq <= last.current) return;
            if (b.seq !== last.current + 1) {
              ws.close();
              return;
            }
            last.current = b.seq;
            set((s) => ({ ...s, balls: [b, ...s.balls.slice(0, 35)] }));
          } else if (b.type === "chat")
            set((s) =>
              s.chat.some((m) => m.id === b.id)
                ? s
                : { ...s, chat: [...s.chat.slice(-59), b] },
            );
          else if (b.type === "board") set((s) => ({ ...s, board: b.board }));
          else if (b.type === "summary") set((s) => ({ ...s, summary: b }));
          else if (b.type === "commentary")
            set((s) => ({
              ...s,
              balls: s.balls.map((x) =>
                x.seq === b.seq ? { ...x, commentary: b.text } : x,
              ),
            }));
        };
      } catch {
        try {
          let snapshot = JSON.parse(localStorage.snapshot || "null");
          if (snapshot) set((s) => ({ ...s, ...snapshot }));
        } catch {}
        retry();
      }
    }
    function retry() {
      if (!closed) {
        statusSet("OFFLINE · RETRYING");
        timer = window.setTimeout(connect, 1400);
      }
    }
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, []);
  useEffect(() => {
    if (state.balls.length)
      try {
        localStorage.snapshot = JSON.stringify({
          balls: state.balls.slice(0, 10),
          summary: state.summary,
          board: state.board,
        });
      } catch {}
  }, [state.balls, state.summary, state.board]);
  return { state, status, refresh, set };
}
