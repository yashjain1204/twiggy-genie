import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError, wrapLanguageModel } from "ai";

/** Main model first, then fallbacks. Each Groq model has its own free-tier quota. */
export function modelChain(): string[] {
  const main = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const fallbacks = (process.env.GROQ_FALLBACK_MODELS ?? "qwen/qwen3.8-27b,openai/gpt-oss-20b")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return [...new Set([main, ...fallbacks])];
}

/** 429 = quota reached, 413 = request bigger than the per-minute token limit, 503 = model overloaded. */
export function isQuotaError(err: unknown): boolean {
  return APICallError.isInstance(err) && [413, 429, 503].includes(err.statusCode ?? 0);
}

export class AllModelsBusyError extends Error {
  constructor(cause: unknown) {
    super("Every Genie model is at its free-tier limit right now.", { cause });
    this.name = "AllModelsBusyError";
  }
}

const MAX_WAIT_MS = 15_000;

// Models that recently hit a limit are skipped until this time (per server instance).
const coolingUntil = new Map<string, number>();

function cooldownMs(err: unknown): number {
  const header = APICallError.isInstance(err) ? err.responseHeaders?.["retry-after"] : undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) * 1000 : 60_000;
}

const NO_USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

/**
 * A "model" that makes exactly one tool call decided by code, with no LLM
 * request. Used for steps that must not be left to the model (showing the
 * real preview, placing a confirmed order).
 */
export function scriptedToolCall(toolName: string, input: Record<string, unknown>): LanguageModelV4 {
  const call = { type: "tool-call" as const, toolCallId: `genie-${crypto.randomUUID()}`, toolName, input: JSON.stringify(input) };
  const finishReason = { unified: "tool-calls" as const, raw: undefined };
  return {
    specificationVersion: "v4",
    provider: "genie",
    modelId: "scripted",
    supportedUrls: {},
    doGenerate: async () => ({ content: [call], finishReason, usage: NO_USAGE, warnings: [] }),
    doStream: async () => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(c) {
          c.enqueue({ type: "stream-start", warnings: [] });
          c.enqueue(call);
          c.enqueue({ type: "finish", finishReason, usage: NO_USAGE });
          c.close();
        },
      }),
    }),
  };
}

/**
 * One tool call at a time (parallel calls raced: a preview ran before the add finished).
 * Reasoning models: keep thinking short to save tokens.
 */
function groqOptions(modelId: string) {
  const base = { parallelToolCalls: false };
  if (modelId.startsWith("openai/gpt-oss")) return { ...base, reasoningEffort: "low" as const };
  if (modelId.startsWith("qwen/")) return { ...base, reasoningEffort: "none" as const };
  return base;
}

/**
 * One language model that tries each model in the chain, moving to the next
 * when a model is out of quota. Applies to every step of a tool loop.
 */
export function genieModel() {
  const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
  const chain = modelChain();

  async function attempt<T>(call: (modelId: string) => PromiseLike<T>): Promise<T> {
    let lastError: unknown;
    for (let round = 0; round < 2; round++) {
      const isReady = (m: string) => (coolingUntil.get(m) ?? 0) <= Date.now();
      if (!chain.some(isReady)) {
        // Every model is cooling down. A per-minute limit frees up within seconds, so wait if it's short.
        const soonest = Math.min(...chain.map((m) => coolingUntil.get(m) ?? 0)) - Date.now();
        if (soonest > MAX_WAIT_MS) break;
        await new Promise((r) => setTimeout(r, Math.max(0, soonest) + 50));
      }
      for (const modelId of chain.filter(isReady)) {
        try {
          return await call(modelId);
        } catch (err) {
          if (!isQuotaError(err)) throw err;
          const wait = cooldownMs(err);
          coolingUntil.set(modelId, Date.now() + wait);
          console.warn(`[genie] ${modelId} hit its limit (${(err as APICallError).statusCode}), skipping it for ${Math.round(wait / 1000)}s`);
          lastError = err;
        }
      }
    }
    throw new AllModelsBusyError(lastError);
  }

  return wrapLanguageModel({
    model: groq(chain[0]),
    middleware: {
      wrapStream: ({ params }) =>
        attempt((id) => groq(id).doStream({ ...params, providerOptions: { ...params.providerOptions, groq: groqOptions(id) } })),
      wrapGenerate: ({ params }) =>
        attempt((id) => groq(id).doGenerate({ ...params, providerOptions: { ...params.providerOptions, groq: groqOptions(id) } })),
    },
  });
}
