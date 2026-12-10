export interface Env {
  ASSETS: Fetcher;
}

interface RequestWithCf extends Request {
  cf?: {
    colo?: string;
    country?: string;
    city?: string;
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        status: "healthy",
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      const cf = (request as RequestWithCf).cf;
      return jsonResponse({
        ok: true,
        app: "Game Task Tracker",
        version: "0.0.1",
        runtime: "Cloudflare Workers",
        serverTimeUtc: new Date().toISOString(),
        edge: {
          colo: cf?.colo ?? "local-dev",
          country: cf?.country ?? "LOCAL",
          city: cf?.city ?? null,
        },
        dailySync: {
          cron: "0 6 * * *",
          timezone: "UTC",
          description: "Daily auto-sync at 06:00 UTC (skeleton active)",
        },
        partyMode: "2-player co-op & rivalry (BYOK)",
        connectors: {
          obsidianDrive: "planned",
          googleDocsSheets: "planned",
          hevyTraining: "planned",
          nutritionBridge: "planned",
          aiJudge: "planned (BYOK Gemini / OpenAI / Ollama)",
        },
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse(
        {
          ok: false,
          error: "API route not found",
        },
        404,
      );
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    console.log(
      JSON.stringify({
        event: "daily_sync_triggered",
        cron: controller.cron,
        scheduledTime: new Date(controller.scheduledTime).toISOString(),
        status: "placeholder_noop",
      }),
    );
  },
} satisfies ExportedHandler<Env>;
