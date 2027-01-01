# Answer Metrics

Shows exact per-answer generation metrics right beside the answer timestamp (`copy · quote · thread · 22:43 · 62.4 tok/s  TTFT 1.2s  缓存 84%  输入 2.0M / 输出 6.0k`).

- **Speed (`tok/s`)**: final request `usage.output / (durationMs / 1000)` when `durationMs >= 1s` and `output > 0`.
- **TTFT**: live-observed time from request start (seen empty in `pi.live.generation`) to first streamed content token, persisted locally in `localStorage` (`zzk.answer-metrics.ttft.v1`, 400-entry ring buffer). Historical answers watched only after completion omit TTFT rather than inventing one.
- **Cache hit rate & In/Out**: aggregated across all assistant requests in that turn (`cacheRead / (input + cacheRead + cacheWrite)`), with full exact breakdown (read / write / uncached / reasoning / call count / cost) in the hover tooltip.
- **Layering**: plugs into `ultimate.threads`'s `AnswerFoot` layer coordinator (`packages/pi-threads/shared/answer-foot.tsx`) with zero conflicts.
