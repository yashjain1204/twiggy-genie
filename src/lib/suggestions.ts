import { CITIES, type City } from "@/lib/cities";
import { istMinutes } from "@/lib/commerce/hours";

// Suggestions based on the time of day (India time) and the live weather in the
// user's city (Open-Meteo: free, no API key). Used for the chat's suggestion chips
// and given to Genie as context. Weather is optional: if it can't be fetched,
// only the time of day is used.

export type MealSlot = "breakfast" | "lunch" | "evening" | "dinner" | "late_night";
export type Weather = { tempC: number; condition: "rain" | "storm" | "clear" | "cloudy" | "fog"; label: string };

const SLOT_LABEL: Record<MealSlot, string> = {
  breakfast: "breakfast time",
  lunch: "lunch time",
  evening: "evening snack time",
  dinner: "dinner time",
  late_night: "late night",
};

export function mealSlot(now = new Date()): MealSlot {
  const h = istMinutes(now) / 60;
  if (h >= 6 && h < 11) return "breakfast";
  if (h >= 11 && h < 16) return "lunch";
  if (h >= 16 && h < 19) return "evening";
  if (h >= 19 && h < 23) return "dinner";
  return "late_night";
}

/** WMO weather codes (as used by Open-Meteo) to a few kinds that matter for food. */
export function weatherFromCode(code: number, tempC: number): Weather {
  const t = Math.round(tempC);
  if (code >= 95) return { tempC: t, condition: "storm", label: `${t}°C, thunderstorms` };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { tempC: t, condition: "rain", label: `${t}°C, raining` };
  if (code === 45 || code === 48) return { tempC: t, condition: "fog", label: `${t}°C, foggy` };
  if (code >= 1 && code <= 3) return { tempC: t, condition: "cloudy", label: `${t}°C, cloudy` };
  return { tempC: t, condition: "clear", label: `${t}°C, clear` };
}

const cache = new Map<string, { at: number; weather: Weather | null }>();
const CACHE_MS = 15 * 60_000;

/** Current weather in the city; null if Open-Meteo doesn't answer within 3 s. */
export async function cityWeather(city: string): Promise<Weather | null> {
  const coords = CITIES[city as City];
  if (!coords) return null;
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.weather;
  let weather: Weather | null = null;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const { current } = (await res.json()) as { current?: { temperature_2m: number; weather_code: number } };
      if (current) weather = weatherFromCode(current.weather_code, current.temperature_2m);
    }
  } catch {
    // no weather: suggestions fall back to the time of day
  }
  cache.set(city, { at: Date.now(), weather });
  return weather;
}

/**
 * True when the user asks Genie to pick or suggest. Only then does Genie get the time/weather
 * hint: with it, models stopped asking their clarifying question for vague requests.
 */
export function wantsSuggestion(text: string): boolean {
  return /\b(suggest|recommend|what should i (eat|order|have)|what to (eat|order)|surprise me|you (choose|pick|decide)|anything good|kuch bhi|kya khau|kya khaun|weather|rain|raining|cold|chilly|hot (day|outside|weather)|late night|breakfast|lunch|dinner|snack)\b/i.test(
    text,
  );
}

/** One line for Genie's instructions: what to favour right now, and why. */
export function contextHint(slot: MealSlot, weather: Weather | null, city: string): string {
  const parts = [`It's ${SLOT_LABEL[slot]}`];
  if (weather) parts.push(`weather in ${city}: ${weather.label}`);
  const favour: string[] = [];
  if (slot === "breakfast") favour.push("South Indian breakfast dishes (idli, dosa, upma, vada)");
  if (slot === "lunch") favour.push("filling meals (thali, biryani, rice dishes)");
  if (slot === "evening") favour.push("street food snacks");
  if (slot === "dinner") favour.push("hearty mains");
  if (slot === "late_night") favour.push("only restaurants still within their opening hours (search with within_hours_now: true)");
  if (weather && (weather.condition === "rain" || weather.condition === "storm" || weather.tempC <= 18)) favour.push("hot, spicy comfort food (spice_min 3)");
  if (weather && weather.tempC >= 33) favour.push("light, cooling dishes (salads, healthy bowls, desserts) and low spice");
  return `${parts.join("; ")}. The user wants a suggestion that fits the moment: favour ${favour.join(", and ")}, and say why in a few words (e.g. "It's raining, so something hot and spicy?"). Never let this override what the user asked for.`;
}

/** Suggestion chips for the empty chat, plus a short context line to show above them. */
export function suggestionChips(slot: MealSlot, weather: Weather | null, budget: number): { context: string; chips: string[] } {
  const chips: string[] = [];
  if (weather && (weather.condition === "rain" || weather.condition === "storm")) chips.push("It's raining: something hot and spicy");
  else if (weather && weather.tempC >= 33) chips.push("It's hot out: something light and cooling");
  else if (weather && weather.tempC <= 18) chips.push("It's chilly: something warm and spicy");

  const bySlot: Record<MealSlot, string> = {
    breakfast: "A South Indian breakfast, idli or dosa",
    lunch: `A filling lunch under ₹${Math.min(budget, 350)}`,
    evening: "An evening street-food snack",
    dinner: `Dinner for tonight under ₹${budget}`,
    late_night: "Late-night food from places still open",
  };
  chips.push(bySlot[slot], "A dessert that arrives in 30 minutes", "My usual, please", "Where is my last order?");

  const icon = !weather ? "🕒" : weather.condition === "rain" || weather.condition === "storm" ? "🌧️" : weather.tempC >= 33 ? "☀️" : weather.condition === "cloudy" ? "⛅" : "🌤️";
  const context = `${icon} ${SLOT_LABEL[slot][0].toUpperCase()}${SLOT_LABEL[slot].slice(1)}${weather ? ` · ${weather.label}` : ""}`;
  return { context, chips };
}
