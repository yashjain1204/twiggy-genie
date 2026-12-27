import { describe, expect, it } from "vitest";
import { contextHint, mealSlot, suggestionChips, wantsSuggestion, weatherFromCode } from "@/lib/suggestions";

// India time = UTC + 5:30
const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 27, h, m) - 5.5 * 3600_000);

describe("mealSlot (India time)", () => {
  it.each([
    [8, "breakfast"],
    [13, "lunch"],
    [17, "evening"],
    [21, "dinner"],
    [0, "late_night"],
    [23, "late_night"],
    [5, "late_night"],
  ] as const)("%i:00 is %s", (h, slot) => expect(mealSlot(ist(h))).toBe(slot));
});

describe("weatherFromCode", () => {
  it("maps WMO codes", () => {
    expect(weatherFromCode(63, 24.4).condition).toBe("rain");
    expect(weatherFromCode(81, 26).condition).toBe("rain");
    expect(weatherFromCode(95, 27).condition).toBe("storm");
    expect(weatherFromCode(0, 35).label).toBe("35°C, clear");
  });
});

describe("suggestions", () => {
  it("rain at dinner: a hot-and-spicy chip first, a dinner chip within budget", () => {
    const { context, chips } = suggestionChips("dinner", weatherFromCode(63, 24), 500);
    expect(chips[0]).toMatch(/raining/);
    expect(chips).toContain("Dinner for tonight under ₹500");
    expect(context).toMatch(/Dinner time · 24°C, raining/);
  });

  it("no weather: falls back to the time of day only", () => {
    const { context, chips } = suggestionChips("breakfast", null, 400);
    expect(chips[0]).toMatch(/breakfast/);
    expect(context).toBe("🕒 Breakfast time");
  });

  it("wantsSuggestion: explicit asks and the weather chips, not vague requests", () => {
    expect(wantsSuggestion("suggest something for dinner")).toBe(true);
    expect(wantsSuggestion("It's raining: something hot and spicy")).toBe(true);
    expect(wantsSuggestion("kuch bhi chalega, surprise me")).toBe(true);
    expect(wantsSuggestion("something nice")).toBe(false);
    expect(wantsSuggestion("make it two")).toBe(false);
  });

  it("Genie's hint: late night asks for restaurants within their hours; heat favours light food", () => {
    expect(contextHint("late_night", null, "Pune")).toMatch(/within_hours_now: true/);
    expect(contextHint("lunch", weatherFromCode(0, 36), "Delhi")).toMatch(/light, cooling/);
  });
});
