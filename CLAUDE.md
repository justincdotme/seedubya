# seedubya

A small web app for exchanging Morse code (CW) between two people. Mailbox mode plays typed messages back as Morse audio. Real-time mode lets two operators key live to each other.

## Stack

- Cloudflare Workers with static assets, written in TypeScript.
- One SQLite-backed Durable Object class, `Station`, serves both modes. It stores mailbox messages in its SQLite storage and hosts the real-time room over WebSockets with the Hibernation API.
- Frontend is plain TypeScript, HTML and CSS. No UI framework.
- Cloudflare Access sits in front of the whole app and handles login. The Worker verifies the `Cf-Access-Jwt-Assertion` header on every request and WebSocket upgrade, then checks the email against an allowlist. The app has no login code.
- Tests use Vitest, with `@cloudflare/vitest-pool-workers` for Durable Object and WebSocket tests.
- The app must run on the Workers Free plan. Do not use anything that needs Workers Paid or another paid product.
- Dependencies are limited to Wrangler, TypeScript, Vite, Vitest, the Workers Vitest pool and one JOSE library. Ask before adding anything else.

## The `.env` rule

- All secrets and deployment-specific config live in `.env`, which is never committed.
- Do not create, open or edit `.env` or any `.env.*` file. The one exception is `.env.example`.
- `.env.example` is tracked and lists every variable the app needs, each with a placeholder value and a one-line comment. When the app needs a new variable, add it there and tell the maintainer to set the real value.
- Do not use `.dev.vars`. When one exists, Wrangler ignores `.env`.
- `wrangler.jsonc` holds no routes, custom domains, account IDs or other deployment-specific values.

## No personal information

This repository is public. Nothing personally identifying goes into a tracked file or a commit message:

- No hostnames, FQDNs, domains or IP addresses.
- No email addresses, real names or callsigns.
- No Cloudflare account or zone IDs, Access team names or AUD tags.

Use obvious placeholders such as `example.com`, `you@example.com` and `<team>` in docs, examples and tests. The only exception is the copyright line in `LICENSE`.

Review the staged diff for identifying values before every commit. Unstage anything that slips in and report it.

## Issue tracking

Issues are tracked in YouTrack project `CW`. GitHub issues are not used.
