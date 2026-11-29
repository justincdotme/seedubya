import { DurableObject } from "cloudflare:workers";

export class Station extends DurableObject<Env> {}

export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 403 });
  },
} satisfies ExportedHandler<Env>;
