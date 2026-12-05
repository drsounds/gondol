import type { ManifestResolverEndpoint } from "../apps/manifest";
import type { AppSettingValue } from "../settings/schema";
import type { ResolveContext, ResolverEntity, ResolverExternalId, ResolverExternalRefs, ResolverExternalUri } from "./types";

/**
 * Upstream sync: what a resolver gets, and answers, when it delivers an entity and its media files
 * to an external source (./delivery.ts runs it; docs/guide/resolvers.md, "Delivering upstream").
 */

/** A media file that goes with a delivery. */
export interface DeliveryFile {
  /** Stable within the entity's package (`cover`, `track-01`), so a redelivery can tell what changed. */
  key: string;
  /** What it is: `cover`, `audio`, `video`, `document`, … */
  role: string;
  /** Its file name, with an extension. */
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  /** Where it can be read: a public https address. */
  url: string;
  /** For a file in the project's public storage: where the server reads it, instead of `url`. */
  storage?: { bucket: string; path: string };
  /** The host's media row. */
  mediaId?: string;
  /** The entity it belongs to, when that isn't the delivered one (a release's track). */
  entityUri?: string;
}

/** An entity as it is sent upstream: its metadata and its files. The app that owns the type collects it. */
export interface DeliveryPackage {
  title?: string;
  /** The metadata, JSON only. Keep keys stable: each delivery is compared with the previous one. */
  data: Record<string, unknown>;
  files: DeliveryFile[];
  /** The entity's external ids and URIs. */
  refs?: ResolverExternalRefs;
}

export const DELIVERED_FILE_STATUSES = ["pending", "sent", "published", "skipped", "failed"] as const;
/** `sent`: transferred to the source; `published`: served at the delivery's endpoint; `skipped`: neither. */
export type DeliveredFileStatus = (typeof DELIVERED_FILE_STATUSES)[number];

/** A file of a delivery and what happened to it (kept in `entity_deliveries.files`). */
export interface DeliveredFile extends DeliveryFile {
  status: DeliveredFileStatus;
  /** Where it was transferred to (secrets stay as `{{secret.<key>}}`). */
  destination?: string;
  httpStatus?: number;
  /** Bytes transferred. */
  bytes?: number;
  /** Of the bytes transferred, when the server could compute it. */
  sha256?: string;
  error?: string;
  /** The source's id and address of the file. */
  externalId?: string;
  externalUri?: string;
  transferredAt?: string;
}

/** The last successful delivery of the same entity by the same kind of resolver to the same destination. */
export interface PreviousDelivery {
  revision: number;
  data: Record<string, unknown>;
  files: DeliveredFile[];
  externalUri: string | null;
  externalIds: ResolverExternalId[];
  externalUris: ResolverExternalUri[];
  deliveredAt: string;
}

/** How a file is sent to the source. */
export interface TransferRequest {
  /** An https address on the manifest's `hosts`; `{{secret.<key>}}` is filled in by the server. */
  url: string;
  method?: "PUT" | "POST" | "PATCH";
  headers?: Record<string, string>;
  /** Sends it as multipart/form-data, with these other fields, instead of as the body itself. */
  multipart?: { field?: string; fields?: Record<string, string> };
}

export interface DeliverContext {
  entity: ResolverEntity;
  package: DeliveryPackage;
  /**
   * The package as a schema.org JSON-LD document, by the entity type's mapping (gondol/linked-data),
   * with the files' public addresses: for sources that take linked data.
   */
  jsonLd: Record<string, unknown>;
  /** To update what is there instead of making it anew, and to skip files that didn't change. */
  previous: PreviousDelivery | null;
  /** The endpoint the user chose to publish at; null when it is to be sent to the source. */
  endpoint: ManifestResolverEndpoint | null;
  settings: Record<string, AppSettingValue | undefined>;
  secretKeys: string[];
  /** fetch() through the server, as in resolving: for metadata. */
  fetch: ResolveContext["fetch"];
  /**
   * Has the server read one of the package's files and send it to the source. Resolves to the
   * source's answer, any status; what happened to the file is recorded on the delivery either way.
   */
  transfer: (fileKey: string, request: TransferRequest) => Promise<Response>;
  signal?: AbortSignal;
}

export interface DeliverResult {
  /** Where the entity now is at the source. */
  externalUri?: string;
  /** What the source calls it: ids and addresses (offered to add to the entity). */
  externalIds?: ResolverExternalId[];
  externalUris?: ResolverExternalUri[];
  /** The metadata as it was actually sent, when it differs from the package's. */
  data?: Record<string, unknown>;
  /** What the source calls each file, by the file's key. */
  files?: Record<string, { externalId?: string; externalUri?: string }>;
  /** Anything else of the source's answer worth keeping (a batch id, a status page, …). */
  response?: Record<string, unknown>;
}

export interface WithdrawContext {
  entity: ResolverEntity;
  delivery: PreviousDelivery;
  endpoint: ManifestResolverEndpoint | null;
  settings: Record<string, AppSettingValue | undefined>;
  secretKeys: string[];
  fetch: ResolveContext["fetch"];
  signal?: AbortSignal;
}
