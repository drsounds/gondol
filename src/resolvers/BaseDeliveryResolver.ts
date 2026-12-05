import { BaseEntityResolver } from "./BaseEntityResolver";
import type { DeliverContext, DeliverResult } from "./deliveryTypes";
import type { ResolutionTarget, ResolveResult } from "./types";

/**
 * What a resolver that only delivers upstream extends (`"resolves": false` in its manifest). As it
 * is, `deliver()` publishes the package as it is collected, which is all a resolver with only its
 * own endpoints needs; one that pushes to a source overrides it:
 *
 * ```ts
 * class ArchiveResolver extends BaseDeliveryResolver {
 *   override async deliver({ package: pack, transfer }: DeliverContext): Promise<DeliverResult> {
 *     for (const file of pack.files) {
 *       const response = await transfer(file.key, { url: `https://upload.example.com/${file.name}`, headers: { Authorization: "Bearer {{secret.token}}" } });
 *       if (!response.ok) throw new Error(`The upload of ${file.name} was refused (${response.status})`);
 *     }
 *     return { externalUri: "https://example.com/item" };
 *   }
 * }
 * ```
 */
export class BaseDeliveryResolver extends BaseEntityResolver {
  override targets(): ResolutionTarget[] {
    return [];
  }

  async resolve(): Promise<ResolveResult> {
    return { status: "not_found" };
  }

  async deliver(context: DeliverContext): Promise<DeliverResult> {
    if (!context.endpoint) throw new Error(`"${this.definition.name}" can only publish at an endpoint`);
    return {};
  }
}
