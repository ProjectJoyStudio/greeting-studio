import { describe, expect, it } from "vitest";
import { isOpenIncident, mayIncident, mayViewIncidents, validReason, type IncidentRights } from "./incidents";

const editor: IncidentRights = { superAdmin: false, role: "editor", permissions: [] };

describe("generator incident access", () => {
  it("shows incidents to an Editor only with an individual grant", () => {
    expect(mayViewIncidents(editor)).toBe(false);
    expect(mayViewIncidents({ ...editor, viewGranted: true })).toBe(true);
    expect(mayViewIncidents({ ...editor, permissions: ["incident_manage"] })).toBe(true);
    expect(mayViewIncidents({ superAdmin: false, role: "admin", permissions: [] })).toBe(true);
  });

  it("shows nothing to someone who is not staff", () => {
    expect(mayViewIncidents({ superAdmin: false, role: null, permissions: [] })).toBe(false);
  });

  it("requires a separate grant for each action; viewing gives none", () => {
    expect(mayIncident(editor, "incident_manage")).toBe(false);
    expect(mayIncident(editor, "incident_restrict")).toBe(false);
    const manager: IncidentRights = { ...editor, permissions: ["incident_manage"] };
    expect(mayIncident(manager, "incident_manage")).toBe(true);
    expect(mayIncident(manager, "incident_restrict")).toBe(false);
  });

  it("keeps full control with the Super Admin", () => {
    const owner: IncidentRights = { superAdmin: true, role: "super_admin", permissions: [] };
    expect(mayIncident(owner, "incident_manage")).toBe(true);
    expect(mayIncident(owner, "incident_restrict")).toBe(true);
  });

  it("ignores a permission left on someone who is no longer staff", () => {
    expect(mayIncident({ superAdmin: false, role: null, permissions: ["incident_restrict"] }, "incident_restrict")).toBe(false);
  });

  it("requires a reason for every staff action", () => {
    expect(validReason("  ")).toBe(false);
    expect(validReason("Провайдер подтвердил сбой")).toBe(true);
  });

  it("treats only review and investigation as open", () => {
    expect(isOpenIncident("requires_review")).toBe(true);
    expect(isOpenIncident("investigating")).toBe(true);
    expect(isOpenIncident("recovered")).toBe(false);
  });
});
