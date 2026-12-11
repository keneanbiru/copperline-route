# copperline-route receipt

Calls: 7 (sub-tasks: 0), switches: 1, compactions: 0, errors: 1

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 1 | 0 | 0 | 0 | 0 | $0.000000 |
| openrouter/nvidia/nemotron-3.5-lightning:free | 6 | 6288 | 10560 | 0 | 1081 | $0.000318 |

Reference cost: $0.000318 (cached input $0.000053, uncached input $0.000157, output $0.000108). Actual spend: $0 (free tiers).
Cache hit rate: 62.7%. Median call latency: 1792 ms.
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.004906 (same reported tokens priced at the pinned model; a pinned run would take a different path).
