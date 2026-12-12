import { test } from "node:test";
import assert from "node:assert/strict";
import { explainDecision } from "../src/explain.ts";

test("/route why explains a switch in sentences, with the engine's reason and both estimates", () => {
  const t = explainDecision({
    level: "call", call: 13, from: "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b", to: "google/gemini-3.5-flash-lite", thinking: "medium", switched: true,
    engine: { engine: "rules", move: 1, why: ["12 calls without a successful edit (>= 12)"], confidence: 0.5 }, policyRules: [],
    estimate: { stayNextUsd: 0.00015, switchNextUsd: 0.00573, fromCache: "warm" },
  });
  assert.match(t, /moved from Nemotron \(cheap\) to Gemini \(strong\)/);
  assert.match(t, /advised: move up \(12 calls without a successful edit/);
  assert.match(t, /\$0\.00015 if we had stayed \(cache warm\), \$0\.00573 after the switch/);
  assert.doesNotMatch(t, /[{}"]/);
});
