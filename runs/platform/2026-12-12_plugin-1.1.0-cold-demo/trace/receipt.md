# copperline-route receipt

Calls: 6 (sub-tasks: 0), switches: 1, compactions: 0, errors: 0

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| google/gemini-3.5-flash-lite | 2 | 3513 | 0 | 0 | 186 | $0.001519 |
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 4 | 5546 | 6336 | 0 | 1153 | $0.000286 |

Reference cost: $0.001805 (cached input $0.000032, uncached input $0.001193, output $0.000580). Actual spend: $0 (free tiers).
Cache hit rate: 41.2%. Median call latency: 1987 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.006255 (same reported tokens priced at the pinned model; a pinned run would take a different path).
