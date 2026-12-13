import {
  handleAiDailyRecap,
  handleAiEvaluateQuest,
  handleTestAiJudge,
} from "./ai-judge";
import {
  getAuthStatusSummary,
  handleAuthLogout,
  handleAuthMe,
  handleGoogleAuthCallback,
  handleGoogleAuthStart,
} from "./auth";
import {
  handleCreateChallenge,
  handleGetActiveChallenge,
  handleSettleChallenge,
} from "./challenges";
import {
  handleDeleteConnection,
  handleListConnections,
  handleRotateHealthWebhook,
  handleSaveConnection,
} from "./connections";
import { checkDatabaseStatus } from "./db";
import {
  handleListDriveDocs,
  handleSyncDriveDocs,
} from "./drive-docs";
import {
  handleHealthWebhook,
  handleManualHealthLog,
} from "./health-webhook";
import {
  handleImportHevyCsv,
  handleSyncHevy,
} from "./hevy";
import {
  handleListSyncRuns,
  handleSyncNotion,
} from "./notion";
import {
  handleGetSkillBook,
  handleSyncObsidian,
} from "./obsidian";
import {
  handleCreateParty,
  handleGetParty,
  handleJoinParty,
  handleLeaveParty,
  handleUpdateProfile,
} from "./party";
import {
  handleDrinkPotion,
  handleListQuests,
  handleLogHpEvent,
  handleLogQuest,
} from "./quests";
import {
  handleSyncAll,
  runScheduledDailySync,
} from "./sync";

export interface Env {
  ASSETS: Fetcher;
  DB?: D1Database;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_ENCRYPTION_KEY?: string;
  NOTION_API_BASE?: string;
  GOOGLE_DRIVE_API_BASE?: string;
  GOOGLE_OAUTH_TOKEN_URL?: string;
  HEVY_API_BASE?: string;
  AI_TEST_BASE_URL?: string;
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

    if (url.pathname === "/api/db-check" && request.method === "GET") {
      const database = await checkDatabaseStatus(env.DB);
      return jsonResponse({
        ok: true,
        database,
      });
    }

    if (url.pathname === "/api/auth/google" && request.method === "GET") {
      return handleGoogleAuthStart(request, env);
    }

    if (url.pathname === "/api/auth/google/callback" && request.method === "GET") {
      return handleGoogleAuthCallback(request, env);
    }

    if (url.pathname === "/api/auth/me" && request.method === "GET") {
      return handleAuthMe(request, env);
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return handleAuthLogout(request, env);
    }

    if (url.pathname === "/api/party" && request.method === "GET") {
      return handleGetParty(request, env);
    }

    if (url.pathname === "/api/party/create" && request.method === "POST") {
      return handleCreateParty(request, env);
    }

    if (url.pathname === "/api/party/join" && request.method === "POST") {
      return handleJoinParty(request, env);
    }

    if (url.pathname === "/api/party/leave" && request.method === "POST") {
      return handleLeaveParty(request, env);
    }

    if (url.pathname === "/api/profile" && request.method === "PATCH") {
      return handleUpdateProfile(request, env);
    }

    if (url.pathname === "/api/connections" && request.method === "GET") {
      return handleListConnections(request, env);
    }

    if (
      url.pathname === "/api/connections/health_webhook/rotate" &&
      request.method === "POST"
    ) {
      return handleRotateHealthWebhook(request, env);
    }

    const connMatch = url.pathname.match(/^\/api\/connections\/([a-z_]+)$/);
    if (connMatch) {
      if (request.method === "PUT") {
        return handleSaveConnection(request, env, connMatch[1]);
      }
      if (request.method === "DELETE") {
        return handleDeleteConnection(request, env, connMatch[1]);
      }
    }

    if (url.pathname === "/api/quests") {
      if (request.method === "GET") {
        return handleListQuests(request, env);
      }
      if (request.method === "POST") {
        return handleLogQuest(request, env);
      }
    }

    if (url.pathname === "/api/hp/potion" && request.method === "POST") {
      return handleDrinkPotion(request, env);
    }

    if (url.pathname === "/api/hp/event" && request.method === "POST") {
      return handleLogHpEvent(request, env);
    }

    if (url.pathname === "/api/challenges/active" && request.method === "GET") {
      return handleGetActiveChallenge(request, env);
    }

    if (url.pathname === "/api/challenges" && request.method === "POST") {
      return handleCreateChallenge(request, env);
    }

    const settleMatch = url.pathname.match(
      /^\/api\/challenges\/([0-9a-fA-F-]+)\/settle$/,
    );
    if (settleMatch && request.method === "POST") {
      return handleSettleChallenge(request, env, settleMatch[1]);
    }

    if (url.pathname === "/api/sync/notion" && request.method === "POST") {
      return handleSyncNotion(request, env);
    }

    if (url.pathname === "/api/sync/runs" && request.method === "GET") {
      return handleListSyncRuns(request, env);
    }

    if (url.pathname === "/api/sync/obsidian" && request.method === "POST") {
      return handleSyncObsidian(request, env);
    }

    if (url.pathname === "/api/skill-book" && request.method === "GET") {
      return handleGetSkillBook(request, env);
    }

    if (url.pathname === "/api/sync/drive-docs" && request.method === "POST") {
      return handleSyncDriveDocs(request, env);
    }

    if (url.pathname === "/api/drive-docs" && request.method === "GET") {
      return handleListDriveDocs(request, env);
    }

    if (url.pathname === "/api/sync/all" && request.method === "POST") {
      return handleSyncAll(request, env);
    }

    if (url.pathname === "/api/sync/hevy" && request.method === "POST") {
      return handleSyncHevy(request, env);
    }

    if (url.pathname === "/api/import/hevy-csv" && request.method === "POST") {
      return handleImportHevyCsv(request, env);
    }

    if (url.pathname === "/api/webhooks/health" && request.method === "POST") {
      return handleHealthWebhook(request, env);
    }

    if (url.pathname === "/api/health/log" && request.method === "POST") {
      return handleManualHealthLog(request, env);
    }

    if (url.pathname === "/api/ai/test" && request.method === "POST") {
      return handleTestAiJudge(request, env);
    }

    if (url.pathname === "/api/ai/evaluate-quest" && request.method === "POST") {
      return handleAiEvaluateQuest(request, env);
    }

    if (url.pathname === "/api/ai/daily-recap" && request.method === "POST") {
      return handleAiDailyRecap(request, env);
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      const cf = (request as RequestWithCf).cf;
      const database = await checkDatabaseStatus(env.DB);
      const auth = getAuthStatusSummary(env, url.origin);
      return jsonResponse({
        ok: true,
        app: "Game Task Tracker",
        version: "0.3.2",
        runtime: "Cloudflare Workers",
        serverTimeUtc: new Date().toISOString(),
        edge: {
          colo: cf?.colo ?? "local-dev",
          country: cf?.country ?? "LOCAL",
          city: cf?.city ?? null,
        },
        database,
        auth,
        dailySync: {
          cron: "0 6 * * *",
          timezone: "UTC",
          description:
            "Daily auto-sync at 06:00 UTC (live: Notion + Obsidian + Docs/Sheets + Hevy)",
        },
        partyMode: "2-player co-op & rivalry (BYOK)",
        connectors: {
          notion: "live (Quest Board sync — API 2025-09-03)",
          obsidianDrive: "live (Zettelkasten Skill Book via Drive)",
          googleDocsSheets: "live (Docs word milestones & Sheets CSV)",
          hevyTraining: "live (Hevy Pro API + Free Hevy/Strong CSV)",
          nutritionBridge: "live (iOS/Android Health Webhook + Daily Log)",
          aiJudge:
            "live (BYOK Gemini / OpenAI / Anthropic / OpenRouter / Groq / Ollama)",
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

  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await runScheduledDailySync(env, new Date(controller.scheduledTime).toISOString());
  },
} satisfies ExportedHandler<Env>;
