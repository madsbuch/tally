import { beforeEach, describe, expect, test } from "bun:test";
import { sqlite } from "./testDb";

// Sex, height and age: what Settings keeps, how the age counts on, and the
// coach setting them — on a real database.
const person = await import("../src/lib/person");
const db = await import("../src/lib/db");
const { SETTING_KEYS } = await import("../src/lib/types");

const KEYS = [SETTING_KEYS.sex, SETTING_KEYS.heightCm, SETTING_KEYS.ageFrom];

beforeEach(() => {
  for (const key of KEYS) sqlite.query("DELETE FROM settings WHERE key = ?").run(key);
});

describe("an age counts on by itself", () => {
  // Spec: SET-4
  test("it goes up on the anniversary of the day it was set, not before", () => {
    const from = person.ageFromDay(38, "2026-12-30");
    expect(from).toBe("1988-12-30");
    if (from == null) throw new Error("no day to count from");
    expect(person.ageOn(from, "2026-12-30")).toBe(38);
    expect(person.ageOn(from, "2027-01-01")).toBe(38);
    expect(person.ageOn(from, "2027-12-29")).toBe(38);
    expect(person.ageOn(from, "2027-12-30")).toBe(39);
    expect(person.ageOn(from, "2036-12-30")).toBe(48);
  });

  // Spec: SET-4
  test("set on the 29th of February, it counts from the 28th", () => {
    const from = person.ageFromDay(30, "2028-02-29");
    expect(from).toBe("1998-02-28");
    if (from == null) throw new Error("no day to count from");
    expect(person.ageOn(from, "2028-02-29")).toBe(30);
    expect(person.ageOn(from, "2029-02-27")).toBe(30);
    expect(person.ageOn(from, "2029-02-28")).toBe(31);
  });

  test("a day that isn't one gives no age", () => {
    expect(person.ageOn("1988-02-31", "2026-12-30")).toBeNull();
    expect(person.ageOn("soon", "2026-12-30")).toBeNull();
    expect(person.ageOn("2030-01-01", "2026-12-30")).toBeNull();
  });
});

describe("what Settings keeps", () => {
  // Spec: SET-3
  test("nothing is set to begin with, and each can be set and cleared on its own", async () => {
    expect(await person.loadPerson("2026-12-30")).toEqual({ sex: null, heightCm: null, ageYears: null });

    expect(await person.savePerson({ heightCm: 182.6 }, "2026-12-30")).toEqual({
      sex: null,
      heightCm: 183,
      ageYears: null,
    });
    expect(await person.savePerson({ sex: "female", ageYears: 41 }, "2026-12-30")).toEqual({
      sex: "female",
      heightCm: 183,
      ageYears: 41,
    });
    expect(await person.savePerson({ sex: null }, "2026-12-30")).toEqual({
      sex: null,
      heightCm: 183,
      ageYears: 41,
    });
    expect(await person.savePerson({ heightCm: null, ageYears: null }, "2026-12-30")).toEqual(person.NOBODY);
    for (const key of KEYS) expect(await db.getSetting(key)).toBeNull();
  });

  // Spec: SET-4
  test("the age is read on the day asked for", async () => {
    await person.savePerson({ ageYears: 38 }, "2026-12-30");
    expect((await person.loadPerson("2027-06-01")).ageYears).toBe(38);
    expect((await person.loadPerson("2027-12-30")).ageYears).toBe(39);
  });

  // Spec: SET-4
  test("saying the age it already shows doesn't move the day it counts from", async () => {
    await person.savePerson({ ageYears: 38 }, "2026-12-30");
    await person.savePerson({ ageYears: 38 }, "2027-06-01");
    expect(await db.getSetting(SETTING_KEYS.ageFrom)).toBe("1988-12-30");
    await person.savePerson({ ageYears: 40 }, "2027-06-01");
    expect(await db.getSetting(SETTING_KEYS.ageFrom)).toBe("1987-06-01");
  });

  test("a value nobody has is refused, and nothing changes", async () => {
    await person.savePerson({ sex: "male", heightCm: 180, ageYears: 30 }, "2026-12-30");
    await expect(person.savePerson({ sex: "male", heightCm: 18 }, "2026-12-30")).rejects.toThrow(/height/);
    await expect(person.savePerson({ heightCm: 170, ageYears: 300 }, "2026-12-30")).rejects.toThrow(/age/);
    expect(await person.loadPerson("2026-12-30")).toEqual({ sex: "male", heightCm: 180, ageYears: 30 });
  });

  test("what's stored but can't be read counts as not set", async () => {
    await db.setSetting(SETTING_KEYS.sex, "other");
    await db.setSetting(SETTING_KEYS.heightCm, "tall");
    await db.setSetting(SETTING_KEYS.ageFrom, "1988-13-40");
    expect(await person.loadPerson("2026-12-30")).toEqual(person.NOBODY);
  });
});

describe("the coach", () => {
  // Spec: COA-9
  test("sets what it is told, leaves the rest, and clears with null", async () => {
    const { executeAssistantTool } = await import("../src/lib/assistant");
    expect(await executeAssistantTool("set_profile", { sex: " Male", height_cm: "183" })).toBe(
      '{"profile":{"sex":"male","height_cm":183,"age_years":null}}',
    );
    expect(await executeAssistantTool("set_profile", { age_years: 38 })).toBe(
      '{"profile":{"sex":"male","height_cm":183,"age_years":38}}',
    );
    expect(await executeAssistantTool("set_profile", { height_cm: null })).toBe(
      '{"profile":{"sex":"male","height_cm":null,"age_years":38}}',
    );
    expect(await person.loadPerson()).toEqual({ sex: "male", heightCm: null, ageYears: 38 });
  });

  // Spec: COA-9
  test("is told why a value won't do", async () => {
    const { executeAssistantTool } = await import("../src/lib/assistant");
    await expect(executeAssistantTool("set_profile", {})).rejects.toThrow(/at least one/);
    await expect(executeAssistantTool("set_profile", { sex: "man" })).rejects.toThrow(/male or female/);
    await expect(executeAssistantTool("set_profile", { height_cm: 1.83 })).rejects.toThrow(/100 to 250/);
    await expect(executeAssistantTool("set_profile", { age_years: "old" })).rejects.toThrow(/10 to 120/);
    expect(await person.loadPerson()).toEqual(person.NOBODY);
  });

  // Spec: COA-9
  test("reads them in its digest, set or not", async () => {
    const { buildCoachDigest, renderCoachDigest } = await import("../src/lib/coach");
    expect(renderCoachDigest(await buildCoachDigest("2026-12-30"))).toContain(
      "Sex not set, height not set, age not set.",
    );
    await person.savePerson({ sex: "female", heightCm: 168, ageYears: 52 }, "2026-12-30");
    expect(renderCoachDigest(await buildCoachDigest("2026-12-30"))).toContain("Sex female, height 168 cm, age 52.");
  });

  test("and the Body tab's profile carries them", async () => {
    const { loadProfile } = await import("../src/lib/body");
    await person.savePerson({ sex: "male", heightCm: 183, ageYears: 38 });
    const profile = await loadProfile();
    expect([profile.sex, profile.heightCm, profile.ageYears]).toEqual(["male", 183, 38]);
  });
});
