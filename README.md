# dsh-omnara

DeepSeek Harness (`dsh`) Cordis plugin bundle wrapping `@omnara/sdk` for authenticated, permission-gated, streaming management of Omnara agents.

**Status:** Design & batched implementation plan ready — implementation not yet started.

- Design spec: [`docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`](docs/superpowers/specs/2026-12-24-dsh-omnara-design.md)
- Batched TDD plan: [`docs/superpowers/plans/2026-12-24-dsh-omnara.md`](docs/superpowers/plans/2026-12-24-dsh-omnara.md)

## Quick Overview
- **Auth:** per-operation `ctx.credentials` (`OMNARA_TOKEN`) + built-in `@omnara/sdk` RFC 8628 OAuth Device Login (`client_id: "omnara-cli"`), zero secret leakage to model outputs.
- **Permissions:** `tools/pre-execute` gate (`ask-mutating` default; missing approval support fails closed to deny).
- **Communication:** hybrid durable SSE `StreamHub` (`openAgentEventStream` with `Last-Event-ID` reconnect) + bounded `omnara_wait_for_update` / `omnara_read_timeline` tools.
- **Zero-code alternative:** simple interactive clients can attach `https://app.omnara.com/mcp` directly if Cordis-native permission gating and the persistent SSE hub are not needed.
