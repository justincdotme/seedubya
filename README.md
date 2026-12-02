# seedubya

Send Morse code (CW) to a friend over the internet. Mailbox mode plays typed messages back as Morse audio with adjustable WPM and Farnsworth spacing; real-time mode lets two operators key live to each other. Runs on Cloudflare Workers and Durable Objects and fits in the free tier.

## Requirements and install

- Node 22.12 or later.
- npm 11.16 or later. The project's `.npmrc` enforces a dependency cooldown and an install-script policy that older npm ignores, and `engine-strict` makes older npm refuse to install.

Clone the repository, then in its folder:

```bash
npm ci
npm run check
```

No dependency install script runs; see [Dependency cooldown](#dependency-cooldown). `npm run check` generates the Worker types, type-checks everything, runs both test projects and builds the client into `dist/`. CI runs the same two commands on Node 24.

The `unit` test project runs in Node. The `workers` test project runs the Worker and the Durable Object in the Workers runtime from `wrangler.test.jsonc`, a copy of `wrangler.jsonc` without the required secrets list, and passes its own placeholder values as bindings. No test reads `.env`.

## Local development

Local development keeps the real authentication path. A fake Access script stands in front of the Worker, signs a token for each test email with a throwaway key, and serves that key at the certs URL the Worker checks. Nothing in the Worker or the client knows it is running locally.

1. Copy the example file and set the local values:

   ```bash
   cp .env.example .env
   ```

   In `.env`, set:

   ```ini
   APP_ORIGINS=http://localhost:8788,http://localhost:8789
   TEAM_DOMAIN=http://127.0.0.1:8788
   POLICY_AUD=local-dev
   ADMIN_EMAILS=you@example.com,dad@example.com
   ONLINE_TIMEOUT_MINUTES=10
   ROOM_HISTORY_MAX=200
   ```

   Do not create a `.dev.vars` file. When one exists, Wrangler ignores `.env`.

2. Start the three processes, each in its own terminal, in this order:

   ```bash
   npm run dev:client
   npm run dev:worker
   npm run dev:access -- you@example.com dad@example.com
   ```

   `dev:client` rebuilds the client into `dist/` on every change. `dev:worker` runs the Worker on `127.0.0.1:8787`. `dev:access` listens on one port per email, starting at 8788, and proxies to the Worker with a signed token for that email. It drops any token the browser sends, so the only token the Worker sees is the one it signed. The certs are served over plain `http` on port 8788, which is why the local `TEAM_DOMAIN` is `http://127.0.0.1:8788`.

3. Open the URLs `dev:access` prints: `http://localhost:8788` signs you in as `you@example.com` and `http://localhost:8789` as `dad@example.com`. Two tabs on two ports are two different people. Use `localhost` as printed, since `APP_ORIGINS` lists `localhost` origins and the Worker refuses writes from any other origin.

Requests sent to the Worker directly on port 8787 carry no token and get a 403. The fake Access script also answers 403 to any request whose `Host` header is not `localhost`, `127.0.0.1` or an address it is bound to, so a page on another site cannot reach it through DNS rebinding.

## Phone testing on the local network

1. Add the LAN origins to `APP_ORIGINS` in `.env`, for example `APP_ORIGINS=http://localhost:8788,http://localhost:8789,http://<lan-address>:8788,http://<lan-address>:8789`, where `<lan-address>` is your computer's address on the local network. Restart `dev:worker`.
2. Start the fake Access script bound to that address:

   ```bash
   npm run dev:access -- --host <lan-address> you@example.com dad@example.com
   ```

   `--host` comes before the emails and takes one IPv4 or IPv6 address. It refuses host names and wildcard addresses such as `0.0.0.0` and `::`. The script stays bound to `127.0.0.1` as well, since the Worker fetches the certs from there.

3. Open the printed LAN URLs on the phone.

While the script is bound to a LAN address, anyone on the local network can use those URLs and is signed in as the test emails. Stop it when you are done.

## Cloudflare Access setup

Access handles login. The app has no login code; it verifies the token Access attaches to every request and checks the email against its own member list. Do this in the Cloudflare Zero Trust dashboard before the first deploy, since the deploy needs the team domain and the AUD tag.

1. Under Settings, Authentication, add the **One-time PIN** login method.
2. Under Access, Applications, add a **self-hosted** application on the custom hostname, for example `cw.example.com`.
3. Add an **Allow** policy that admits anyone who completes a one-time PIN (an Include rule on the One-time PIN login method). The app's member list is the real gate: people who sign in but were never invited see a "not invited" page.
4. In the application's cookie settings, set **SameSite** to `Lax` and turn on **HttpOnly**.
5. Choose a session duration. When a session ends, the app shows a session-expired notice and a reload signs in again.
6. Copy the team domain (`https://<team>.cloudflareaccess.com`) and the application's **Application Audience (AUD) tag** (`<aud-tag>`) into `.env.production` as `TEAM_DOMAIN` and `POLICY_AUD`.
7. Leave the Access toggle on the Worker's own settings **off**. It breaks the live room's WebSockets. The self-hosted application on the custom hostname is the only Access setup the app needs.
8. Under Settings, Account, turn on **user seat expiration**. Access admits any email that completes a one-time PIN, so strangers can reach the "not invited" page, and each one takes an Access seat until it expires. Remove unknown users from the Users list in the dashboard when you see them.

## Deploying

1. Create `.env.production` in the project root with the six variables from `.env.example` and the production values:

   ```ini
   APP_ORIGINS=https://cw.example.com
   TEAM_DOMAIN=https://<team>.cloudflareaccess.com
   POLICY_AUD=<aud-tag>
   ADMIN_EMAILS=you@example.com,dad@example.com
   ONLINE_TIMEOUT_MINUTES=10
   ROOM_HISTORY_MAX=200
   ```

   `.env.production` is ignored by git and must never be committed. The first origin in `APP_ORIGINS` is the link the app puts in invites. Write each origin and `TEAM_DOMAIN` as `https://host` in lowercase with no path or trailing slash. If any of the six values is missing or malformed, including one invalid admin email, every request answers 403.

2. Build and deploy:

   ```bash
   npm ci
   npm run build
   npx wrangler login
   npx wrangler deploy --secrets-file .env.production
   ```

   `--secrets-file` uploads the six values as secrets and adds them to any already set; secrets left out of the file are kept, not deleted. A variable of the same name in your shell's environment overrides the value in the file, so check that none of the six is exported in your shell. `wrangler.jsonc` lists the six under `secrets.required`, so the deploy fails if any of them is neither in the file nor already set on the Worker.

3. After the first deploy, attach the custom domain in the Cloudflare dashboard: Workers & Pages, the `seedubya` Worker, Settings, Domains & Routes, add a custom domain, `cw.example.com`.

`wrangler.jsonc` declares no routes, and `workers_dev` and `preview_urls` are off, so the custom domain is the only way in. The custom domain is expected to stay attached across later deploys; after the second deploy, check that it is still listed under Domains & Routes.

To change a value later, such as the admin list, edit `.env.production` and run the deploy command again.

### Deploying from GitHub with Workers Builds

Instead of deploying from your machine, the Worker can build from the repository on every push:

- Name the Worker `seedubya` to match `wrangler.jsonc`, or the build fails.
- Branch `main`, build command `npm run build`, deploy command `npx wrangler deploy`.
- Turn off builds for other branches, so no preview deployment exists outside Access.
- Set the six variables under the Worker's Settings, Variables & Secrets. Build variables are not visible to the running Worker.

The build image's default npm ignores `min-release-age` and `strict-allow-scripts`. The `packageManager` field in `package.json` pins the npm version the build uses, so keep it an exact version of 11.16 or later.

## First login, inviting people and callsigns

- Open `https://cw.example.com` and sign in with a one-time PIN sent to an email listed in `ADMIN_EMAILS`. The first sign-in of an admin email creates its account.
- The app asks for a callsign: 3 to 10 characters, letters, digits and `/`, stored in uppercase, and unique in the group. Each member sets and changes their own.
- To invite someone, an admin opens People and enters their email. The app shows the app link with a COPY LINK control and an OPEN MAIL control that opens your own mail app with the link and the address filled in. The app never sends email itself. The link carries no secret; the invite is bound to the email.
- The invited person opens the link, signs in with a one-time PIN to that email, and is asked for a callsign.
- An admin can remove a member from People, with REMOVE and then CONFIRM REMOVE. The member's open live room connections close at once and every later request is refused. Their messages are kept, and they can be invited again. Admin emails cannot be removed in the app; change `ADMIN_EMAILS` and redeploy instead.

## Keying

- **The key.** On a phone or tablet, the on-screen key is the primary key. On a desktop, the default key is **Ctrl+Space**; the on-screen key is shown too, with the binding written on it. To change the binding, open settings, press CHANGE, then press the new combination. Esc cancels. The binding works only with the input switch on CW, a key on screen and no overlay open.
- If Ctrl+Space does nothing in the app, the system has taken it first (macOS uses it to switch input sources, and some Linux input methods use it too). Pick another combination in settings.
- **Calibration.** The decoder starts at 8 WPM and adjusts to your keying as you go. For a quicker start, open the calibration wizard from settings: key 10 dits, then 10 dahs, and the wizard sets your keying values from them. TRY IT lets you key something and see how it reads. Your dahs must be clearly longer than your dits, and not so long that they run into the pause between letters, or the wizard asks you to repeat. Calibration is per device. You can also edit the keying values in settings, which turns automatic adjustment off until you uncheck the box.
- **Preview.** In the live room, the PREVIEW switch decides when the others hear you. With preview on, nothing leaves your device until you end the message, so you can look it over and fix it first. With preview off, your dits and dahs go out as you key them and cannot be taken back. The switch cannot be changed while a draft is in progress.
- **Ending every message with `<SK>`.** There is no Send button. A message is sent and saved when you enter `<SK>`: press the `<SK>` control where a Send button would be, key `...-.-` as one unbroken run, or type `<SK>` (or `<VA>`). `S` and `K` keyed as two separate letters do not count. Ctrl+Enter (Cmd+Enter on a Mac) presses the `<SK>` control. Without `<SK>` nothing is saved, in the inbox or in the live room.

## Dependency cooldown

No package version is installed until it has been published for at least 72 hours. The tracked `.npmrc` sets `min-release-age=3` (npm counts whole days), and `engine-strict=true` makes an npm older than 11.16 refuse to install. npm before 11.10 ignores the cooldown, and npm before 11.16 ignores the install-script policy below. `npm ci` installs exactly what the lockfile says; the cooldown applies when the lockfile is created or updated.

`.npmrc` also sets `strict-allow-scripts=true`, so every package with an install script must be listed in `allowScripts` in `package.json`, as allowed or denied, or the install fails. The list denies all three that have one: `esbuild`, `workerd` and `fsevents` (macOS only, but npm checks the whole lockfile). None of them needs its script: esbuild and workerd get their binaries from separate platform packages, and fsevents ships a prebuilt one.

Wrangler pulls in `node-domexception` through `cloudflare` and `formdata-node`, and that package is deprecated in favor of the platform's own `DOMException`. An `overrides` entry in `package.json` swaps it for the stub in `vendor/node-domexception/`, which exports `globalThis.DOMException`. npm resolves a `file:` override against the package that depends on it, so the stub is also a root dev dependency and the override points at it with `$node-domexception`.

A second `overrides` entry lifts `ws` to 8.23 or later. Miniflare, which Wrangler and the Workers test pool run on, pins `ws` to 8.21.0, which `npm audit` reports for a memory exhaustion bug in automatic pong replies. It affects local development and tests only; the deployed Worker does not use `ws`. Drop the entry once Miniflare depends on a fixed version.

Tools run with `npx` from outside this project, such as `npx serve`, do not see the project's `.npmrc`. To apply the same cooldown everywhere, set it for your user:

```bash
npm config set min-release-age 3 --location=user
```

## Free plan limits

The app runs on the Workers Free plan. The limits that matter, per day: 100,000 Worker requests; 100,000 Durable Object requests (incoming WebSocket messages count 20 to 1); 13,000 GB-s of Durable Object duration; 100,000 rows written and 5 million rows read. Stored data is limited to 5 GB.

Normal use is far below these. Loading the app costs about 8 Worker requests (the page, its script and stylesheet, the icon the browser asks for, and four API calls), opening the live room adds one for its connection, plus two API calls (users and room history) when you arrive from another page, each API call costs one Worker and one Durable Object request, and an hour of continuous live sending at 20 WPM with preview off comes to about 1,350 Durable Object requests. A message takes roughly 1 KB, so a million messages is about 1 GB. The Durable Object sleeps whenever nobody is sending or using the app.

When a limit is hit, requests fail with errors until 00:00 UTC. Nothing is charged. In the app, a failed call shows an inline error with a retry control, and the live room retries its connection with growing delays and stops after 20 failed attempts with a manual reconnect control.

Four guards keep a client bug from spending the day's allowance. The Station allows each member a burst of 1,000 live room frames, enough for a pasted message, refilled at 30 a second, and closes the connection that goes past it. It saves at most one room message per member every 5 seconds, and closes the connection after three refused saves in a row. It saves at most 1,000 messages per member per UTC day, room and direct together, which keeps one stuck client to about 30,000 rows written. The page stops making API calls after 300 in one minute and asks for a reload.

## Known limits

- **iPhone ringer switch.** With the ringer switch set to silent, an iPhone may play no Web Audio sound. Turn the ringer on to hear Morse.
- **An open live room connection outlives an expired session.** The token is checked when the connection opens, so it stays open until it closes, even after the Access session ends. Removing a member closes their connections at once.
- **Settings are per device.** Speeds, tone, key binding, keying values, display choices and the device nickname are kept in the browser. Another browser, a private window or clearing site data starts from the defaults.
- **The live room holds 16 connections**, at most 3 per member. A connection beyond that is closed with a room-full code, and the app says the room is full.
- **The live room feed loads at most `ROOM_HISTORY_MAX` saved messages**, scrolling up included. Older room messages are still in Inbox and Sent.
- One live room for everyone. Messages cannot be edited or deleted, and there are no push notifications.

## The mock build

The mock build is a second build of the client that uses a mock backend and a fixed clock, with the same sample data as the design prototype. It exists for visual QA: each screen can be opened in the mock build and in the prototype and compared by screenshot at phone, tablet and desktop widths. It is never deployed, and the production build contains no mock code; a test fails if it does.

```bash
npm run build:mock
npm run preview:mock
```

`preview:mock` serves the mock build from `dist-mock/` at `http://127.0.0.1:12346`.

`npm run shots` takes headless Chromium screenshots of the prototype and the mock build, route by route, at 390, 820 and 1280 pixels wide. The design prototype is not part of this repository; serve it yourself on another port. The script takes the prototype URL, the mock URL, an output folder and one or more routes:

```bash
npm run shots -- http://127.0.0.1:12345 http://127.0.0.1:12346 /path/outside/repo "#/inbox" "#/live"
```

It refuses an output folder inside the repository unless you pass `--allow-repo`, and `--chromium <path>` picks the browser binary (default `chromium`). Each pair is written as `<route>-<width>-prototype.png` and `<route>-<width>-mock.png`, with the route turned into a file-safe name.

## Fonts

The client loads nothing from other origins, and the page's content policy (`default-src 'self'`) blocks any attempt. The design uses **Barlow Condensed** as its label font and **Courier Prime** as its typewriter font, both under the SIL Open Font License 1.1. The `woff2` files in `src/client/fonts/` are the Latin subsets copied from the Fontsource packages `@fontsource/barlow-condensed` 5.3.0 and `@fontsource/courier-prime` 5.3.0, which are not project dependencies. Each family's license sits beside its files as `OFL-BarlowCondensed.txt` and `OFL-CourierPrime.txt`. Vite bundles the fonts, and the app serves them from its own origin. The build copies both license files into `dist/fonts/`, so the app serves them at `/fonts/OFL-BarlowCondensed.txt` and `/fonts/OFL-CourierPrime.txt`.

## License

MIT. See `LICENSE`.
