import { getUserFromRequest } from "@/lib/auth/session";
import { CommerceError, trackOrder, type OrderView } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const CHECK_EVERY_MS = 3000;
const STREAM_FOR_MS = 55_000; // under Vercel's 60 s limit; the browser's EventSource reconnects by itself
const FINAL = new Set(["DELIVERED", "CANCELLED"]);

/**
 * Server-Sent Events: sends the order whenever its status or minutes remaining
 * change, and a final "done" event once it is delivered or cancelled.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, "Not logged in");
  const { id } = await params;

  let first: OrderView;
  try {
    first = await trackOrder(user, id);
  } catch (err) {
    if (err instanceof CommerceError) return jsonError(404, err.message);
    throw err;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const stopAt = Date.now() + STREAM_FOR_MS;
      let order = first;
      let lastKey = "";

      controller.enqueue(encoder.encode("retry: 3000\n\n"));
      try {
        while (!req.signal.aborted) {
          const key = `${order.status}:${order.minutes_remaining}`;
          if (key !== lastKey) {
            send("order", order);
            lastKey = key;
          }
          if (FINAL.has(order.status)) {
            send("done", { status: order.status });
            break;
          }
          if (Date.now() >= stopAt) break;
          await new Promise((r) => setTimeout(r, CHECK_EVERY_MS));
          order = await trackOrder(user, id); // re-read: the order may have been cancelled meanwhile
        }
      } catch (err) {
        console.error("[order stream]", err);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
