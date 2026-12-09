import { apiResponse, ApiError } from "@/lib/api";
import { sessionPath } from "@/lib/models";

export async function GET(request: Request, context: RouteContext<"/replay/[project]/[sid]">) {
  const { project, sid } = await context.params;
  try {
    const response = await apiResponse("/api/sessions/" + sessionPath(project, sid) + "/events", { signal: request.signal });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return Response.json({ error: error.message }, { status: error.status });
  }
}
