# copperline-route receipt

Calls: 61 (sub-tasks: 0), switches: 18, compactions: 0, errors: 7

| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |
|---|---|---|---|---|---|---|
| nvidia/nvidia/nemotron-3.5-lightning-30b-a3b | 30 | 120928 | 1668480 | 0 | 23267 | $0.013692 |
| google/gemini-3.5-flash-lite | 31 | 260086 | 1334908 | 0 | 10476 | $0.144263 |

Reference cost: $0.157955 (cached input $0.048390, uncached input $0.081049, output $0.028517). Actual spend: $0 (free tiers).
Cache hit rate: 88.7%. Median call latency: 8174 ms (target 30 s: met).
Estimated cost if pinned to google/gemini-3.5-flash-lite: $0.288763 (same reported tokens priced at the pinned model; a pinned run would take a different path).
