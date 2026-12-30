# Telemetry and OpenTelemetry export

This fork has no telemetry. Upstream's usage events, error and crash reports, T3 Connect connection traces and agent feedback reports are removed from the server, web, desktop and mobile apps, so there is nothing to turn off.

T3 Code still contacts the services that features you use need, such as your agent providers and update checks.

## Data that stays on your machine

- The server writes logs and traces to its data directory. See [Maintenance, power, and diagnostics](./diagnostics.md).
- The mobile app keeps startup crashes from the last 7 days. **Copy crash report** in **Settings → About T3 Code → Diagnostics** copies them for you to share. Read the report before you share it.

## Agent CLIs

Agents such as Claude Code and Codex can send telemetry of their own. T3 Code passes `DO_NOT_TRACK` from your login shell to the agents it starts. For agents that ignore it, see their documentation.

## Agent activity for mobile notifications

If you use T3 Connect, **Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./remote-access.md#mobile-notifications). Turn it off on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is off until you set an endpoint.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
