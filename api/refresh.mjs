import { handleRefreshPost } from "./_bundle/handlers.mjs";

export async function POST(request) {
  return handleRefreshPost(request);
}
