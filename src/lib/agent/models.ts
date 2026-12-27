import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError, wrapLanguageModel } from "ai";
import { replyProblem } from "./check";

/**
 * Main model first, then fallbacks. Each Groq model has its own free-tier quota;
 * Google Gemini (also free) is the last resort when its API key is set.
 */
export function modelChain(): string[] {
  const main = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const fallbacks = (process.env.GROQ_FALLBACK_MODELS ?? "qwen/qwen3.8-27b,openai/gpt-oss-20b")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const gemini = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? [process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"] : [];
  return [...new Set([main, ...fallbacks, ...gemini])];
}

const isGemini = (modelId: string) => modelId.startsWith("gemini");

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
  const groqProvider = createGroq({ apiKey: process.env.GROQ_API_KEY });
  const google = createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY });
  const chain = modelChain();

  /** The provider model for an id, with its options (short thinking to save tokens and time). */
  function resolve(modelId: string, params: LanguageModelV4CallOptions): [LanguageModelV4, LanguageModelV4CallOptions] {
    if (isGemini(modelId)) {
      const thinkingConfig = modelId.includes("2.5") ? { thinkingBudget: 0 } : { thinkingLevel: "low" as const };
      return [google(modelId), { ...params, providerOptions: { ...params.providerOptions, google: { thinkingConfig } } }];
    }
    return [groqProvider(modelId), { ...params, providerOptions: { ...params.providerOptions, groq: groqOptions(modelId) } }];
  }

  async function attempt<T>(call: (modelId: string) => PromiseLike<T>): Promise<T> {
    let lastError: unknown;
    let lastFailed: StepFailed | undefined;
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
          if (err instanceof StepFailed) {
            // The model broke mid-reply (e.g. a malformed tool call Groq rejected): try the next model.
            console.warn(`[genie] ${modelId} failed mid-reply, trying the next model`);
            lastFailed = err;
            continue;
          }
          if (err instanceof ModelTimeout) {
            coolingUntil.set(modelId, Date.now() + 60_000);
            console.warn(`[genie] ${modelId} took longer than ${STEP_TIMEOUT_MS / 1000}s, skipping it for 60s`);
            lastError = err;
            continue;
          }
          if (!isQuotaError(err)) throw err;
          const wait = cooldownMs(err);
          coolingUntil.set(modelId, Date.now() + wait);
          console.warn(`[genie] ${modelId} hit its limit (${(err as APICallError).statusCode}), skipping it for ${Math.round(wait / 1000)}s`);
          lastError = err;
        }
      }
    }
    if (lastFailed) return lastFailed.step as T; // every model failed: pass the error on as-is
    throw new AllModelsBusyError(lastError);
  }

  /** Runs one step and reads the whole reply, so it can be checked before the user sees it. */
  async function bufferedStep(modelId: string, params: LanguageModelV4CallOptions): Promise<BufferedStep> {
    // A model that hangs is treated like one that's out of quota: skip it for a while, try the next.
    const timeout = AbortSignal.timeout(STEP_TIMEOUT_MS);
    const abortSignal = params.abortSignal ? AbortSignal.any([params.abortSignal, timeout]) : timeout;
    const [model, options] = resolve(modelId, { ...params, abortSignal });
    const parts: LanguageModelV4StreamPart[] = [];
    let result: BufferedStep["result"];
    try {
      result = await model.doStream(options);
      const reader = result.stream.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) parts.push(r.value);
    } catch (err) {
      if (!timeout.aborted || params.abortSignal?.aborted) throw err;
      throw new ModelTimeout(modelId);
    }
    const step = { result, parts, modelId };
    if (parts.some((p) => p.type === "error")) throw new StepFailed(step);
    return step;
  }

  return wrapLanguageModel({
    model: groqProvider(chain[0]),
    middleware: {
      wrapStream: async ({ params }) => {
        let prompt = params.prompt;
        let step = await attempt((id) => bufferedStep(id, params));
        for (let fix = 0; ; fix++) {
          const problem = replyProblem(step.parts, params.prompt);
          if (!problem) break;
          console.warn(`[genie] ${step.modelId} reply rejected: ${problem.slice(0, 90)}`);
          if (fix === MAX_FIXES) {
            step = { ...step, parts: withText(step.parts, FALLBACK_REPLY) }; // never show an invented price
            break;
          }
          // Show the model its rejected reply and the correction, then ask again. The correction is a
          // labelled user-role note: Gemini only accepts system messages at the start of a conversation.
          prompt = [
            ...params.prompt,
            { role: "assistant", content: [{ type: "text", text: textOf(step.parts) || "(no reply)" }] },
            { role: "user", content: [{ type: "text", text: `[Automatic check from the Twiggy app, not the user] ${problem}` }] },
          ];
          step = await attempt((id) => bufferedStep(id, { ...params, prompt }));
        }
        // Text written alongside tool calls is the model thinking out loud ("Let's search for…");
        // the real answer comes in the step after the tools ran, so only that text is shown.
        const parts = step.parts.some((p) => p.type === "tool-call") ? step.parts.filter((p) => !p.type.startsWith("text-")) : step.parts;
        return { ...step.result, stream: replay(parts) };
      },
      wrapGenerate: ({ params }) =>
        attempt((id) => {
          const [model, options] = resolve(id, params);
          return model.doGenerate(options);
        }),
    },
  });
}

const MAX_FIXES = 1;
const STEP_TIMEOUT_MS = 20_000; // keeps a whole reply inside Vercel's 60 s limit

class ModelTimeout extends Error {
  constructor(modelId: string) {
    super(`${modelId} did not answer in time`);
  }
}
const FALLBACK_REPLY =
  "Sorry, I couldn't find a good match for that in the menu. Could you tell me a bit more, like a dish, a cuisine or a price limit?";

type BufferedStep = { result: Awaited<ReturnType<LanguageModelV4["doStream"]>>; parts: LanguageModelV4StreamPart[]; modelId: string };

class StepFailed extends Error {
  constructor(readonly step: BufferedStep) {
    super("model reply contained an error");
  }
}

const textOf = (parts: LanguageModelV4StreamPart[]) => parts.map((p) => (p.type === "text-delta" ? p.delta : "")).join("");

/** The same reply with its text replaced (reasoning and text parts dropped). */
function withText(parts: LanguageModelV4StreamPart[], text: string): LanguageModelV4StreamPart[] {
  const kept = parts.filter((p) => !p.type.startsWith("text-") && !p.type.startsWith("reasoning-"));
  const finish = kept.findIndex((p) => p.type === "finish");
  const id = "genie-fallback";
  const reply: LanguageModelV4StreamPart[] = [
    { type: "text-start", id },
    { type: "text-delta", id, delta: text },
    { type: "text-end", id },
  ];
  return finish === -1 ? [...kept, ...reply] : [...kept.slice(0, finish), ...reply, ...kept.slice(finish)];
}

function replay(parts: LanguageModelV4StreamPart[]): ReadableStream<LanguageModelV4StreamPart> {
  return new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(p);
      c.close();
    },
  });
}
