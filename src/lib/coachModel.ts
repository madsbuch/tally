/**
 * Which model the coach runs on, and how hard it thinks.
 *
 * The coach used to share the photo analyser's model, which has to be a
 * vision model. The coach only ever reads text, so it gets its own setting
 * and can run on something cheaper.
 */
import { getSetting } from "./db";
import { DEFAULT_VISION_MODEL, SETTING_KEYS } from "./types";

/** Reasoning effort sent to OpenRouter; "" leaves the model at its default. */
export type CoachReasoning = "" | "low" | "none";

export const COACH_REASONING_OPTIONS: { value: CoachReasoning; label: string }[] = [
  { value: "", label: "Model default" },
  { value: "low", label: "Low" },
  { value: "none", label: "Off" },
];

async function setting(key: string): Promise<string> {
  return ((await getSetting(key).catch(() => null)) ?? "").trim();
}

/** The coach's model, falling back to the vision model. */
export async function coachModel(): Promise<string> {
  const [coach, vision] = await Promise.all([
    setting(SETTING_KEYS.coachModel),
    setting(SETTING_KEYS.visionModel),
  ]);
  return coach || vision || DEFAULT_VISION_MODEL;
}

export function parseCoachReasoning(raw: string | null | undefined): CoachReasoning {
  return raw === "low" || raw === "none" ? raw : "";
}

export async function coachReasoning(): Promise<CoachReasoning> {
  return parseCoachReasoning(await setting(SETTING_KEYS.coachReasoning));
}
