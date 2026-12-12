// Turns a decision record into sentences an engineer can read (used by /route why).
const NAMES: [RegExp, string][] = [
  [/gemini/, "Gemini (strong)"],
  [/^openrouter.*nemotron/, "Nemotron (cheap, on OpenRouter)"],
  [/nemotron/, "Nemotron (cheap)"],
];
const name = (m: string) => NAMES.find(([re]) => re.test(m))?.[1] ?? m;
const usd = (x: number) => `$${x.toFixed(5)}`;

export interface DecisionView {
  level?: string;
  call?: number;
  kind?: string;
  from?: string | null;
  to: string;
  thinking: string;
  switched?: boolean;
  effortChange?: boolean;
  engine?: { engine: string; move: number; why: string[]; confidence?: number } | null;
  policyRules: string[];
  estimate?: { stayNextUsd?: number | null; switchNextUsd?: number; fromCache?: string } | null;
}

export function explainDecision(d: DecisionView): string {
  if (d.level === "subtask")
    return `Sub-task (${d.kind}): ran on ${name(d.to)}, ${d.thinking} effort, in a fresh context. Rule: ${d.policyRules.join("; ")}.`;
  const s: string[] = [];
  if (d.switched && d.from) s.push(`Call ${d.call}: moved from ${name(d.from)} to ${name(d.to)}, ${d.thinking} effort.`);
  else if (d.effortChange) s.push(`Call ${d.call}: stayed on ${name(d.to)} but changed the thinking effort to ${d.thinking}.`);
  else s.push(`Call ${d.call}: ${d.from ? "stayed on" : "started on"} ${name(d.to)}, ${d.thinking} effort.`);
  if (d.engine) {
    const advice = d.engine.move > 0 ? "move up" : d.engine.move < 0 ? "move down" : "stay";
    const conf = d.engine.confidence === undefined ? "" : `, confidence ${d.engine.confidence.toFixed(2)}`;
    s.push(`The ${d.engine.engine} engine advised: ${advice} (${d.engine.why.join(", ")}${conf}).`);
  }
  s.push(d.policyRules.length ? `Policy rules that applied: ${d.policyRules.join("; ")}.` : "No policy rule changed that advice.");
  const e = d.estimate;
  if (d.switched && e && e.stayNextUsd != null && e.switchNextUsd != null)
    s.push(`Estimated cost of this call: ${usd(e.stayNextUsd)} if we had stayed (cache ${e.fromCache}), ${usd(e.switchNextUsd)} after the switch.`);
  else if (e?.switchNextUsd != null) s.push(`Estimated cost of this call: ${usd(e.switchNextUsd)}.`);
  return s.join(" ");
}
