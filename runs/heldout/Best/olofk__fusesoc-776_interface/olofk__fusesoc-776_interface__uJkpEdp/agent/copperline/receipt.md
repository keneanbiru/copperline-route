# copperline-route receipt

Calls: 56 (sub-tasks: 0), switches: 7, compactions: 0, errors: 2

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 27 | 101604 | 916608 | 0 | 6955 | $0.007819 |
| google/gemini-3.5-flash-lite | 29 | 199161 | 843275 | 0 | 17297 | $0.128289 |

Reference cost: $0.136108 (cached input $0.029881, uncached input $0.062288, output $0.043938). Actual spend: $0 (free tiers).
Cache hit rate: 85.4%. Median call latency: 5906.5 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.203656 (same reported tokens priced at the pinned model; a pinned run would take a different path).
