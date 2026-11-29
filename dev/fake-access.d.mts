export function parseHost(value: string): string;
export function parseArgs(args: string[]): { emails: string[]; host: string | null };
export function hostAllowed(hostHeader: string | undefined, boundAddresses: string[]): boolean;
