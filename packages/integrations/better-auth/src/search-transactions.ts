import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { type GenericEndpointContext, logger } from "better-auth";
import { Creem } from "creem";
import { z } from "zod";
import { resolveOwnedCustomerId } from "./ownership.js";
import type { CreemOptions } from "./types.js";
import type {
  SearchTransactionsInput,
  SearchTransactionsResponse,
  TransactionData,
} from "./search-transactions-types.js";

export const SearchTransactionsParams = z.object({
  customerId: z.string().optional(),
  pageNumber: z.number().min(1).optional(),
  pageSize: z.number().positive().optional(),
  productId: z.string().optional(),
  orderId: z.string().optional(),
});

export type SearchTransactionsParams = z.infer<typeof SearchTransactionsParams>;

// Re-export types for convenience
export type { SearchTransactionsInput, SearchTransactionsResponse, TransactionData };

const createSearchTransactionsHandler = (creem: Creem, options: CreemOptions) => {
  return async (ctx: GenericEndpointContext) => {
    const body = (ctx.body || {}) as SearchTransactionsParams;

    if (!options.apiKey) {
      throw new APIError("INTERNAL_SERVER_ERROR", {
        message:
          "Creem API key is not configured. Please set the apiKey option when initializing the Creem plugin.",
      });
    }

    try {
      const session = await getSessionFromCtx(ctx);

      if (!session?.user?.id) {
        throw new APIError("BAD_REQUEST", { message: "User must be logged in" });
      }

      const customerId = resolveOwnedCustomerId(body.customerId, session.user.creemCustomerId);

      logger.debug(`[creem] Searching transactions for customer: ${customerId}`);

      const transactions = await creem.transactions.search({
        customerId: customerId,
        orderId: body.orderId,
        productId: body.productId,
        pageNumber: body.pageNumber,
        pageSize: body.pageSize,
      });

      // Expose the requested page, not the SDK's iterator and transport helpers.
      return ctx.json(transactions.result);
    } catch (error) {
      if (error instanceof APIError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[creem] Failed to search transactions: ${message}`);
      throw new APIError("INTERNAL_SERVER_ERROR", { message: "Failed to search transactions" });
    }
  };
};

/**
 * Creates the search transactions endpoint for the Creem plugin.
 *
 * This endpoint searches the signed-in user's own transactions, optionally
 * filtered by product ID or order ID. Supports pagination for large result sets.
 *
 * @param creem - The Creem client instance
 * @param options - Plugin configuration options
 * @returns BetterAuth endpoint configuration
 *
 * @endpoint POST /creem/search-transactions
 *
 * @example
 * Client-side usage:
 * ```typescript
 * // Get all transactions for the current user
 * const { data, error } = await authClient.creem.searchTransactions();
 *
 * // Search with filters
 * const { data, error } = await authClient.creem.searchTransactions({
 *   productId: "prod_xyz789",
 *   pageNumber: 2,
 *   pageSize: 50
 * });
 *
 * if (data?.items) {
 *   data.items.forEach(tx => {
 *     console.log(`${tx.type}: ${tx.amount} ${tx.currency}`);
 *   });
 * }
 * ```
 */
export const createSearchTransactionsEndpoint = (creem: Creem, options: CreemOptions) => {
  return createAuthEndpoint(
    "/creem/search-transactions",
    {
      method: "POST",
      body: SearchTransactionsParams,
    },
    createSearchTransactionsHandler(creem, options),
  );
};
