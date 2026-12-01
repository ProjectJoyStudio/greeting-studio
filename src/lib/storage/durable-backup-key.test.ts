import { describe, expect, it, vi } from "vitest";
vi.mock("./registry.server", () => ({ storageFor: () => null }));
import { isDurableBackupKey } from "./backup.server";
const U = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
describe("durable (SHA-256, auto-retried) backup keys", () => {
  it("includes system assets and excludes unsafe system paths", () => {
    for (const key of ["system/music/new.mp3", "system/ready-designs/cover/new.png", "system/videos/new.mp4"]) expect(isDurableBackupKey(key)).toBe(true);
    for (const key of ["system/music/../new.mp3", "system/music/%2e.mp3", "system/music//new.mp3", "system/", "system/music/"]) expect(isDurableBackupKey(key)).toBe(false);
  });
  it("covers Memory Book working/completed as before", () => {
    expect(isDurableBackupKey(`users/${U}/memory-book/${C}/working/a.jpg`)).toBe(true);
    expect(isDurableBackupKey(`users/${U}/memory-book/${C}/source/a.jpg`)).toBe(false);
  });
  it("covers new Create Card source/working/completed files only", () => {
    for (const s of ["source", "working", "completed"]) expect(isDurableBackupKey(`users/${U}/standard-card/${C}/${s}/a.png`)).toBe(true);
    expect(isDurableBackupKey(`users/${U}/live-card/${C}/source/a.png`)).toBe(true);
    for (const s of ["source", "working", "completed"]) expect(isDurableBackupKey(`users/${U}/personal-video-greeting/${C}/${s}/a.mp4`)).toBe(true);
    expect(isDurableBackupKey(`users/${U}/personal-video-greeting/not-a-project/source/a.png`)).toBe(false);
    expect(isDurableBackupKey(`users/${U}/voices/${C}/preview-1.mp3`)).toBe(true);
    expect(isDurableBackupKey(`users/${U}/voices/not-a-voice/preview-1.mp3`)).toBe(false);
    expect(isDurableBackupKey(`users/not-a-uuid/standard-card/${C}/source/a.png`)).toBe(false);
  });
});
