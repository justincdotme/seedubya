# seedubya

A small web app for exchanging Morse code (CW) among a few people. The inbox plays messages back as Morse audio. The live room lets everyone connected key to each other in real time.

## Stack

- Cloudflare Workers with static assets, written in TypeScript.
- One SQLite-backed Durable Object class, `Station`, holds the users and messages tables and hosts the live room over WebSockets with the Hibernation API.
- The client is plain TypeScript, HTML and CSS, built with Vite. No UI framework.
- Cloudflare Access sits in front of the whole app and handles login. The Worker verifies the Access token on every request and WebSocket upgrade, then looks the email up in the Station's users table. The app has no login code and no way to skip that check, in any environment. Local development uses a stand-in for Access that runs only on the developer's machine.
- Tests use Vitest, with `@cloudflare/vitest-plugin` for Durable Object and WebSocket tests.
- The app must run on the Workers Free plan. Do not use anything that needs Workers Paid or another paid product.
- A message ends when the operator sends the `<SK>` prosign. There is no Send button.

## Dependencies

- Dev dependencies are `wrangler`, `typescript`, `vite`, `vitest` and `@cloudflare/vitest-plugin`, plus the local `node-domexception` stub in `vendor/`, which an `overrides` entry swaps in for the deprecated package Wrangler pulls in. Runtime dependencies are `jose` and `@floating-ui/dom`. Ask before adding anything else.
- No package version is installed until it has been published for 72 hours. `.npmrc` enforces this with `min-release-age=3`. Never bypass it without the maintainer approving that one install.
- Packages may not run install scripts unless they are allowed in `allowScripts` in `package.json`. `.npmrc` sets `strict-allow-scripts=true`, so a new package with an install script fails the install until it is listed as allowed or denied. Ask before adding a name.

## The `.env` rule

- All secrets and deployment-specific config live in `.env` for local development and `.env.production` for deploys. Neither is ever committed.
- Do not create, open or edit `.env` or any `.env.*` file. The one exception is `.env.example`.
- `.env.example` is tracked and lists every variable the app needs, each with a placeholder value and a one-line comment. When the app needs a new variable, add it there and tell the maintainer to set the real value.
- Do not use `.dev.vars`. When one exists, Wrangler ignores `.env`.
- `wrangler.jsonc` holds no routes, custom domains, account IDs or other deployment-specific values.
- Never run `wrangler login`, `wrangler deploy` or `wrangler secret`. The maintainer runs those.

## No personal information

This repository is public. Nothing personally identifying goes into a tracked file or a commit message:

- No hostnames, FQDNs, domains or IP addresses.
- No email addresses, real names or callsigns.
- No Cloudflare account or zone IDs, Access team names or AUD tags.

Use obvious placeholders such as `example.com`, `you@example.com`, `N0CALL` and `<team>` in docs, examples and tests. The only exception is the copyright line in `LICENSE`.

Review the staged diff for identifying values before every commit. Unstage anything that slips in and report it.

## Issue tracking

Issues are tracked in YouTrack project `CW`. GitHub issues are not used.
