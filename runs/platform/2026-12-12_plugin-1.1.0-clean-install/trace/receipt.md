# copperline-route receipt

Calls: 10 (sub-tasks: 0), switches: 1, compactions: 0, errors: 0

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 9 | 11128 | 14784 | 0 | 1106 | $0.000463 |
| google/gemini-3.5-flash-lite | 1 | 2841 | 0 | 0 | 1 | $0.000855 |

Reference cost: $0.001318 (cached input $0.000074, uncached input $0.001130, output $0.000113). Actual spend: $0 (free tiers).
Cache hit rate: 51.4%. Median call latency: 2514 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.007402 (same reported tokens priced at the pinned model; a pinned run would take a different path).
