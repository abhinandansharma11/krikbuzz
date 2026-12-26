export interface Score {
  round: number;
  first: Score | null;
  innings: number;
  runs: number;
  wickets: number;
  legal: number;
  overRuns: number;
  started: boolean;
  pair: number[];
  bat: { name: string; runs: number; balls: number; out: boolean }[];
  bowling: Record<string, { runs: number; balls: number; wickets: number }>;
  recent: string[];
  extras: number;
  rate: number;
  overs: string;
  done?: boolean;
  free?: boolean;
}
export type Ball = ReturnType<typeof deliver>;
export const teams = ["India", "Australia"],
  names = [
    "R Sharma,S Gill,V Kohli,S Yadav,R Pant,H Pandya,R Jadeja,A Patel,J Bumrah,K Yadav,A Singh",
    "T Head,M Marsh,S Smith,G Maxwell,J Inglis,M Stoinis,T David,P Cummins,M Starc,A Zampa,J Hazlewood",
  ].map((s) => s.split(","));
export const bucket = (n: number) =>
  n <= 5 ? "0-5" : n <= 10 ? "6-10" : "11+";
export const points = (a: string, b: string) =>
  [10, 3, 0][
    Math.abs(
      ["0-5", "6-10", "11+"].indexOf(a) - ["0-5", "6-10", "11+"].indexOf(b),
    )
  ];
export function fresh(round = 1, first: Score | null = null): Score {
  return {
    round,
    first,
    innings: first ? 2 : 1,
    runs: 0,
    wickets: 0,
    legal: 0,
    overRuns: 0,
    started: false,
    pair: [0, 1],
    bat: names[first ? 1 : 0].map((name) => ({
      name,
      runs: 0,
      balls: 0,
      out: false,
    })),
    bowling: {},
    recent: [],
    extras: 0,
    rate: 0,
    overs: "0.0",
  };
}
export function next(s: Score) {
  if (s.done) return s.first ? fresh(s.round + 1) : fresh(s.round, s);
  return s;
}
export function target(s: Score) {
  let n = next(s),
    over = Math.floor(n.legal / 6) + 1 + Number(n.started);
  return over > 20 ? null : { round: n.round, innings: n.innings, over };
}
export function deliver(prev: Score, seq: number, outcome?: string) {
  let s = structuredClone(next(prev)),
    over = Math.floor(s.legal / 6) + 1;
  let striker = s.bat[s.pair[0]],
    bowler = names[2 - s.innings][10 - ((over - 1) % 5)];
  let stats = (s.bowling[bowler] ??= { runs: 0, balls: 0, wickets: 0 });
  let options = [
    "0",
    "0",
    "0",
    "0",
    "1",
    "1",
    "1",
    "1",
    "1",
    "2",
    "2",
    "3",
    "4",
    "4",
    "6",
    "Wd",
    "Nb",
    s.free ? "1" : "W",
  ];
  let code = outcome ?? options[Math.floor(Math.random() * options.length)],
    legal = !["Wd", "Nb"].includes(code),
    runs = legal ? Number(code) || 0 : 1;
  if (!s.started) s.recent = [];
  s.started = true;
  s.recent.push(code);
  s.runs += runs;
  s.overRuns += runs;
  stats.runs += runs;
  if (legal) {
    s.legal++;
    stats.balls++;
    striker.balls++;
    striker.runs += runs;
    s.free = false;
    if (code === "W") {
      striker.out = true;
      stats.wickets++;
      s.wickets++;
      s.pair[0] = s.wickets + 1;
    }
    if (runs % 2) s.pair.reverse();
  } else {
    s.extras++;
    if (code === "Nb") s.free = true;
  }
  s.overs = Math.floor(s.legal / 6) + "." + (s.legal % 6);
  s.rate = +((s.runs * 6) / (s.legal || 1)).toFixed(2);
  if (!s.legal) s.rate = 0;
  let overRuns = s.overRuns,
    complete = legal && s.legal % 6 === 0;
  if (complete) {
    s.started = false;
    s.overRuns = 0;
    s.pair.reverse();
  }
  s.done =
    s.legal === 120 || s.wickets === 10 || !!(s.first && s.runs > s.first.runs);
  let label =
    code === "W"
      ? "bowled!"
      : code === "Wd"
        ? "wide"
        : code === "Nb"
          ? "no ball"
          : runs === 0
            ? "dot ball"
            : runs === 4
              ? "FOUR!"
              : runs === 6
                ? "SIX!"
                : runs + " run" + (runs === 1 ? "" : "s");
  return {
    type: "ball",
    matchId: "demo",
    seq,
    round: s.round,
    innings: s.innings,
    over,
    ball: s.overs,
    code,
    legal,
    runs,
    wicket: code === "W",
    batter: striker.name,
    bowler,
    overRuns,
    complete,
    score: s,
    prediction: target(s),
    commentary: bowler + " to " + striker.name + " — " + label,
    at: Date.now(),
  };
}
