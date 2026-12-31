import { actionErrorClasses } from "../../core/planCardClasses.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { hiddenInPurchaseOnlyRoot } from "../billingGate.js";
import { useConvex } from "convex/react";
import {
  Pagination,
  type PaginationPageChangeDetails,
  type UsePaginationContext,
} from "@ark-ui/react/pagination";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type {
  ConnectedTransaction,
  ConnectedTransactionList,
} from "./types.js";
import { formatPrice } from "../../core/display.js";
import { resolveBillingI18n } from "../../core/i18n.js";
import { getBillingErrorMessage } from "../../core/convexError.js";
import {
  requireCreemConvexApi,
  useCreemConvex,
} from "../CreemConvexProvider.js";

const normalizeTimestamp = (timestamp: number | undefined): number | null => {
  if (!timestamp) return null;
  return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
};

const formatTransactionDate = (
  timestamp: number | undefined,
  i18n: ReturnType<typeof resolveBillingI18n>,
) => {
  const normalized = normalizeTimestamp(timestamp);
  if (!normalized) return i18n.labels.billingHistory.unknown;
  return i18n.formatDate({ date: new Date(normalized) });
};

const formatStatus = (value: string) =>
  value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const getAmount = (transaction: ConnectedTransaction) =>
  transaction.amountPaid ?? transaction.amount;

const paginationItemClassName = (isCurrentPage: boolean) =>
  `${isCurrentPage ? "creem-button-filled" : "creem-button-faded"} h-8 min-w-8 px-2`;

/**
 * Paginated transaction history backed by Creem's transaction search endpoint.
 *
 * Renders transaction rows only; invoice and receipt documents are not included.
 * Requires `transactions.search` in the connected API.
 */
const BillingHistoryContent = ({
  pageSize = 10,
  productId,
  orderId,
  className,
  class: classProp,
}: {
  /**
   * Transactions per page.
   */
  pageSize?: number;
  /**
   * Show only transactions for this Creem product.
   */
  productId?: string;
  /**
   * Show only transactions for this Creem order.
   */
  orderId?: string;
  /**
   * CSS class for the wrapper element.
   */
  class?: string;
  /**
   * CSS class for the wrapper element.
   */
  className?: string;
}) => {
  const provider = useCreemConvex();
  const i18n = useMemo(
    () => resolveBillingI18n(provider?.i18n),
    [provider?.i18n],
  );
  const resolvedApi = requireCreemConvexApi("BillingHistory", provider);
  const client = useConvex();
  const searchRef = resolvedApi.transactions?.search;
  const [pageNumber, setPageNumber] = useState(1);
  const [result, setResult] = useState<ConnectedTransactionList | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchArgs = useMemo(
    () => ({
      pageNumber,
      pageSize,
      ...(productId ? { productId } : {}),
      ...(orderId ? { orderId } : {}),
    }),
    [orderId, pageNumber, pageSize, productId],
  );

  // `isCurrent` guards against two hazards: clicking through pages faster than
  // the responses arrive (the last response to land wins, which can be a stale
  // page), and settling state after the widget unmounted.
  const loadTransactions = useCallback(
    async (isCurrent: () => boolean) => {
      if (!searchRef) return;
      setIsLoading(true);
      setError(null);
      try {
        const next = await client.action(searchRef, searchArgs);
        if (!isCurrent()) return;
        setResult(next as ConnectedTransactionList);
      } catch (cause) {
        if (!isCurrent()) return;
        setError(
          getBillingErrorMessage(
            cause,
            i18n.labels.billingHistory.loadError,
            i18n.labels.subscription,
          ),
        );
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    },
    [
      client,
      i18n.labels.billingHistory.loadError,
      i18n.labels.subscription,
      searchArgs,
      searchRef,
    ],
  );

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      void loadTransactions(() => active);
    }, 0);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [loadTransactions]);

  if (!searchRef) return null;

  const resolvedClassName = className ?? classProp ?? "";
  const transactions = result?.items ?? [];
  const pagination = result?.pagination;

  return (
    <section className={`space-y-3 ${resolvedClassName}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="creem-title-m creem-text-foreground-default">
          {i18n.labels.billingHistory.title}
        </h2>
        {isLoading && (
          <span className="creem-body-s creem-text-foreground-placeholder">
            {i18n.labels.billingHistory.loading}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className={actionErrorClasses}>
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border creem-border-border-subtle">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-left">
            <thead className="creem-bg-surface-subtle">
              <tr className="creem-label-s creem-text-foreground-muted">
                <th className="px-4 py-3 font-medium">
                  {i18n.labels.billingHistory.columns.date}
                </th>
                <th className="px-4 py-3 font-medium">
                  {i18n.labels.billingHistory.columns.description}
                </th>
                <th className="px-4 py-3 font-medium">
                  {i18n.labels.billingHistory.columns.type}
                </th>
                <th className="px-4 py-3 font-medium">
                  {i18n.labels.billingHistory.columns.status}
                </th>
                <th className="px-4 py-3 text-right font-medium">
                  {i18n.labels.billingHistory.columns.amount}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle creem-bg-surface-base">
              {transactions.length > 0 ? (
                transactions.map((transaction) => (
                  <tr
                    key={transaction.id}
                    className="creem-body-s creem-text-foreground-default"
                  >
                    <td className="px-4 py-3">
                      {formatTransactionDate(transaction.createdAt, i18n)}
                    </td>
                    <td className="px-4 py-3">
                      {transaction.description ?? transaction.id}
                    </td>
                    <td className="px-4 py-3">
                      {formatStatus(transaction.type)}
                    </td>
                    <td className="px-4 py-3">
                      {formatStatus(transaction.status)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatPrice(
                        getAmount(transaction),
                        transaction.currency,
                        i18n.formatCurrency,
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center creem-body-s creem-text-foreground-muted"
                  >
                    {isLoading
                      ? i18n.labels.billingHistory.loadingHistory
                      : i18n.labels.billingHistory.empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pagination && pagination.totalPages > 1 && (
        <Pagination.Root
          count={pagination.totalRecords}
          page={pagination.currentPage}
          pageSize={pageSize}
          siblingCount={1}
          onPageChange={(details: PaginationPageChangeDetails) =>
            setPageNumber(details.page)
          }
          className={`flex items-center justify-end gap-2 ${isLoading ? "pointer-events-none opacity-60" : ""}`}
        >
          <Pagination.PrevTrigger
            className="creem-icon-button-ghost-sm"
            aria-label={i18n.labels.accessibility.previousPage}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Pagination.PrevTrigger>
          <Pagination.Context>
            {(api: UsePaginationContext) =>
              api.pages.map(
                (page: UsePaginationContext["pages"][number], index: number) =>
                  page.type === "page" ? (
                    <Pagination.Item
                      key={page.value}
                      type="page"
                      value={page.value}
                      className={paginationItemClassName(
                        page.value === api.page,
                      )}
                    >
                      {page.value}
                    </Pagination.Item>
                  ) : (
                    <Pagination.Ellipsis
                      key={`ellipsis-${index}`}
                      index={index}
                      className="creem-body-s px-1 creem-text-foreground-muted"
                    >
                      ...
                    </Pagination.Ellipsis>
                  ),
              )
            }
          </Pagination.Context>
          <Pagination.NextTrigger
            className="creem-icon-button-ghost-sm"
            aria-label={i18n.labels.accessibility.nextPage}
          >
            <ChevronRight aria-hidden="true" className="size-4" />
          </Pagination.NextTrigger>
        </Pagination.Root>
      )}
    </section>
  );
};

export const BillingHistory = hiddenInPurchaseOnlyRoot(
  "BillingHistory",
  BillingHistoryContent,
);
