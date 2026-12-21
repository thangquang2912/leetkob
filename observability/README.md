# LeeTKOB Observability (Grafana Cloud + Alloy)

Manual OpenTelemetry tracing/metrics and structured `pino` JSON logging without auto-instrumentation.

## Local & CI behavior

- When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, neither `leetkob-api` nor `leetkob-worker` opens any network exporter or background timer.
- Logs never include `GEMINI_API_KEY`, `Authorization` headers, passwords, source code, prompts, usernames, or raw provider HTTP error messages (`src/observability/logger.ts`).

## Production VM setup (after deploying PR B)

1. Create a Grafana Cloud Free stack (14-day retention for logs and traces).
2. Create a Grafana Alloy API token with metrics/logs/traces write permissions only.
3. Install Grafana Alloy on Ubuntu 24.04 following the official Grafana Alloy APT guide, then place:
   - `observability/alloy/config.alloy` at `/etc/alloy/config.alloy`
   - `/etc/alloy/alloy.env` (mode `0600`, copied from `observability/alloy/alloy.env.example`) filled with your real Grafana Cloud endpoints and token.
   - Add `EnvironmentFile=/etc/alloy/alloy.env` to Alloy's systemd override (`sudo systemctl edit alloy`) and add the `alloy` user to the `systemd-journal` group (`sudo usermod -aG systemd-journal alloy`).
4. Set in `/etc/leetkob/api.env`:
   ```env
   LAB_COST_CAP_USD=1
   OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
   ```
   and in `/etc/leetkob/worker.env`:
   ```env
   OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
   ```
5. Restart services:
   ```bash
   sudo systemctl restart alloy leetkob-api leetkob-worker
   ```

## Dashboards (`observability/dashboards/`)

Export both dashboard JSON files here after building them in Grafana Cloud:

1. **Overview**:
   - Request rate & error rate (`http_server_requests_total`)
   - Queue depth (`queue_depth`) & oldest queued job age (`queue_oldest_job_age_seconds`)
   - Sandbox judge duration (`sandbox_judge_duration_seconds_bucket`)
   - End-to-end submit → judge result duration (`submission_end_to_end_duration_seconds_bucket`, includes `le="60"`)
   - Model calls count/errors/timeouts (`model_calls_total`) & latency (`model_call_duration_seconds_bucket`)
   - `unsure` share (`verdict_total`)
   - Lab model spend vs cap (`lab_model_cost_usd` vs `lab_model_cost_cap_usd`)
2. **Submission lookup** (required because the Grafana Viewer role cannot open Explore by default):
   - Text variable: `submission_id`
   - Logs panel query (Loki):
     ```logql
     {service_name=~"leetkob-.*"} | json | submissionId="$submission_id"
     ```
   - Traces panel query (Tempo / TraceQL):
     ```traceql
     { span.submission.id = "$submission_id" }
     ```

## SLO & Alerts (`observability/alerts/`)

- **SLO:** 95% of submissions reach a final judge result within 60 seconds (rolling 1-hour window). Failed jobs (`outcome="error"`) count in the denominator (total submissions) and do **not** count as meeting the 60-second target:
  ```promql
  (sum(increase(submission_end_to_end_duration_seconds_bucket{le="60", outcome!="error"}[1h])) or vector(0))
  /
  sum(increase(submission_end_to_end_duration_seconds_count[1h]))
  ```
- **Alert 1:** share of submissions finished within 60s drops below 95% with at least 10 submissions in the window (`sum(increase(submission_end_to_end_duration_seconds_count[1h])) >= 10`, using the query above so `outcome="error"` counts against the SLO).
- **Alert 2:** oldest queued job age stays above 60 seconds for 1 minute (`max(queue_oldest_job_age_seconds) > 60` for `1m`).
- Route notifications to the team Discord/email channel, verify at least one real firing during Load test 1, and export the rules here.

## Secret-leak check before marking

Run these four Loki queries and confirm **0 results** for each:

- `marker-student1`
- `AIza`
- `Bearer`
- `#include`
