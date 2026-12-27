import { createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { getUserFromRequest, requestToken } from "@/lib/auth/session";
import { readJson } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { runGenie } from "@/lib/agent/genie";
import { AllModelsBusyError } from "@/lib/agent/models";

export const maxDuration = 60;

// Each message can take several model calls, so this protects the shared Groq free quota.
const MESSAGES_PER_MINUTE = 10;
const MAX_TEXT_LENGTH = 2000;

// Error bodies are plain text: the chat UI shows them as-is.
const textError = (status: number, message: string, headers?: HeadersInit) => new Response(message, { status, headers });

function friendlyError(err: unknown): string {
  if (err instanceof AllModelsBusyError || (err instanceof Error && err.cause instanceof AllModelsBusyError)) {
    return "Genie is busy right now (the free AI quota is used up). Please try again in a minute.";
  }
  console.error("[genie]", err);
  return "Genie ran into a problem. Please try again.";
}

/** Keeps only well-formed user/assistant messages; the client can't inject system prompts. */
function cleanMessages(body: unknown): UIMessage[] | null {
  const messages = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const clean = messages.filter(
    (m): m is UIMessage => !!m && (m.role === "user" || m.role === "assistant") && typeof m.id === "string" && Array.isArray(m.parts),
  );
  const last = clean.at(-1);
  if (!last || last.role !== "user") return null;
  const text = last.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  if (!text.trim() || text.length > MAX_TEXT_LENGTH) return null;
  return clean;
}

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  const token = await requestToken(req);
  if (!user || !token) return textError(401, "Please log in to chat with Genie.");

  const limit = await rateLimit(`chat:${user.id}`, MESSAGES_PER_MINUTE, 60);
  if (!limit.allowed) {
    return textError(429, `You're sending messages too fast. Please wait ${limit.retryAfterSeconds}s.`, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }

  const messages = cleanMessages(await readJson(req));
  if (!messages) return textError(400, `Send a non-empty message of at most ${MAX_TEXT_LENGTH} characters.`);

  try {
    const { result, tools } = await runGenie({
      user,
      token,
      mcpUrl: new URL("/mcp", req.url).toString(),
      messages,
      abortSignal: req.signal,
    });
    // Token usage and the models that answered, attached to the reply (used by the eval report).
    const models = new Set<string>();
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        tools,
        originalMessages: messages,
        onError: friendlyError,
        messageMetadata: ({ part }) => {
          if (part.type === "finish-step" && part.response.modelId) models.add(part.response.modelId);
          if (part.type === "finish") {
            const { inputTokens = 0, outputTokens = 0 } = part.totalUsage;
            return { usage: { inputTokens, outputTokens }, models: [...models] };
          }
        },
      }),
    });
  } catch (err) {
    return textError(503, friendlyError(err));
  }
}
