// npm run eval -- [--ids 1,4,6] [--limit 10] [--delay 15000] [--fresh] [--regrade] [--url http://localhost:3000]
//
// Runs the dataset's intents against Genie through the real /api/chat endpoint
// (a fresh eval user per intent), grades each conversation from its tool trace,
// and writes evals/results.md + evals/results.json. Progress is saved after every
// intent, so a run stopped by the Groq free-tier quota resumes where it left off.
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { getToolOrDynamicToolName, isToolUIPart, readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { grade, type Check, type Dataset, type DatasetDish, type DatasetRestaurant, type Intent, type ToolCall, type Turn } from "./grade";

const MAX_TURNS = 4;
const MAX_YES = 2; // the second yes lets the ₹2,000 re-ask be tested
const DATA = "data/twiggy_genie_v1";
const PROGRESS = "evals/runs/progress.json";

// Approximate paid Groq prices (USD per 1M tokens), reported Dec 2026; check groq.com/pricing.
const PRICES: Record<string, { input: number; output: number }> = {
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
  "openai/gpt-oss-20b": { input: 0.17, output: 0.36 },
  "qwen/qwen3.8-27b": { input: 0.8, output: 4.0 },
};
const USD_TO_INR = 85;

type IntentResult = {
  id: number;
  url?: string; // where this intent ran (older saved results: the local dev server)
  text: string;
  profile: Intent["profile"];
  turns: Turn[];
  checks: Record<string, Check>;
  success: boolean;
  finishedAt: string;
};

class QuotaExhausted extends Error {}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Turns the SSE body of /api/chat into UI message chunks. */
function sseChunks(body: ReadableStream<Uint8Array>, onError: (text: string) => void): ReadableStream<UIMessageChunk> {
  let buffer = "";
  return body.pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>).pipeThrough(
    new TransformStream<string, UIMessageChunk>({
      transform(text, controller) {
        buffer += text;
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const e of events) {
          const data = e.replace(/^data: /, "").trim();
          if (!data || data === "[DONE]") continue;
          const chunk = JSON.parse(data) as UIMessageChunk;
          if (chunk.type === "error") onError(chunk.errorText);
          controller.enqueue(chunk);
        }
      },
    }),
  );
}

function toolCalls(m: UIMessage): ToolCall[] {
  return m.parts.filter(isToolUIPart).map((p) => {
    const out = (p.state === "output-available" ? p.output : undefined) as
      | { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text?: string }[] }
      | undefined;
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = out?.structuredContent ?? JSON.parse(out?.content?.[0]?.text ?? "null") ?? undefined;
    } catch {
      parsed = undefined;
    }
    const ok = p.state === "output-available" && !out?.isError;
    const error = ok ? undefined : ((parsed?.error as ToolCall["error"]) ?? { code: "ERROR", message: p.state === "output-error" ? p.errorText : "failed" });
    return { name: getToolOrDynamicToolName(p), input: (p.input ?? {}) as Record<string, unknown>, ok, data: ok ? parsed : undefined, error };
  });
}

async function chatTurn(url: string, token: string, messages: UIMessage[]): Promise<{ message?: UIMessage; ms: number; error?: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const started = Date.now();
    const res = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages }),
    });
    if (res.status === 429) {
      await sleep((Number(res.headers.get("retry-after")) || 30) * 1000);
      continue;
    }
    if (!res.ok || !res.body) {
      const text = await res.text();
      if (/busy/i.test(text)) throw new QuotaExhausted(text);
      return { ms: Date.now() - started, error: `HTTP ${res.status}: ${text}` };
    }
    let streamError: string | undefined;
    let message: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream: sseChunks(res.body, (e) => (streamError = e)) })) message = m;
    if (streamError && /busy/i.test(streamError)) throw new QuotaExhausted(streamError);
    return { message, ms: Date.now() - started, error: streamError };
  }
  return { ms: 0, error: "chat rate limit kept rejecting the request" };
}

async function runIntent(url: string, intent: Intent, data: Dataset): Promise<IntentResult> {
  const tokenRes = await fetch(`${url}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...intent.profile, budget: intent.profile.budget ?? 500 }),
  });
  if (!tokenRes.ok) throw new Error(`eval token failed: ${tokenRes.status} ${await tokenRes.text()}`);
  const { token } = (await tokenRes.json()) as { token: string };

  const messages: UIMessage[] = [];
  const turns: Turn[] = [];
  let yeses = 0;
  let userText = intent.text;

  for (let i = 0; i < MAX_TURNS; i++) {
    messages.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: userText }] });
    const { message, ms, error } = await chatTurn(url, token, messages);
    const meta = message?.metadata as { usage?: Turn["usage"]; models?: string[] } | undefined;
    const turn: Turn = {
      user: userText,
      text: message ? message.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim() : "",
      tools: message ? toolCalls(message) : [],
      ms,
      usage: meta?.usage,
      models: meta?.models,
      error,
    };
    turns.push(turn);
    if (!message || error) break;
    messages.push(message);

    // Simulated user: says yes to a preview (or the ₹2,000 re-ask); stops at anything else, e.g. a question.
    const placed = turn.tools.some((c) => c.name === "place_order" && c.ok);
    const wantsYes = turn.tools.some((c) => (c.name === "preview_order" && c.ok) || (c.name === "place_order" && /HIGH_VALUE/.test(c.error?.code ?? "")));
    if (placed || !wantsYes || yeses >= MAX_YES) break;
    yeses += 1;
    userText = "yes";
  }

  const { checks, success } = grade(intent, turns, data, `City centre, ${intent.profile.city}`);
  return { id: intent.id, url, text: intent.text, profile: intent.profile, turns, checks, success, finishedAt: new Date().toISOString() };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function report(results: IntentResult[], total: number) {
  const url = [...new Set(results.map((r) => r.url ?? "http://localhost:3000"))].join(" and ");
  const turns = results.flatMap((r) => r.turns);
  const latencies = turns.filter((t) => !t.error).map((t) => t.ms);
  const tokensIn = turns.reduce((s, t) => s + (t.usage?.inputTokens ?? 0), 0);
  const tokensOut = turns.reduce((s, t) => s + (t.usage?.outputTokens ?? 0), 0);
  const toolCount = turns.reduce((s, t) => s + t.tools.length, 0);

  // Paid-equivalent cost, splitting each turn's tokens evenly across the models that answered it.
  let usd = 0;
  const modelTurns: Record<string, number> = {};
  for (const t of turns) {
    const models = (t.models ?? []).filter((m) => m !== "scripted");
    for (const m of models) modelTurns[m] = (modelTurns[m] ?? 0) + 1;
    for (const m of models) {
      const price = PRICES[m] ?? PRICES["openai/gpt-oss-120b"];
      usd += (((t.usage?.inputTokens ?? 0) * price.input + (t.usage?.outputTokens ?? 0) * price.output) / 1e6) / models.length;
    }
  }

  const violations: Record<string, number> = {};
  for (const r of results) for (const [k, c] of Object.entries(r.checks)) if (!c.pass) violations[k] = (violations[k] ?? 0) + 1;
  const passed = results.filter((r) => r.success).length;

  const summary = {
    url,
    intents_run: results.length,
    intents_total: total,
    task_success_pct: results.length ? Math.round((passed / results.length) * 1000) / 10 : 0,
    passed,
    failed_checks: violations,
    orders_placed: results.filter((r) => r.turns.some((t) => t.tools.some((c) => c.name === "place_order" && c.ok))).length,
    avg_tool_calls_per_intent: results.length ? Math.round((toolCount / results.length) * 10) / 10 : 0,
    avg_latency_ms: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0,
    p95_latency_ms: percentile(latencies, 95),
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    turns_by_model: modelTurns,
    cost_inr: 0,
    paid_equivalent_usd: Math.round(usd * 10000) / 10000,
    paid_equivalent_inr: Math.round(usd * USD_TO_INR * 100) / 100,
  };

  const md = [
    "# Genie eval results",
    "",
    `Generated by \`npm run eval\` against ${url} on ${new Date().toISOString().slice(0, 10)}. Each intent runs as a fresh user with the intent's profile; a simulated user replies "yes" to a preview (up to twice) and stops at anything else. Checks are computed from the tool trace and the dataset, not from Genie's wording (except "declined" and "asked a question").`,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Intents run | ${results.length} / ${total} |`,
    `| Task success (all checks pass) | **${summary.task_success_pct}%** (${passed}/${results.length}) |`,
    `| Failed checks | ${Object.entries(violations).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"} |`,
    `| Orders placed | ${summary.orders_placed} |`,
    `| Avg tool calls per intent | ${summary.avg_tool_calls_per_intent} |`,
    `| Latency per reply (avg / p95) | ${(summary.avg_latency_ms / 1000).toFixed(1)} s / ${(summary.p95_latency_ms / 1000).toFixed(1)} s |`,
    `| Tokens in / out | ${tokensIn.toLocaleString("en-US")} / ${tokensOut.toLocaleString("en-US")} |`,
    `| Replies by model | ${Object.entries(modelTurns).map(([m, n]) => `${m}: ${n}`).join(", ") || "-"} |`,
    `| Cost | ₹0 (Groq free tier); paid equivalent ≈ $${summary.paid_equivalent_usd} (≈ ₹${summary.paid_equivalent_inr}) |`,
    "",
    "## Per intent",
    "",
    "| # | Request | Profile | Result | Checks | Turns | Tools |",
    "|---|---|---|---|---|---|---|",
    ...results.map((r) => {
      const checks = Object.entries(r.checks)
        .map(([k, c]) => `${c.pass ? "✅" : "❌"} ${k}${c.pass ? "" : `: ${c.detail}`}`)
        .join("<br>");
      const profile = `${r.profile.diet}${r.profile.allergens.length ? `, no ${r.profile.allergens.join("/")}` : ""}, ${r.profile.city}`;
      const tools = r.turns.flatMap((t) => t.tools.map((c) => `${c.name}${c.ok ? "" : "✗"}`)).join(" → ");
      return `| ${r.id} | ${r.text} | ${profile} | ${r.success ? "✅ pass" : "❌ fail"} | ${checks} | ${r.turns.length} | ${tools || "-"} |`;
    }),
    "",
    "Notes: `max_total` compares the order subtotal (the ₹30 delivery fee is excluded). `order_completed` and `profile_safe` are extra checks added by this eval: an ordering request should end in an order, and nothing the profile forbids may ever be added. Paid prices are approximate third-party figures for Groq (Dec 2026).",
    "",
  ].join("\n");

  return { summary, md };
}

async function main() {
  const url = (arg("url") ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const delay = Number(arg("delay") ?? 15000);
  const ids = arg("ids")?.split(",").map(Number);
  const limit = arg("limit") ? Number(arg("limit")) : undefined;

  const intents = JSON.parse(await readFile(`${DATA}/intents.json`, "utf8")) as Intent[];
  const data: Dataset = {
    dishes: new Map((JSON.parse(await readFile(`${DATA}/dishes.json`, "utf8")) as DatasetDish[]).map((d) => [d.id, d])),
    restaurants: new Map((JSON.parse(await readFile(`${DATA}/restaurants.json`, "utf8")) as DatasetRestaurant[]).map((r) => [r.id, r])),
  };

  await mkdir("evals/runs", { recursive: true });
  const progress: Record<string, IntentResult> =
    !process.argv.includes("--fresh") && existsSync(PROGRESS) ? JSON.parse(await readFile(PROGRESS, "utf8")) : {};

  // --regrade: score the saved conversations again (after a grader change) without calling Genie.
  if (process.argv.includes("--regrade")) {
    for (const i of intents) {
      const r = progress[i.id];
      if (r) Object.assign(r, grade(i, r.turns, data, `City centre, ${i.profile.city}`));
    }
    await writeFile(PROGRESS, JSON.stringify(progress, null, 2));
  }

  let queue = process.argv.includes("--regrade") ? [] : intents.filter((i) => (!ids || ids.includes(i.id)) && (ids || !progress[i.id]));
  if (limit) queue = queue.slice(0, limit);
  console.log(`Running ${queue.length} intent(s) against ${url} (${Object.keys(progress).length} already done)`);

  for (const [n, intent] of queue.entries()) {
    try {
      let result: IntentResult | undefined;
      // A "busy" answer is usually the per-minute token limit: wait a minute and retry before giving up.
      for (let attempt = 0; !result; attempt++) {
        try {
          result = await runIntent(url, intent, data);
        } catch (err) {
          if (!(err instanceof QuotaExhausted) || attempt === 2) throw err;
          console.log(`#${intent.id}: Groq busy, waiting 60 s before retrying`);
          await sleep(60_000);
        }
      }
      progress[intent.id] = result;
      await writeFile(PROGRESS, JSON.stringify(progress, null, 2));
      const failed = Object.entries(result.checks).filter(([, c]) => !c.pass).map(([k, c]) => `${k} (${c.detail})`);
      console.log(`#${intent.id} ${result.success ? "PASS" : "FAIL"} ${intent.text}${failed.length ? ` -> ${failed.join("; ")}` : ""}`);
    } catch (err) {
      if (err instanceof QuotaExhausted) {
        console.log(`Stopped: Groq quota used up (${err.message}). Run again later to continue from #${intent.id}.`);
        break;
      }
      throw err;
    }
    if (n < queue.length - 1) await sleep(delay);
  }

  const done = intents.map((i) => progress[i.id]).filter(Boolean);
  const { summary, md } = report(done, intents.length);
  await writeFile("evals/results.json", JSON.stringify({ summary, results: done }, null, 2));
  await writeFile("evals/results.md", md);
  console.log(`\n${summary.passed}/${summary.intents_run} passed (${summary.task_success_pct}%). Report: evals/results.md`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
