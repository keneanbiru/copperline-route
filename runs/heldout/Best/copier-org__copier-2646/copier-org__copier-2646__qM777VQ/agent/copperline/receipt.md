# copperline-route receipt

Calls: 61 (sub-tasks: 0), switches: 4, compactions: 0, errors: 1

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 12 | 24388 | 63360 | 0 | 1401 | $0.001067 |
| google/gemini-3.5-flash-lite | 49 | 214813 | 1134596 | 0 | 3368 | $0.106902 |

Reference cost: $0.107968 (cached input $0.034355, uncached input $0.065054, output $0.008560). Actual spend: $0 (free tiers).
Cache hit rate: 83.4%. Median call latency: 4877 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.119621 (same reported tokens priced at the pinned model; a pinned run would take a different path).
