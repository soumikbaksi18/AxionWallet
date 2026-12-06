# Optional LiteLLM gateway

Run a LiteLLM proxy with `litellm.example.yaml`, a supported Postgres database for virtual keys and budgets, and an HTTPS hostname. Set the provider-qualified model IDs in `AXION_GEMINI_MODEL` and `AXION_CLAUDE_MODEL` and keep provider credentials in the gateway's secret store.

Create a dedicated virtual key which can call only `axion-primary`, with a small daily dollar budget and request/token limits suitable for the demo. Axion never needs the gateway admin key. Set `LLM_PROVIDER=litellm`, `LLM_MODEL=axion-primary`, `LITELLM_BASE_URL=https://your-gateway.example/v1` and `LITELLM_VIRTUAL_KEY` in the backend environment. Omit these gateway settings to keep the direct provider path.

The proxy makes at most one provider failover per request. Axion disables application-level retries for the gateway and gives the initial request and any schema repair one shared 12-second deadline. It omits the temperature field for gateway and direct Anthropic requests. The schema and backtest gate still decide whether a plan is usable. The configured route label identifies the gateway request. To claim a specific served provider, pair the request with an audited gateway trace.

Before enabling this in production, validate a real plan from both routes, a rate-limit or timeout failover, malformed successful output and budget exhaustion. Record served deployment, valid-plan rate, p95 latency and cost per accepted plan without raw prompt text. A provider credential and an existing HTTPS gateway are required for the live part of this check.

[Provider failover](https://docs.litellm.ai/docs/proxy/reliability) · [Virtual-key budgets](https://docs.litellm.ai/docs/proxy/budgets) · [RouterBench](https://arxiv.org/abs/2403.12031)
