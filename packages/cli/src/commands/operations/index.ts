import { handlers as products } from "./products";
import { handlers as productGroups } from "./product-groups";
import { handlers as customers } from "./customers";
import { handlers as subscriptions } from "./subscriptions";
import { handlers as checkouts } from "./checkouts";
import { handlers as licenses } from "./licenses";
import { handlers as clientLicenses } from "./client-licenses";
import { handlers as discounts } from "./discounts";
import { handlers as transactions } from "./transactions";
import { handlers as stats } from "./stats";
import { handlers as moderation } from "./moderation";
import { handlers as customerCredits } from "./customer-credits";
import { handlers as affiliates } from "./affiliates";
import { handlers as splits } from "./splits";
import { handlers as events } from "./events";
import { handlers as meters } from "./meters";
import { handlers as webhooks } from "./webhooks";
import { handlers as files } from "./files";
import { handlers as catalog } from "./catalog";
export const handlers = {
  ...products,
  ...productGroups,
  ...customers,
  ...subscriptions,
  ...checkouts,
  ...licenses,
  ...clientLicenses,
  ...discounts,
  ...transactions,
  ...stats,
  ...moderation,
  ...customerCredits,
  ...affiliates,
  ...splits,
  ...events,
  ...meters,
  ...webhooks,
  ...files,
  ...catalog,
};
