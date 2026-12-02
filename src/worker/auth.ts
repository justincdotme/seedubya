import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { normalizeEmail } from "../shared/validation";

const TOKEN_HEADER = "Cf-Access-Jwt-Assertion";
const TOKEN_COOKIE = "CF_Authorization";

// Module scope keeps each key set's cache alive across requests.
const remoteKeySets = new Map<string, JWTVerifyGetKey>();

export function remoteKeys(teamDomain: string): JWTVerifyGetKey {
  let keys = remoteKeySets.get(teamDomain);
  if (keys === undefined) {
    keys = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    remoteKeySets.set(teamDomain, keys);
  }
  return keys;
}

export function tokenFromRequest(request: Request): string | null {
  const header = request.headers.get(TOKEN_HEADER);
  if (header !== null && header !== "") return header;
  return cookieValue(request.headers.get("Cookie"), TOKEN_COOKIE);
}

function cookieValue(cookieHeader: string | null, name: string): string | null {
  if (cookieHeader === null) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1 || part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return value === "" ? null : value;
  }
  return null;
}

export async function authenticate(
  request: Request,
  config: { teamDomain: string; aud: string },
  keys: JWTVerifyGetKey,
): Promise<string | null> {
  const token = tokenFromRequest(request);
  if (token === null || config.teamDomain === "" || config.aud === "") return null;
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.teamDomain,
      audience: config.aud,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    return normalizeEmail(payload.email);
  } catch {
    return null;
  }
}
