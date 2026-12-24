import { vi } from "vitest";

/**
 * Test doubles for `creem migrate gumroad`.
 *
 * Gumroad has no test mode and the migrator never calls the live API in tests:
 * these objects are hand-written from the Gumroad API v2 reference (response
 * field definitions, Products, Variants, Offer codes, offer_code.rb
 * `as_json_for_api`, variant.rb `recurrence_price_values`), one product per
 * mapping rule. `gumroadFetch` serves them as the API would, paged with
 * `next_page_key`, and refuses every non-GET request and every read of sales,
 * subscribers or licenses.
 */

export const GUMROAD_TOKEN = "gumroad_fixture_secret_token";
export const GUMROAD_USER = { id: "G_user1==", name: "Pixel Goods" };
export const FILE_BYTES = Buffer.from("Gumroad fixture file for ENG-4281.\n");

export const ID = {
  oneTime: "A-m3CDDC5dlrSdKZp0RFhA==",
  variant: "Vr+one/cat==",
  variantAmbiguous: "Vr-dupe==",
  variantNoCategory: "Vr-nocat==",
  twoCategories: "Vr2-cats_x==",
  membership: "Mb-monthly==",
  tiered: "Mb-tiered==",
  twoYears: "Mb-2yrs==",
  pwyw: "Pw-onetime==",
  pwywRecurring: "Pw-monthly==",
  free: "Fr-ee==",
  freeRecurring: "Fr-monthly==",
  bundle: "Bd-bundle==",
  physical: "Ph-shirt==",
  unpublished: "Un-draft==",
  deleted: "Dl-gone==",
  preorder: "Pr-soon==",
  gbp: "Gb-pounds==",
  eur: "Eu-wall==",
  fileZip: "Fl-zip+1==",
  fileLink: "Fl-link==",
  fileGuide: "Fl-guide==",
  filePersonal: "Fl-personal==",
  fileCommercial: "Fl-comm/1==",
  fileExtras: "Fl-extras==",
  categoryLicense: "Vc-license==",
  optionPersonal: "Vv-personal==",
  optionCommercial: "Vv-comm+rcl/==",
  categoryTier: "Vc-tier==",
  tierBasic: "Tv-basic==",
  tierPro: "Tv-pro/x==",
  categorySize: "Vc-size==",
  optionSmall: "Sv-small1==",
  optionSmallAgain: "Sv-small2==",
  codePercent: "Oc-pct20==",
  codeFixed: "Oc-fix5==",
  codeScheduled: "Oc-later==",
  codeMinimum: "Oc-min==",
  codeFull: "Oc-full==",
  codeBundle: "Oc-bundle==",
  codeVariant: "Oc-font10==",
  codeTier: "Oc-studio==",
} as const;

type Json = Record<string, any>;

const product = (id: string, fields: Json): Json => ({
  id,
  name: fields.name,
  description: `<p>${fields.name}</p>`,
  price: 0,
  currency: "usd",
  customizable_price: false,
  subscription_duration: null,
  is_tiered_membership: false,
  recurrences: null,
  variants: [],
  published: true,
  deleted: false,
  require_shipping: false,
  bundle_products: [],
  is_preorder: false,
  is_in_preorder_state: false,
  max_purchase_count: null,
  purchasing_power_parity_prices: null,
  custom_fields: [],
  thumbnail_url: null,
  covers: [],
  ...fields,
});

const option = (name: string, extra: Json = {}): Json => ({
  name,
  price_difference: 0,
  is_pay_what_you_want: false,
  recurrence_prices: null,
  ...extra,
});

/** A variant as GET /products/:id/variant_categories/:id/variants answers it. */
const variant = (id: string, name: string, priceDifference = 0): Json => ({
  id,
  name,
  description: null,
  price_difference_cents: priceDifference,
  max_purchase_count: null,
});

const code = (id: string, fields: Json): Json => ({
  id,
  amount_cents: null,
  percent_off: null,
  max_purchase_count: null,
  minimum_amount_cents: null,
  universal: false,
  currency_type: "usd",
  auto_apply: false,
  sale_label: null,
  valid_at: null,
  expires_at: null,
  times_used: 0,
  ...fields,
});

export function gumroadDocs() {
  const products = [
    product(ID.oneTime, {
      name: "Icon pack",
      description: "<p>200 <strong>icons</strong> for your app.</p>",
      price: 1500,
      purchasing_power_parity_prices: { IN: 500 },
      custom_fields: [{ name: "Company", required: false }],
      max_purchase_count: 500,
      thumbnail_url: "https://public-files.gumroad.test/thumb.png",
    }),
    product(ID.variant, {
      name: "Font",
      price: 2000,
      variants: [
        {
          title: "License",
          options: [
            option("Personal"),
            option("Commercial", {
              price_difference: 3000,
              purchasing_power_parity_prices: { IN: 1700 },
            }),
          ],
        },
      ],
    }),
    product(ID.twoCategories, {
      name: "Poster",
      price: 1000,
      variants: [
        { title: "Size", options: [option("A3"), option("A2")] },
        { title: "Paper", options: [option("Matte"), option("Glossy")] },
      ],
    }),
    product(ID.membership, { name: "Design club", price: 900, subscription_duration: "monthly" }),
    product(ID.tiered, {
      name: "Studio membership",
      price: 100,
      is_tiered_membership: true,
      recurrences: ["monthly", "yearly"],
      variants: [
        {
          title: "Tier",
          options: [
            option("Basic", {
              recurrence_prices: {
                monthly: { price_cents: 500, suggested_price_cents: null },
                yearly: { price_cents: 5000, suggested_price_cents: null },
              },
            }),
            option("Pro", {
              recurrence_prices: {
                monthly: { price_cents: 1500, suggested_price_cents: null },
                yearly: { price_cents: 15000, suggested_price_cents: null },
              },
            }),
          ],
        },
      ],
    }),
    product(ID.variantAmbiguous, {
      name: "Sticker pack",
      price: 1000,
      variants: [{ title: "Size", options: [option("Small"), option("Small")] }],
    }),
    product(ID.variantNoCategory, {
      name: "Sound kit",
      price: 1200,
      variants: [{ title: "Edition", options: [option("Digital")] }],
    }),
    product(ID.twoYears, {
      name: "Archive access",
      price: 9900,
      subscription_duration: "every_two_years",
    }),
    product(ID.pwyw, { name: "Brush set", price: 500, customizable_price: true }),
    product(ID.pwywRecurring, {
      name: "Patron",
      price: 300,
      customizable_price: true,
      subscription_duration: "monthly",
    }),
    product(ID.free, { name: "Free sampler", price: 0, customizable_price: true }),
    product(ID.freeRecurring, {
      name: "Free newsletter",
      price: 0,
      subscription_duration: "monthly",
    }),
    product(ID.bundle, {
      name: "Everything bundle",
      price: 4000,
      bundle_products: [{ id: ID.oneTime }],
    }),
    product(ID.physical, { name: "T-shirt", price: 2500, require_shipping: true }),
    product(ID.unpublished, { name: "Old course", price: 3000, published: false }),
    product(ID.deleted, { name: "Retired pack", price: 1000, deleted: true }),
    product(ID.preorder, {
      name: "Next album",
      price: 1200,
      is_preorder: true,
      is_in_preorder_state: true,
    }),
    product(ID.gbp, { name: "UK edition", price: 1000, currency: "gbp" }),
    product(ID.eur, { name: "Wallpapers", price: 800, currency: "eur" }),
  ];
  const universal = code(ID.codeFixed, {
    name: "FIVEOFF",
    amount_cents: 500,
    universal: true,
    auto_apply: true,
  });
  const percent = code(ID.codePercent, {
    name: "SAVE20",
    percent_off: 20,
    max_purchase_count: 100,
    times_used: 40,
    expires_at: "2027-06-30T23:59:59Z",
  });
  const codes: Record<string, Json[]> = {
    [ID.oneTime]: [
      percent,
      code(ID.codeScheduled, { name: "SPRING", percent_off: 10, valid_at: "2027-03-01T00:00:00Z" }),
    ],
    [ID.membership]: [percent, code(ID.codeFull, { name: "FREEMONTH", percent_off: 100 })],
    [ID.pwyw]: [
      code(ID.codeMinimum, { name: "BIGBUY", percent_off: 15, minimum_amount_cents: 2000 }),
    ],
    [ID.bundle]: [code(ID.codeBundle, { name: "BUNDLE10", percent_off: 10 })],
    [ID.variant]: [code(ID.codeVariant, { name: "FONT10", percent_off: 10 })],
    [ID.tiered]: [code(ID.codeTier, { name: "STUDIO", percent_off: 25 })],
  };
  /** The Variants API's categories and variants, with their ids, by product id. */
  const variantCategories: Record<string, Json[]> = {
    [ID.variant]: [
      {
        id: ID.categoryLicense,
        title: "License",
        variants: [
          variant(ID.optionPersonal, "Personal"),
          variant(ID.optionCommercial, "Commercial", 3000),
        ],
      },
    ],
    [ID.tiered]: [
      {
        id: ID.categoryTier,
        title: "Tier",
        variants: [variant(ID.tierBasic, "Basic"), variant(ID.tierPro, "Pro")],
      },
    ],
    [ID.variantAmbiguous]: [
      {
        id: ID.categorySize,
        title: "Size",
        variants: [variant(ID.optionSmall, "Small"), variant(ID.optionSmallAgain, "Small")],
      },
    ],
    // The product list names the category "Edition"; the Variants API answers none.
    [ID.variantNoCategory]: [],
  };
  return {
    user: GUMROAD_USER,
    products,
    /** GET /products/:id adds these, with signed URLs. */
    files: {
      [ID.oneTime]: [
        {
          id: ID.fileZip,
          name: "icons.zip",
          size: FILE_BYTES.length,
          filetype: "zip",
          filegroup: "archive",
          stream_only: false,
        },
        {
          id: ID.fileLink,
          name: "Figma file",
          size: null,
          filetype: "link",
          filegroup: "url",
          stream_only: false,
          url: "https://figma.example/file/abc",
        },
      ],
      [ID.tiered]: [
        {
          id: ID.fileGuide,
          name: "guide.pdf",
          size: FILE_BYTES.length,
          filetype: "pdf",
          filegroup: "document",
          stream_only: false,
        },
      ],
    } as Record<string, Json[]>,
    richContent: { [ID.oneTime]: [{ title: "Welcome", description: { type: "doc" } }] } as Record<
      string,
      unknown[]
    >,
    /**
     * GET /products/:id's `has_same_rich_content_for_all_variants` (true unless
     * set here) and each option's pages by option name, which Gumroad answers
     * empty while the options share the product's content.
     */
    optionContent: {} as Record<string, { shared: boolean; pages: Record<string, unknown[]> }>,
    /** Each product's own codes; the universal ones are added to the lists they apply to. */
    codes,
    universal: [universal],
    /** The products the seller excluded a universal code from, by code id. */
    universalExcluded: { [ID.codeFixed]: [ID.pwyw] } as Record<string, string[]>,
    variantCategories,
  };
}

export function gumroadFetch(
  docs = gumroadDocs(),
  options: { pageSize?: number; codePageSize?: number; variantPageSize?: number } = {},
) {
  const requests: { url: string; authorization: string | null }[] = [];
  const downloads: { url: string; authorization: string | null }[] = [];
  const slotPosts: { fields: Record<string, string>; file: Buffer }[] = [];
  const failing = new Map<string, number>();
  const rateLimited = new Map<string, number>();
  const page = (items: Json[], field: string, url: URL, size: number) => {
    const start = Number(url.searchParams.get("page_key") ?? 0);
    const next = start + size < items.length ? String(start + size) : undefined;
    return Response.json({
      success: true,
      [field]: items.slice(start, start + size),
      ...(next ? { next_page_key: next } : {}),
    });
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === "uploads.creem.test") {
      const fields: Record<string, string> = {};
      let file = Buffer.alloc(0);
      for (const [key, value] of (await request.formData()).entries())
        if (typeof value === "string") fields[key] = value;
        else file = Buffer.from(await value.arrayBuffer());
      slotPosts.push({ fields, file });
      return new Response(null, { status: 204 });
    }
    if (url.hostname === "files.gumroad.test") {
      downloads.push({ url: url.toString(), authorization: request.headers.get("authorization") });
      return new Response(new Uint8Array(FILE_BYTES));
    }
    if (url.hostname !== "api.gumroad.com")
      throw new Error(`UNEXPECTED_FETCH ${request.method} ${url}`);
    if (request.method !== "GET") throw new Error(`GUMROAD_WRITE_REFUSED ${request.method} ${url}`);
    requests.push({ url: url.toString(), authorization: request.headers.get("authorization") });
    if (/sales|subscribers|licenses|resource_subscriptions/.test(url.pathname))
      throw new Error(`UNEXPECTED_GUMROAD_FETCH ${url.pathname}`);
    const raw = url.pathname.replace(/^\/v2/, "");
    const path = decodeURIComponent(raw);
    const limited = rateLimited.get(path) ?? 0;
    if (limited > 0) {
      rateLimited.set(path, limited - 1);
      return Response.json(
        { success: false, message: "Too many requests" },
        { status: 429, headers: { "Retry-After": "1" } },
      );
    }
    if (failing.has(path))
      return Response.json(
        { success: false, message: "The product was not found." },
        { status: failing.get(path) },
      );
    if (path === "/user") return Response.json({ success: true, user: docs.user });
    if (path === "/products") return page(docs.products, "products", url, options.pageSize ?? 10);
    // Ids hold `/`, `+` and `=`: the client sends them percent-encoded.
    const variants = /^\/products\/([^/]+)\/variant_categories(?:\/([^/]+)\/variants)?$/.exec(raw);
    if (variants) {
      const categories = docs.variantCategories[decodeURIComponent(variants[1])];
      if (!categories)
        return Response.json({ success: false, message: "Not found" }, { status: 404 });
      const size = options.variantPageSize ?? 10;
      if (!variants[2])
        return page(
          categories.map(({ id, title }) => ({ id, title })),
          "variant_categories",
          url,
          size,
        );
      const category = categories.find((c) => c.id === decodeURIComponent(variants[2]));
      if (!category)
        return Response.json({ success: false, message: "Not found" }, { status: 404 });
      return page(category.variants, "variants", url, size);
    }
    const match = /^\/products\/([^/]+)(\/offer_codes)?$/.exec(raw);
    const found = match && docs.products.find((p) => p.id === decodeURIComponent(match[1]));
    if (!found) return Response.json({ success: false, message: "Not found" }, { status: 404 });
    if (match[2]) {
      // As `Link#universal_offer_codes`: not the ones excluding the product,
      // and a fixed one only in the product's currency.
      const universal = docs.universal.filter(
        (c) =>
          !docs.universalExcluded[c.id]?.includes(found.id) &&
          (c.percent_off != null || c.currency_type === found.currency),
      );
      const codes = [...(docs.codes[found.id] ?? []), ...universal];
      return page(codes, "offer_codes", url, options.codePageSize ?? 10);
    }
    const files = (docs.files[found.id] ?? []).map((f) => ({
      url: `https://files.gumroad.test/${encodeURIComponent(f.id)}?X-Amz-Signature=SIGNED`,
      ...f,
    }));
    const content = docs.optionContent[found.id];
    return Response.json({
      success: true,
      product: {
        ...found,
        variants: (found.variants as Json[]).map((category) => ({
          ...category,
          options: (category.options as Json[]).map((o) => ({
            ...o,
            rich_content: content?.pages[o.name] ?? [],
          })),
        })),
        files,
        rich_content: docs.richContent[found.id] ?? [],
        has_same_rich_content_for_all_variants: content?.shared ?? true,
      },
    });
  });
  return {
    fetcher,
    requests,
    downloads,
    slotPosts,
    /** Answers `status` to every read of this path (`/products/<id>`). */
    fail: (path: string, status = 500) => failing.set(path, status),
    /** Answers 429 with `Retry-After: 1` to the next `times` reads of this path. */
    rateLimit: (path: string, times = 1) => rateLimited.set(path, times),
  };
}
