// One-time, read-only importer. Never imported by the running service.
import { DatabaseSync } from "node:sqlite";
import { tx, one, run } from "./db.js";
const source = process.argv[2];
if (!source) throw Error("Pass the path to the old match.sqlite");
const legacy = new DatabaseSync(source, { readOnly: true });
const columns = {
  users: "id,email,name,hash,role",
  balls: "seq,data,at",
  picks: "uid,round,innings,over_no,bucket,points",
  chat: "id,uid,text,at",
  summaries: "seq,data",
};
await tx(async () => {
  for (const [table, fields] of Object.entries(columns)) {
    if (await one("SELECT 1 FROM " + table + " LIMIT 1"))
      throw Error("Use a fresh database. Found existing " + table);
    const keys = fields.split(",");
    for (const row of legacy.prepare("SELECT * FROM " + table).iterate()) {
      const values = keys.map((k) => row[k === "over_no" ? "over" : k]);
      await run(
        "INSERT INTO " +
          table +
          " (" +
          fields +
          ") VALUES (" +
          keys.map(() => "?").join(",") +
          ")",
        ...values,
      );
    }
  }
  for (const table of ["users", "chat"])
    await run(
      "SELECT setval(pg_get_serial_sequence('" +
        table +
        "','id'),coalesce(max(id),1),count(*)>0) FROM " +
        table,
    );
});
legacy.close();
console.log(
  "Imported users, balls, predictions, chat and summaries. Sign in again.",
);
process.exit(0);
