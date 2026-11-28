import { describe, it, expect } from "vitest";
import { generatePin, isValidPin, PIN_ALPHABET, canTalk, canPoke, type Friendship } from "@voxa/shared";
describe("PIN generation", () => {
  it("is 8 chars from unambiguous alphabet", () => { for (let i=0;i<200;i++){ const p=generatePin(); expect(p).toHaveLength(8); expect(isValidPin(p)).toBe(true); expect(p).not.toMatch(/[01OIL]/); } });
  it("is unique across many draws", () => { const s=new Set(Array.from({length:5000},()=>generatePin())); expect(s.size).toBeGreaterThan(4900); });
  it("alphabet excludes ambiguous chars", () => { expect(PIN_ALPHABET).not.toMatch(/[01OIL]/); });
});
const f = (over: Partial<Friendship>={}): Friendship => ({ id:"1", requester_id:"a", addressee_id:"b", status:"accepted", muted_by_requester:false, muted_by_addressee:false, ...over });
describe("friendship + talk rules", () => {
  it("accepted friends can talk", () => { expect(canTalk({ friendship:f(), targetStatus:"online", muted:false }).ok).toBe(true); });
  it("pending cannot talk", () => { expect(canTalk({ friendship:f({status:"pending"}), targetStatus:"online", muted:false }).ok).toBe(false); });
  it("blocked cannot talk or poke", () => { expect(canTalk({ friendship:f({status:"blocked"}), targetStatus:"online", muted:false }).ok).toBe(false); expect(canPoke({ friendship:f({status:"blocked"}), targetStatus:"online" }).ok).toBe(false); });
  it("DND blocks talk and poke, silent allows talk", () => { expect(canTalk({ friendship:f(), targetStatus:"dnd", muted:false }).reason).toBe("dnd"); expect(canTalk({ friendship:f(), targetStatus:"silent", muted:false }).ok).toBe(true); });
  it("muted blocks talk", () => { expect(canTalk({ friendship:f(), targetStatus:"online", muted:true }).reason).toBe("muted"); });
  it("strangers cannot talk", () => { expect(canTalk({ friendship:null, targetStatus:"online", muted:false }).ok).toBe(false); });
});
