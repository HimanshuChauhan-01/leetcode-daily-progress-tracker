import type { Config } from "@netlify/functions";
import { refreshMemberRequest } from "../lib/refresh-service.ts";

export default async (req: Request) => {
  try {
    const body = (await req.json()) as {
      username?: string;
      mark_global_refresh?: boolean;
    };
    const result = await refreshMemberRequest(body);
    return Response.json(result.payload, { status: result.status });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to refresh participant.";
    return Response.json({ error: message }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/refresh",
  method: ["POST"],
};
