import { describe, expect, it } from "vitest";
import { speakable } from "@/app/chat/voice";

describe("speakable", () => {
  it("reads rupee amounts naturally and drops markdown", () => {
    expect(speakable("**Total: ₹2,310** · ETA ~38 min\n- [track](/x)")).toBe("Total: 2,310 rupees · ETA ~38 min - track");
  });
});
