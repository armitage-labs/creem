/**
 * Parameters for creating a Creem customer portal session.
 *
 * @example
 * ```typescript
 * const { data, error } = await authClient.creem.createPortal();
 * ```
 */
export interface CreatePortalInput {
  /**
   * The portal always opens for the signed-in user's Creem customer, so this can
   * be omitted. An ID that is not the user's own is rejected with a 403. For other
   * customers, use `createPortal` from `@creem_io/better-auth/server`.
   *
   * @example "cust_abc123"
   */
  customerId?: string;

  /**
   * Indicates whether the client should automatically redirect to the returned
   * portal URL. When false (default), the URL is returned for you to handle manually.
   *
   * @default false
   */
  redirect?: boolean;
}

/**
 * Response from creating a customer portal session.
 */
export interface CreatePortalResponse {
  /**
   * The customer portal URL to redirect the user to.
   * This URL directs to Creem's hosted customer portal where users can
   * manage their subscriptions, view invoices, and update payment methods.
   */
  url: string;

  /**
   * Indicates whether to redirect the user to the portal URL.
   */
  redirect: boolean;
}
