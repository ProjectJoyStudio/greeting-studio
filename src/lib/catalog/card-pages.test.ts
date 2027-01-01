import { describe, expect, it } from "vitest";

import type { PublicCatalogCard } from "@/lib/public-catalog.functions";
import { mergeCardPages } from "./card-pages";

const card = (id: string): PublicCatalogCard => ({
  id, internal_name: id, status: "published", is_hidden: false, is_archived: false, deleted_at: null,
  background: null, primary_occasion: null, additional: [], translations: [], text_designs: [],
});

describe("public catalog pages", () => {
  it("keeps server order across pages and never repeats a card", () => {
    const pages = [{ cards: [card("a"), card("b")] }, { cards: [card("b"), card("c")] }];
    expect(mergeCardPages(pages).map((c) => c.id)).toEqual(["a", "b", "c"]);
  });
});
