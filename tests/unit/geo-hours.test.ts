import { describe, expect, it } from "vitest";
import { distanceKm, travelMinutes } from "@/lib/commerce/geo";
import { withinOpenHours } from "@/lib/commerce/hours";
import { CITIES } from "@/lib/cities";

describe("distance and travel time", () => {
  it("Bengaluru to Mumbai is roughly 840 km", () => {
    const km = distanceKm(CITIES.Bengaluru, CITIES.Mumbai);
    expect(km).toBeGreaterThan(820);
    expect(km).toBeLessThan(860);
  });

  it("same point is 0 km", () => {
    expect(distanceKm(CITIES.Pune, CITIES.Pune)).toBe(0);
  });

  it("travel at 20 km/h, rounded up", () => {
    expect(travelMinutes(10)).toBe(30);
    expect(travelMinutes(0.1)).toBe(1);
    expect(travelMinutes(0)).toBe(0);
  });
});

// Times below are given in UTC; IST = UTC + 5:30.
const ist = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 0, 15, h, m) - 330 * 60_000);
};

describe("opening hours (IST)", () => {
  it("normal range 10:00-23:00", () => {
    expect(withinOpenHours("10:00-23:00", ist("09:59"))).toBe(false);
    expect(withinOpenHours("10:00-23:00", ist("10:00"))).toBe(true);
    expect(withinOpenHours("10:00-23:00", ist("22:59"))).toBe(true);
    expect(withinOpenHours("10:00-23:00", ist("23:00"))).toBe(false);
  });

  it("overnight range 18:00-02:00", () => {
    expect(withinOpenHours("18:00-02:00", ist("17:59"))).toBe(false);
    expect(withinOpenHours("18:00-02:00", ist("18:00"))).toBe(true);
    expect(withinOpenHours("18:00-02:00", ist("23:30"))).toBe(true);
    expect(withinOpenHours("18:00-02:00", ist("01:59"))).toBe(true);
    expect(withinOpenHours("18:00-02:00", ist("02:00"))).toBe(false);
    expect(withinOpenHours("18:00-02:00", ist("12:00"))).toBe(false);
  });
});
