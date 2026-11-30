import { describe, expect, it } from "vitest";

import { liveAnimationPrice, pvgFinalPrice, PRODUCT_TARIFF_DEFAULTS, validRetention, validTariff } from "./products";
import { attemptState } from "@/lib/greeting-card/attempts";

describe("product pricing rules", () => {
  it("starting values equal the prices in effect before Admin control", () => {
    expect(PRODUCT_TARIFF_DEFAULTS.create_card).toEqual({ attempt_pack_credits: 4, attempts_per_pack: 3 });
    expect(PRODUCT_TARIFF_DEFAULTS.pvg.final_per_second).toBe(1);
    expect(PRODUCT_TARIFF_DEFAULTS.pvg.final_regeneration).toBe(5);
  });
  it("live animation price follows the saved price per supported length", () => {
    const p = { ...PRODUCT_TARIFF_DEFAULTS.live_card, animation_5s: 9 };
    expect(liveAnimationPrice(p, 3, false)).toBe(2);
    expect(liveAnimationPrice(p, 5, false)).toBe(9);
    expect(liveAnimationPrice(p, 7, false)).toBe(6);
    expect(liveAnimationPrice(p, 7, true)).toBe(2);
  });
  it("PVG final price is seconds × saved per-second price within 5–15 s", () => {
    const p = { ...PRODUCT_TARIFF_DEFAULTS.pvg, final_per_second: 2 };
    expect(pvgFinalPrice(p, 10, false)).toBe(20);
    expect(pvgFinalPrice(p, 30, false)).toBe(30);
    expect(pvgFinalPrice(p, 1, false)).toBe(10);
    expect(pvgFinalPrice(p, 10, true)).toBe(5);
  });
  it("rejects negative, zero (for paid prices) and fractional values", () => {
    expect(validTariff("attempt_pack_credits", -1)).toBe(false);
    expect(validTariff("attempt_pack_credits", 0)).toBe(false);
    expect(validTariff("attempt_pack_credits", 1.5)).toBe(false);
    expect(validTariff("max_regenerations", 0)).toBe(true);
    expect(validTariff("attempts_per_pack", 21)).toBe(false);
  });
  it("retention accepts empty (not set) and bounded whole numbers", () => {
    expect(validRetention("drafts_days", null)).toBe(true);
    expect(validRetention("drafts_days", 0)).toBe(false);
    expect(validRetention("delivery_safety_hours", 721)).toBe(false);
    // PVG finished films: retention may never end before the 7-day access period.
    expect(validRetention("delivered_days", 6, "pvg")).toBe(false);
    expect(validRetention("delivered_days", 7, "pvg")).toBe(true);
    expect(validRetention("delivered_days", 6, "live_card")).toBe(true);
  });
  it("purchased attempts stay as recorded when the package size changes", () => {
    const s = attemptState(1, 1, 0, { attempts: 3, credits: 4 });
    expect(s.allowed).toBe(3);
    expect(s.remaining).toBe(2);
    expect(s.spent).toBe(4);
  });
});
