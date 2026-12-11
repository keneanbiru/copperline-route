# copperline-route receipt

Calls: 28 (sub-tasks: 0), switches: 3, compactions: 0, errors: 0

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 12 | 25977 | 78144 | 0 | 2541 | $0.001294 |
| google/gemini-3.5-flash-lite | 16 | 70865 | 200485 | 0 | 2772 | $0.034204 |

Reference cost: $0.035498 (cached input $0.006405, uncached input $0.021909, output $0.007184). Actual spend: $0 (free tiers).
Cache hit rate: 74.2%. Median call latency: 3799.5 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.050694 (same reported tokens priced at the pinned model; a pinned run would take a different path).
