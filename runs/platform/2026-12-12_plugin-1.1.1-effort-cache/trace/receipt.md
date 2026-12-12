# copperline-route receipt

Calls: 12 (sub-tasks: 0), switches: 2, compactions: 0, errors: 0

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 2 | 27504 | 0 | 0 | 194 | $0.000707 |
| google/gemini-3.5-flash-lite | 10 | 75019 | 179356 | 0 | 220 | $0.028436 |

Reference cost: $0.029143 (cached input $0.005381, uncached input $0.023193, output $0.000569). Actual spend: $0 (free tiers).
Cache hit rate: 63.6%. Median call latency: 2892 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.037173 (same reported tokens priced at the pinned model; a pinned run would take a different path).
