# Benchmark: natural-language search, local vs hosted

Measured 2026-12-21 20:32 UTC on 12th Gen Intel(R) Core(TM) i5-1235U (12 threads, 16 GB RAM, no GPU), 20 fixed queries (`api/src/scripts/benchmark.ts`).
Embeddings are local (Xenova/all-MiniLM-L6-v2) in every run, so only the chat model differs.

| Provider | Model | Valid JSON, first try | Fell back | Category | Listing type | Min price | Max price | All 4 filters right | Expected item in top 3 | Latency p50 | Latency p90 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| local | qwen2.5-1.5b-instruct | 20/20 (100%) | 0 | 16/20 (80%) | 18/20 (90%) | 17/20 (85%) | 19/20 (95%) | 12/20 (60%) | 20/20 (100%) | 2.7 s | 4.5 s |
| gemini | gemini-2.5-flash | 17/20 (85%) | 3 | 16/20 (80%) | 20/20 (100%) | 20/20 (100%) | 19/20 (95%) | 16/20 (80%) | 20/20 (100%) | 2.0 s | 5.0 s |

Latency is the whole `/search/smart` pipeline (model call + query embedding + pgvector ranking).
All four filter columns score the model's raw answer, before the app's checks. The app then drops a category the embedding index disagrees with and a price that isn't written in the query, and takes the listing type from the query's words. That is why "top 3" can be right when a filter was wrong.
The listing-type check was added after an earlier run, where the local model's "fixed" for "old coins to bid on" (one of these 20 queries) put the expected auction outside the top 3. So the local model's 20/20 in top 3 counts a fix written for a query in this set; the run before it had 19/20.

## Misses: local (qwen2.5-1.5b-instruct)

- "running shoes under 5000" → {"keywords":"running shoes","category":"furniture","listingType":"any","minPrice":null,"maxPrice":5000}
- "gift for a coffee lover" → {"keywords":"coffee gift","category":"fashion","listingType":"any","minPrice":null,"maxPrice":null}
- "cricket bat below 15k" → {"keywords":"cricket bat","category":"sports","listingType":"any","minPrice":15000,"maxPrice":null}
- "old coins to bid on" → {"keywords":"old coins","category":"collectibles","listingType":"fixed","minPrice":null,"maxPrice":null}
- "warm winter coat" → {"keywords":"warm winter coat","category":"furniture","listingType":"any","minPrice":null,"maxPrice":null}
- "smartwatch with gps under 20k" → {"keywords":"smartwatch with gps","category":"furniture","listingType":"any","minPrice":50000,"maxPrice":20000}
- "retro toys for collectors" → {"keywords":"retro toys","category":"collectibles","listingType":"auction","minPrice":null,"maxPrice":null}
- "laptop auction under 40k" → {"keywords":"laptop","category":"electronics","listingType":"auction","minPrice":0,"maxPrice":40000}

## Misses: gemini (gemini-2.5-flash)

- "running shoes under 5000" → {"keywords":"running shoes","category":"sports","listingType":"any","minPrice":null,"maxPrice":5000}
- "mechanical keyboard for programming" → fell back to keyword search (HTTP 503: { "error": { "code": 503, "message": "This model is currently experiencing high demand. Spikes in demand are usually temporary. Pl)
- "smartwatch with gps under 20k" → fell back to keyword search (HTTP 503: { "error": { "code": 503, "message": "This model is currently experiencing high demand. Spikes in demand are usually temporary. Pl)
- "lamp for my study desk" → fell back to keyword search (This operation was aborted)
