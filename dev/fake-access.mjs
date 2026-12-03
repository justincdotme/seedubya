// Stands in for Cloudflare Access during local development, so the Worker keeps its one production path:
// a token that verifies against the key set at TEAM_DOMAIN. Never imported by src/, never deployed.
import { randomUUID } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { pathToFileURL } from "node:url";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const UPSTREAM_HOST = "127.0.0.1";
const UPSTREAM_PORT = 8787;
const LOOPBACK = "127.0.0.1";
const FIRST_PORT = 8788;
const ISSUER = `http://${LOOPBACK}:${FIRST_PORT}`;
const AUDIENCE = "local-dev";
const KEY_ID_PREFIX = "fake-access";
const CERTS_PATH = "/cdn-cgi/access/certs";
const TOKEN_HEADER = "cf-access-jwt-assertion";
const TOKEN_COOKIE = "CF_Authorization";
const TOKEN_SECONDS = 300;
const USAGE = "usage: npm run dev:access -- [--host <lan-address>] <email> [<email> ...]";

// Positive validation: only canonical IPv4 or valid IPv6 passes, so "0", "0x0" and "000.0.0.0" never reach a bind.
export function parseHost(value) {
  const bare = value.startsWith("[") && value.endsWith("]") ? value.slice(1, -1) : value;
  if (net.isIP(bare) === 0) throw new Error("--host takes one LAN IP address (IPv4 or IPv6), not a name or an empty value");
  const unspecified =
    bare === "0.0.0.0" ||
    (net.isIPv6(bare) && ["[::]", "[::ffff:0:0]"].includes(new URL(`http://[${bare.split("%")[0]}]`).hostname));
  if (unspecified) throw new Error("--host takes one LAN address, not a wildcard address");
  return bare;
}

export function parseArgs(args) {
  const emails = [];
  let host = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--host") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(USAGE);
      host = parseHost(value);
      index += 1;
    } else if (arg.includes("@")) {
      emails.push(arg);
    } else {
      throw new Error(USAGE);
    }
  }
  if (emails.length === 0) throw new Error(USAGE);
  return { emails, host };
}

function hostnameOf(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

function boundName(address) {
  const bare = address.split("%")[0];
  return hostnameOf(net.isIPv6(bare) ? `[${bare}]` : bare);
}

// Refuses DNS rebinding: a page on another origin can resolve its own name to this machine, but it cannot change the Host it sends.
export function hostAllowed(hostHeader, boundAddresses) {
  if (typeof hostHeader !== "string") return false;
  const name = hostnameOf(hostHeader);
  if (name === null) return false;
  return ["localhost", LOOPBACK, ...boundAddresses.map(boundName)].includes(name);
}

// A Worker still holding the last run's key set refetches only for a kid it has not seen, so each start gets its own.
export async function createSigner() {
  const kid = `${KEY_ID_PREFIX}-${randomUUID()}`;
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  return {
    certs: JSON.stringify({ keys: [{ ...jwk, kid, alg: "RS256", use: "sig" }] }),
    sign(email) {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({ email })
        .setProtectedHeader({ alg: "RS256", kid })
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(now)
        .setExpirationTime(now + TOKEN_SECONDS)
        .sign(privateKey);
    },
  };
}

function withoutTokenCookie(cookie) {
  return cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "" && part.split("=", 1)[0].trim() !== TOKEN_COOKIE)
    .join("; ");
}

// Whatever the browser sent is discarded, so the only token upstream sees is the one signed here.
async function upstreamHeaders(incoming, sign) {
  const headers = { ...incoming };
  delete headers[TOKEN_HEADER];
  const cookie = typeof headers.cookie === "string" ? withoutTokenCookie(headers.cookie) : "";
  if (cookie === "") delete headers.cookie;
  else headers.cookie = cookie;
  headers[TOKEN_HEADER] = await sign();
  return headers;
}

function proxyRequest(request, response, headers) {
  const upstream = http.request(
    { host: UPSTREAM_HOST, port: UPSTREAM_PORT, method: request.method, path: request.url, headers },
    (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(response);
    },
  );
  upstream.on("error", (error) => {
    console.error(`upstream request failed: ${error.message}`);
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
  request.pipe(upstream);
}

function proxyUpgrade(request, socket, head, headers) {
  const upstream = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    const lines = [`${request.method} ${request.url} HTTP/${request.httpVersion}`];
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      for (const single of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${single}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const drop = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on("error", drop);
  socket.on("error", drop);
  upstream.on("close", drop);
  socket.on("close", drop);
}

function refuseForeignHost(response) {
  response.writeHead(403, { "content-type": "text/plain" });
  response.end("Forbidden: unexpected Host header\n");
}

function listen(address, port, email, sign, certs, bound) {
  const server = http.createServer((request, response) => {
    if (!hostAllowed(request.headers.host, bound)) {
      refuseForeignHost(response);
      return;
    }
    if (certs !== null && request.method === "GET" && request.url === CERTS_PATH) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(certs);
      return;
    }
    upstreamHeaders(request.headers, sign)
      .then((headers) => proxyRequest(request, response, headers))
      .catch((error) => {
        console.error(error);
        response.destroy();
      });
  });
  server.on("upgrade", (request, socket, head) => {
    if (!hostAllowed(request.headers.host, bound)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    upstreamHeaders(request.headers, sign)
      .then((headers) => proxyUpgrade(request, socket, head, headers))
      .catch((error) => {
        console.error(error);
        socket.destroy();
      });
  });
  server.on("error", (error) => {
    console.error(`cannot listen on ${address}:${port}: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, address, () => {
    // APP_ORIGINS in the local .env names localhost, so that is the URL a browser must use.
    const shown = address === LOOPBACK ? "localhost" : address;
    console.log(`${email}  http://${shown}:${port}/`);
  });
}

async function main() {
  const { emails, host } = parseArgs(process.argv.slice(2));
  const signer = await createSigner();
  // wrangler dev fetches the key set from the loopback issuer, so loopback stays bound even with --host.
  const addresses = host === null || host === LOOPBACK ? [LOOPBACK] : [LOOPBACK, host];
  emails.forEach((email, index) => {
    const port = FIRST_PORT + index;
    const sign = () => signer.sign(email);
    for (const address of addresses) listen(address, port, email, sign, index === 0 ? signer.certs : null, addresses);
  });
  if (addresses.length > 1) {
    console.log(`Also bound to ${host}: anyone on the local network can use those URLs while this runs.`);
  }
}

// Importing this file for its helpers must not start a listener.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
