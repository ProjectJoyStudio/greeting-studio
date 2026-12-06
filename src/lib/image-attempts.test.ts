// Mocked orchestration coverage only; PostgreSQL locking and provider behaviour require separate approval.
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mock.rpc } }));
import { withImageAttempt, type ImageAttempt } from "./image-attempts.server";

type Result = { ok: true; cardId: string } | { ok: false; errorCode: string; errorMessage: string };
const id = "bc2b4fb0-59b1-4e77-9c62-6176f54253f8";
const token = "28c3b774-105b-4b6e-a4bb-a0506de6d77b";
const base = {
  userId: "6e4c1ea1-e42b-47c6-bd64-cf58b4ded7c3", product: "create_card" as const,
  sessionKey: "existing-order", requestId: id, identity: { prompt: "existing image" },
};
const success: Result = { ok: true, cardId: id };
const failure: Result = { ok: false, errorCode: "generation_failed", errorMessage: "No usable image" };

beforeEach(() => {
  mock.rpc.mockReset();
  let state = "reserved";
  mock.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "reserve_image_attempt") return { data: { ok: true, fresh: true, id, state, claimToken: token }, error: null };
    const action = args["_action"];
    if (action === "submit") state = "submitting";
    if (action === "consume") state = "consumed";
    if (action === "release") state = "released";
    if (action === "uncertain") state = "uncertain";
    if (action === "retry_rejected") state = "reserved";
    return { data: { ok: true, state }, error: null };
  });
});

describe("durable image attempt orchestration", () => {
  it("never renders without a successful reservation", async () => {
    mock.rpc.mockResolvedValueOnce({ data: { ok: false, error: "attempt_limit" }, error: null });
    const run = vi.fn(async (): Promise<Result> => success);
    const result = await withImageAttempt({ ...base, run, replay: run });
    expect(result).toMatchObject({ ok: false, errorCode: "attempt_limit" });
    expect(run).not.toHaveBeenCalled();
  });

  it("does not render a duplicate active request", async () => {
    mock.rpc.mockResolvedValueOnce({ data: { ok: true, fresh: false, id, state: "submitting" }, error: null });
    const run = vi.fn(async (): Promise<Result> => success);
    const result = await withImageAttempt({ ...base, run, replay: run });
    expect(result).toMatchObject({ ok: false, errorCode: "generation_pending" });
    expect(run).not.toHaveBeenCalled();
  });

  it("replays the exact stored image without another provider submission", async () => {
    mock.rpc.mockResolvedValueOnce({ data: { ok: true, fresh: false, id, state: "consumed" }, error: null });
    const run = vi.fn(async (): Promise<Result> => success);
    const replay = vi.fn(async (): Promise<Result> => success);
    expect(await withImageAttempt({ ...base, run, replay })).toEqual(success);
    expect(replay).toHaveBeenCalledWith(id);
    expect(run).not.toHaveBeenCalled();
  });

  it("fences submission before rendering and completes without the legacy second deduction", async () => {
    const render = vi.fn(async () => {
      expect(mock.rpc).toHaveBeenCalledWith("settle_image_attempt", expect.objectContaining({ _action: "submit", _claim_token: token }));
      return "usable-image";
    });
    const run = async (attempt: ImageAttempt): Promise<Result> => {
      await attempt.provider("existing-generator", render);
      return success;
    };
    expect(await withImageAttempt({ ...base, run, replay: async () => success })).toEqual(success);
    expect(render).toHaveBeenCalledTimes(1);
    expect(mock.rpc.mock.calls.filter(([name]) => name === "consume_card_attempt" || name === "consume_live_card_attempt")).toHaveLength(0);
    expect(mock.rpc.mock.calls.filter(([, args]) => args["_action"] === "consume")).toHaveLength(1);
  });

  it("returns a pre-submission failed attempt without an external render", async () => {
    const result = await withImageAttempt({ ...base, run: async (): Promise<Result> => failure, replay: async () => success });
    expect(result).toEqual(failure);
    expect(mock.rpc).toHaveBeenCalledWith("settle_image_attempt", expect.objectContaining({ _action: "release" }));
    expect(mock.rpc.mock.calls.filter(([, args]) => args["_action"] === "submit")).toHaveLength(0);
  });

  it("holds an uncertain provider response and never releases it", async () => {
    const run = async (attempt: ImageAttempt): Promise<Result> => {
      await attempt.provider("existing-generator", async () => { throw new Error("lost response"); });
      return success;
    };
    const result = await withImageAttempt({ ...base, run, replay: async () => success });
    expect(result).toMatchObject({ ok: false, errorCode: "generation_uncertain" });
    expect(mock.rpc).toHaveBeenCalledWith("settle_image_attempt", expect.objectContaining({ _action: "uncertain" }));
    expect(mock.rpc.mock.calls.filter(([, args]) => args["_action"] === "release" || args["_action"] === "retry_rejected")).toHaveLength(0);
  });

  it("releases a confirmed terminal failure without requesting a backup", async () => {
    const render = vi.fn(async () => { throw { code: "generation_failed", attemptOutcome: "failed" }; });
    const run = async (attempt: ImageAttempt): Promise<Result> => {
      await attempt.provider("existing-generator", render);
      return success;
    };
    expect(await withImageAttempt({ ...base, run, replay: async () => success })).toMatchObject({ ok: false, errorCode: "generation_failed" });
    expect(render).toHaveBeenCalledTimes(1);
    expect(mock.rpc).toHaveBeenCalledWith("settle_image_attempt", expect.objectContaining({ _action: "release", _outcome: "failed" }));
  });

  it("recovers a stored result after a presentation failure instead of generating again", async () => {
    const replay = vi.fn(async (): Promise<Result> => success);
    const run = async (attempt: ImageAttempt): Promise<Result> => {
      await attempt.consume();
      throw new Error("signing interrupted");
    };
    // A terminal reservation remains consumed during a repeated settlement.
    mock.rpc.mockImplementation(async (name: string) => name === "reserve_image_attempt"
      ? { data: { ok: true, fresh: true, id, state: "reserved", claimToken: token }, error: null }
      : { data: { ok: true, state: "consumed" }, error: null });
    expect(await withImageAttempt({ ...base, run, replay })).toEqual(success);
    expect(replay).toHaveBeenCalledTimes(1);
  });
});