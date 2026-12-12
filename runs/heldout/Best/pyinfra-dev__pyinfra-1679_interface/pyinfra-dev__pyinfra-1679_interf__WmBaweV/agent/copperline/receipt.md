# copperline-route receipt

Calls: 46 (sub-tasks: 0), switches: 5, compactions: 0, errors: 1

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 23 | 66998 | 563904 | 0 | 7765 | $0.005271 |
| google/gemini-3.5-flash-lite | 23 | 148439 | 570815 | 0 | 29134 | $0.134491 |

Reference cost: $0.139762 (cached input $0.019944, uncached input $0.046207, output $0.073611). Actual spend: $0 (free tiers).
Cache hit rate: 84.0%. Median call latency: 5460 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.190920 (same reported tokens priced at the pinned model; a pinned run would take a different path).
