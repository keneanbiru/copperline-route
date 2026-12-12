# copperline-route receipt

Calls: 47 (sub-tasks: 0), switches: 4, compactions: 0, errors: 1

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 29 | 129717 | 1034880 | 0 | 8612 | $0.009279 |
| google/gemini-3.5-flash-lite | 18 | 192476 | 427623 | 0 | 831 | $0.072649 |

Reference cost: $0.081928 (cached input $0.018003, uncached input $0.060986, output $0.002939). Actual spend: $0 (free tiers).
Cache hit rate: 81.9%. Median call latency: 4679 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.164140 (same reported tokens priced at the pinned model; a pinned run would take a different path).
