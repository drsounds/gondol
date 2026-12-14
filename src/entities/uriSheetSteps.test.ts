import { describe, expect, it } from "bun:test";
import { registerEntityRoutes, toInternalPath, toPublicPath } from "./uri";

registerEntityRoutes({ supplier: { slug: "supplier", edit: (key: string) => `/suppliers/${key}/edit` } } as never);

describe("edit sheet steps in public paths", () => {
  it("keeps the step when going public and back", () => {
    expect(toPublicPath("/suppliers/acme/edit/payment")).toBe("/supplier/acme/edit/payment");
    expect(toInternalPath("/supplier/acme/edit/payment")).toBe("/suppliers/acme/edit/payment");
    expect(toPublicPath("/suppliers/acme/edit")).toBe("/supplier/acme/edit");
    expect(toInternalPath("/supplier/acme/edit")).toBe("/suppliers/acme/edit");
    expect(toInternalPath("/supplier/acme/books/x")).toBe("/supplier/acme/books/x");
  });
});
