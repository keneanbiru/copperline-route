// Drives Pi in RPC mode: work, compact, work again. Shows what the plugin does at a real compaction.
// Usage (inside the container): node compaction-test.mjs <pi cli.js> <extension path>
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const [cli, ext] = process.argv.slice(2);
const pi = spawn(process.execPath, [cli, "--mode", "rpc", "--extension", ext, "--model", "copperline/auto"], { stdio: ["pipe", "pipe", "inherit"] });
const waiting = [];
createInterface({ input: pi.stdout }).on("line", (l) => {
  console.log(l);
  let m; try { m = JSON.parse(l); } catch { return; }
  for (const w of [...waiting]) if (w.test(m)) { waiting.splice(waiting.indexOf(w), 1); w.done(m); }
});
const until = (test) => new Promise((done) => waiting.push({ test, done }));
const send = (o) => pi.stdin.write(JSON.stringify(o) + "\n");
async function prompt(message) { const end = until((m) => m.type === "agent_end"); send({ type: "prompt", message }); await end; await new Promise((r) => setTimeout(r, 1500)); }
await prompt("Read data1.txt and data2.txt fully with the read tool, one at a time. Then say which has the larger last value.");
await prompt("Now read data3.txt and data4.txt the same way and compare them.");
const done = until((m) => m.type === "response" && m.command === "compact");
send({ type: "compact", id: "c1" });
await done;
await prompt("In one sentence: which of the four files has the largest last value?");
pi.stdin.end(); setTimeout(() => pi.kill(), 3000);
