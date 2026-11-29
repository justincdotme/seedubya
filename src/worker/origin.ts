export function parseOrigins(appOrigins: string): string[] {
  return appOrigins
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin !== "");
}

export function originAllowed(request: Request, appOrigins: string): boolean {
  const origin = request.headers.get("Origin");
  return origin !== null && parseOrigins(appOrigins).includes(origin);
}
