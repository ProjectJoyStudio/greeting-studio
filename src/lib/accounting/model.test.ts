// Order 35: the access rules of the accounting section, as the owner stated them.
import { describe, expect, it } from "vitest";
import {
  ACCOUNTING_PERMISSIONS, ACCOUNTING_SECTIONS, NATURE_CLASS, NO_ACCOUNTING_RIGHTS, hasAccounting, inAccounting, sectionState,
  type AccountingRights,
} from "./model";

describe("accounting access", () => {
  it("gives the Super Admin every permission without any grant", () => {
    const owner: AccountingRights = { superAdmin: true, permissions: [] };
    for (const permission of ACCOUNTING_PERMISSIONS) expect(hasAccounting(owner, permission)).toBe(true);
    expect(inAccounting(owner)).toBe(true);
    expect(sectionState(owner, "settings")).toBe("open");
  });

  it("gives anyone else only the permissions granted individually", () => {
    const accountant: AccountingRights = { superAdmin: false, permissions: ["view_income", "export_reports"] };
    expect(hasAccounting(accountant, "view_income")).toBe(true);
    expect(hasAccounting(accountant, "view_expenses")).toBe(false);
    expect(hasAccounting(accountant, "manage_settings")).toBe(false);
    expect(sectionState(accountant, "settings")).toBe("no_access");
    expect(sectionState(accountant, "expenses")).toBe("no_access");
  });

  it("lets nobody in without a grant", () => {
    expect(inAccounting(NO_ACCOUNTING_RIGHTS)).toBe(false);
    for (const permission of ACCOUNTING_PERMISSIONS) expect(hasAccounting(NO_ACCOUNTING_RIGHTS, permission)).toBe(false);
  });

  it("never opens a subsection that is not built, even with its permission stored", () => {
    const granted: AccountingRights = { superAdmin: false, permissions: [...ACCOUNTING_PERMISSIONS] };
    for (const section of ACCOUNTING_SECTIONS) {
      if (!section.available) expect(sectionState(granted, section.key)).toBe("unavailable");
    }
    // Order 35.5: all six subsections are built; the Super Admin opens each of them without any grant.
    for (const section of ACCOUNTING_SECTIONS) expect(sectionState({ superAdmin: true, permissions: [] }, section.key)).toBe("open");
    expect(sectionState({ superAdmin: false, permissions: ["view_income"] }, "overview")).toBe("no_access");
  });
});

describe("financial record kinds", () => {
  it("keeps internal credits out of monetary income", () => {
    expect(NATURE_CLASS.internal_credits).toBe("internal");
    expect(NATURE_CLASS.charity_credit_equivalent).toBe("internal");
    expect(NATURE_CLASS.monetary_income).toBe("money_in");
  });
  it("keeps a provider top-up apart from the cost of using the same funds", () => {
    expect(NATURE_CLASS.provider_topup).toBe("money_out");
    expect(NATURE_CLASS.provider_reported_expense).toBe("cost");
    expect(NATURE_CLASS.estimated_cost).toBe("cost");
  });
});
