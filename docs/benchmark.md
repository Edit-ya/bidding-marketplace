# Benchmark: natural-language search, local vs hosted

Measured 2026-12-22 06:52 UTC on 12th Gen Intel(R) Core(TM) i5-1235U (12 threads, 16 GB RAM, no GPU), 20 fixed queries (`api/src/scripts/benchmark.ts`).
Embeddings are local (Xenova/all-MiniLM-L6-v2) in every run, so only the chat model differs.

| Provider | Model | Valid JSON, first try | Fell back | Category | Listing type | Min price | Max price | All 4 filters right | Expected item in top 3 | Latency p50 | Latency p90 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| local | qwen2.5-1.5b-instruct | 18/20 (90%) | 2 | 15/20 (75%) | 18/20 (90%) | 17/20 (85%) | 19/20 (95%) | 10/20 (50%) | 20/20 (100%) | 4.5 s | 8.0 s |
| gemini | gemini-3.5-flash-lite | 14/20 (70%) | 6 | 15/20 (75%) | 19/20 (95%) | 19/20 (95%) | 17/20 (85%) | 15/20 (75%) | 20/20 (100%) | 6.4 s | 8.0 s |

Latency is the whole `/search/smart` pipeline (model call + query embedding + pgvector ranking).
All four filter columns score the model's raw answer, before the app's checks. The app then drops a category the embedding index disagrees with and a price that isn't written in the query, takes the listing type from the query's words, and turns a single amount into one bound on the side the words say ("under" = max). That is why "top 3" can be right when a filter was wrong.
Two of those checks were written after a query in this set failed: the listing-type check after "old coins to bid on" came back "fixed" (top 3 was 19/20 before it), and the one-amount rule after "red leather sofa under 50k" came back with min and max both 50000. The prompt's worked examples are not benchmark queries.

## Misses: local (qwen2.5-1.5b-instruct)

- "red leather sofa under 50k" → {"keywords":"red leather sofa","category":"furniture","listingType":"any","minPrice":50000,"maxPrice":50000}
- "noise cancelling headphones" → {"keywords":"noise cancelling headphones","category":"electronics","listingType":"auction","minPrice":null,"maxPrice":null}
- "running shoes under 5000" → {"keywords":"running shoes","category":"furniture","listingType":"any","minPrice":null,"maxPrice":5000}
- "gift for a coffee lover" → {"keywords":"coffee","category":"furniture","listingType":"any","minPrice":null,"maxPrice":null}
- "cricket bat below 15k" → {"keywords":"cricket bat","category":"sports","listingType":"any","minPrice":5000,"maxPrice":15000}
- "mechanical keyboard for programming" → {"keywords":"mechanical keyboard for programming","category":"electronics","listingType":"auction","minPrice":null,"maxPrice":null}
- "warm winter coat" → {"keywords":"warm winter coat","category":"furniture","listingType":"any","minPrice":null,"maxPrice":null}
- "smartwatch with gps under 20k" → fell back to keyword search (This operation was aborted)
- "silk saree for a wedding" → fell back to keyword search (This operation was aborted)
- "laptop auction under 40k" → {"keywords":"laptop","category":"electronics","listingType":"auction","minPrice":0,"maxPrice":40000}

## Misses: gemini (gemini-3.5-flash-lite)

- "running shoes under 5000" → fell back to keyword search (This operation was aborted)
- "cricket bat below 15k" → fell back to keyword search (This operation was aborted)
- "old coins to bid on" → fell back to keyword search (This operation was aborted)
- "warm winter coat" → fell back to keyword search (This operation was aborted)
- "home gym equipment between 2000 and 15000" → fell back to keyword search (This operation was aborted)
