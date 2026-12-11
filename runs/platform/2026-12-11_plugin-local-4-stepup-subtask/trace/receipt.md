# copperline-route receipt

Calls: 8 (sub-tasks: 1), switches: 3, compactions: 0, errors: 0

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 4 | 5178 | 2112 | 0 | 985 | $0.000239 |
| google/gemini-3.5-flash-lite | 4 | 10568 | 0 | 0 | 517 | $0.004463 |

Reference cost: $0.004701 (cached input $0.000011, uncached input $0.003300, output $0.001391). Actual spend: $0 (free tiers).
Cache hit rate: 11.8%. Median call latency: 2658.5 ms.
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.008542 (same reported tokens priced at the pinned model; a pinned run would take a different path).
