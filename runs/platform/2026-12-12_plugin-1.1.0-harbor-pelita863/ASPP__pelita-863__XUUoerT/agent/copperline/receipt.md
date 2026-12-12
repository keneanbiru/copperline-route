# copperline-route receipt

Calls: 46 (sub-tasks: 0), switches: 4, compactions: 0, errors: 1

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 31 | 53293 | 413952 | 0 | 7490 | $0.004151 |
| google/gemini-3.5-flash-lite | 15 | 78668 | 208452 | 0 | 2363 | $0.035761 |

Reference cost: $0.039913 (cached input $0.008323, uncached input $0.024933, output $0.006657). Actual spend: $0 (free tiers).
Cache hit rate: 82.5%. Median call latency: 3049.5 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.082893 (same reported tokens priced at the pinned model; a pinned run would take a different path).
