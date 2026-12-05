import { describe, expect, test } from "bun:test";
import { parseManifest } from "../apps/manifest";
import { fileUrlProblem, isPrivateAddress, openFile, storageObjectUrl } from "../../supabase/functions/_shared/resolverFiles";
import { checkPackage, deliveryDestinations, finishedFiles, liveDeliveries, packageHash, rowDeliversType, trackedTransfer, type DeliveredFile, type DeliveryPackage } from "./delivery";

const pack: DeliveryPackage = {
  title: "Waterloo",
  data: { title: "Waterloo", tracks: [{ number: 1 }] },
  files: [
    { key: "cover", role: "cover", name: "cover.jpg", url: "https://cdn.example.com/cover.jpg" },
    { key: "track-01", role: "audio", name: "01.flac", url: "https://cdn.example.com/01.flac", sizeBytes: 5 },
  ],
};

const manifest = (resolver: Record<string, unknown>) => ({
  id: "x",
  slug: "x",
  name: { en: "X" },
  description: { en: "X" },
  iconName: "truck",
  defaultFeatureId: "x",
  features: [{ id: "x", name: { en: "X" }, description: { en: "X" }, path: "x", iconName: "truck" }],
  resolvers: [{ id: "r", name: "R", ...resolver }],
});

describe("the manifest", () => {
  const endpoints = [{ id: "feed", name: { en: "Feed" }, access: "public" }];

  test("a resolver that only publishes needs no hosts", () => {
    expect(() => parseManifest(manifest({ resolves: false, hosts: [], deliveryTypes: ["release"], endpoints }))).not.toThrow();
  });

  test("hosts are needed to resolve, or to send", () => {
    expect(() => parseManifest(manifest({ hosts: [], deliveryTypes: ["release"], endpoints }))).toThrow();
    expect(() => parseManifest(manifest({ resolves: false, hosts: [], deliveryTypes: ["release"] }))).toThrow();
  });

  test("endpoints need delivery types and their own ids", () => {
    expect(() => parseManifest(manifest({ hosts: ["a.example.com"], endpoints }))).toThrow();
    expect(() => parseManifest(manifest({ hosts: ["a.example.com"], deliveryTypes: ["release"], endpoints: [...endpoints, ...endpoints] }))).toThrow();
  });
});

describe("packages", () => {
  test("hash the same whatever the order of keys and files", async () => {
    const reordered: DeliveryPackage = { ...pack, data: { tracks: [{ number: 1 }], title: "Waterloo" }, files: [...pack.files].reverse() };
    expect(await packageHash(reordered)).toBe(await packageHash(pack));
  });

  test("hash differently when a file or a value changes", async () => {
    const other = { ...pack, files: [pack.files[0]!, { ...pack.files[1]!, sizeBytes: 6 }] };
    expect(await packageHash(other)).not.toBe(await packageHash(pack));
    expect(await packageHash({ ...pack, data: { title: "SOS" } })).not.toBe(await packageHash(pack));
  });

  test("refuse files without a key of their own", () => {
    expect(() => checkPackage(pack)).not.toThrow();
    expect(() => checkPackage({ ...pack, files: [pack.files[0]!, pack.files[0]!] })).toThrow();
    expect(() => checkPackage({ ...pack, files: [{ ...pack.files[0]!, key: "a/b" }] })).toThrow();
  });
});

describe("transfers", () => {
  const pending = (): DeliveredFile[] => pack.files.map((file) => ({ ...file, status: "pending" }));
  const answer = (status: number) => async () => ({ status, body: "no", transferred: { bytes: 5, sha256: "ab" } });

  test("are tracked per file", async () => {
    const files = pending();
    let writes = 0;
    const response = await trackedTransfer(files, answer(201), async () => void writes++)("track-01", { url: "https://up.example.com/1" });
    expect(response.status).toBe(201);
    expect(files[1]).toMatchObject({ status: "sent", bytes: 5, sha256: "ab", destination: "https://up.example.com/1" });
    expect(files[0]!.status).toBe("pending");
    expect(writes).toBe(1);
  });

  test("a refusal or a failure marks the file failed", async () => {
    const files = pending();
    await trackedTransfer(files, answer(403))("cover", { url: "https://up.example.com/c" });
    expect(files[0]).toMatchObject({ status: "failed", httpStatus: 403, error: "no" });
    const broken = trackedTransfer(files, async () => Promise.reject(new Error("down")));
    await expect(broken("track-01", { url: "https://up.example.com/1" })).rejects.toThrow("down");
    expect(files[1]).toMatchObject({ status: "failed", error: "down" });
    await expect(broken("nope", { url: "https://up.example.com/1" })).rejects.toThrow('no file "nope"');
  });

  test("what wasn't sent is published at an endpoint, else skipped", () => {
    expect(finishedFiles(pending(), true, { files: { cover: { externalId: "9" } } })).toMatchObject([{ status: "published", externalId: "9" }, { status: "published" }]);
    expect(finishedFiles(pending(), false, {})[0]!.status).toBe("skipped");
    expect(finishedFiles(pending(), true, null)[0]!.status).toBe("skipped");
  });
});

describe("deliveries", () => {
  test("go to the source when the resolver may call hosts, and to its endpoints", () => {
    const endpoint = { id: "feed", name: { en: "Feed" }, access: "public" as const };
    expect(deliveryDestinations({ hosts: ["a.example.com"], endpoints: [endpoint] })).toEqual([null, endpoint]);
    expect(deliveryDestinations({ hosts: [], endpoints: [endpoint] })).toEqual([endpoint]);
  });

  test("follow the row's entity types", () => {
    const definition = { deliveryTypes: ["release", "book"] };
    expect(rowDeliversType({ enabled: true, entity_types: null }, definition, "book")).toBe(true);
    expect(rowDeliversType({ enabled: true, entity_types: ["release"] }, definition, "book")).toBe(false);
    expect(rowDeliversType({ enabled: false, entity_types: null }, definition, "book")).toBe(false);
  });

  test("are live while the latest successful one isn't withdrawn", () => {
    const row = (entity_id: string, status: "delivered" | "withdrawn" | "failed", delivered_at: string | null) => ({ entity_type: "release", entity_id, endpoint: "", status, delivered_at });
    const live = liveDeliveries([row("a", "failed", null), row("a", "delivered", "2026-01-02"), row("b", "withdrawn", "2026-01-03"), row("b", "delivered", "2026-01-01")]);
    expect(live.map((r) => r.entity_id)).toEqual(["a"]);
  });
});

describe("reading files", () => {
  test("only public https addresses", () => {
    expect(fileUrlProblem("https://cdn.example.com/a.jpg")).toBeNull();
    for (const url of ["http://cdn.example.com/a", "https://localhost/a", "https://kong/a", "https://10.0.0.1/a", "https://[::1]/a", "https://u:p@example.com/a", "https://example.com:8000/a"]) {
      expect(fileUrlProblem(url)).not.toBeNull();
    }
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("2606:2800:220:1::1")).toBe(false);
  });

  test("storage paths stay inside their bucket", () => {
    expect(storageObjectUrl("http://kong:8000/", { bucket: "media", path: "u/a b.jpg" })).toBe("http://kong:8000/storage/v1/object/public/media/u/a%20b.jpg");
    expect(storageObjectUrl("http://kong:8000", { bucket: "media", path: "../x" })).toBeNull();
    expect(storageObjectUrl("http://kong:8000", { bucket: "a/b", path: "x" })).toBeNull();
  });

  const options = (location?: string) => ({
    supabaseUrl: "http://kong:8000",
    resolve: async (host: string) => (host === "sneaky.example.com" ? ["10.0.0.1"] : ["93.184.216.34"]),
    fetch: (async (url: string) =>
      location && url.endsWith("/start") ? new Response(null, { status: 302, headers: { location } }) : new Response("ok")) as unknown as typeof fetch,
  });

  test("follow redirects only to public hosts", async () => {
    expect(await (await openFile({ url: "https://cdn.example.com/start" }, options("https://other.example.com/a"))).text()).toBe("ok");
    await expect(openFile({ url: "https://cdn.example.com/start" }, options("https://sneaky.example.com/a"))).rejects.toThrow("public host");
    await expect(openFile({ url: "https://sneaky.example.com/a" }, options())).rejects.toThrow("public host");
  });
});
