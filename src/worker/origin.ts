function entries(list: string): string[] {
  return list.split(",").map((entry) => entry.trim());
}

export function parseOrigins(appOrigins: string): string[] {
  return entries(appOrigins).filter((origin) => origin !== "");
}

// Browsers send the serialized origin, so a value with a path, trailing slash or uppercase host could never match one.
export function isOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "http:" || url.protocol === "https:") && url.origin === value;
}

export function isOriginList(appOrigins: string): boolean {
  return entries(appOrigins).every(isOrigin);
}

export function originAllowed(request: Request, appOrigins: string): boolean {
  const origin = request.headers.get("Origin");
  return origin !== null && parseOrigins(appOrigins).includes(origin);
}
