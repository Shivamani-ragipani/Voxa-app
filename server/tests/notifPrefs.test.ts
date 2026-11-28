import { describe, it, expect } from "vitest";
import { setNotifPrefs, pushAllowed } from "../src/lib/notifPrefs.js";

const U = "user-prefs-1";

describe("notification preferences gate (server-side push enforcement)", () => {
  it("defaults to send when nothing is known", () => {
    expect(pushAllowed("never-seen", "talk").ok).toBe(true);
  });

  it("per-type toggles block only their own kind", () => {
    setNotifPrefs(U, { talks: false, pokes: true, requests: true, quietStart: "", quietEnd: "", tzOffsetMin: 330 });
    expect(pushAllowed(U, "talk")).toEqual({ ok: false, reason: "talks_off" });
    expect(pushAllowed(U, "poke").ok).toBe(true);
    expect(pushAllowed(U, "social").ok).toBe(true);
  });

  it("quiet hours block inside the window (user-local time, overnight wrap)", () => {
    setNotifPrefs(U, { talks: true, pokes: true, requests: true, quietStart: "22:00", quietEnd: "07:00", tzOffsetMin: 330 });
    const at2330IST = new Date(Date.UTC(2026, 0, 1, 18, 0)); // 23:30 IST
    const at1200IST = new Date(Date.UTC(2026, 0, 1, 6, 30)); // 12:00 IST
    const at0630IST = new Date(Date.UTC(2026, 0, 1, 1, 0));  // 06:30 IST
    expect(pushAllowed(U, "poke", at2330IST)).toEqual({ ok: false, reason: "quiet_hours" });
    expect(pushAllowed(U, "poke", at1200IST).ok).toBe(true);
    expect(pushAllowed(U, "talk", at0630IST)).toEqual({ ok: false, reason: "quiet_hours" });
  });

  it("equal start/end disables quiet hours", () => {
    setNotifPrefs(U, { talks: true, pokes: true, requests: true, quietStart: "22:00", quietEnd: "22:00", tzOffsetMin: 330 });
    const at2330IST = new Date(Date.UTC(2026, 0, 1, 18, 0));
    expect(pushAllowed(U, "talk", at2330IST).ok).toBe(true);
  });
});
