# Cloudflare-Only Migration TODO

Goal: Consolidate hosting, API, data, and storage on Cloudflare (Pages + Workers + R2 + D1). This checklist tracks the repo work to complete the migration.

## 1) Worker bindings and secrets

- [x] Create/bind R2 bucket as `ASSETS_BUCKET` (name: mindar-assets)
- [x] Create D1 database and bind as `DB` (name: mindardb)
- [x] Set `ASSETS_DOMAIN` (e.g., https://assets.example.com)
  - Explanation: Public base used by the Worker when returning asset URLs (e.g., `https://assets.example.com/path/to/file`). Include `https://`. If using a Workers.dev route, set it to that domain.
- [x] Set `ALLOWED_ORIGINS` (comma-separated admin/viewer origins)
  - Explanation: CORS allowlist for your Pages domain(s) and local dev (e.g., `https://your-site.pages.dev, http://localhost:8000`). Requests from these origins receive `Access-Control-Allow-Origin`.
- [x] Set `WORKER_DELETE_KEY` (random long secret)
  - Explanation: Checked by the Worker `POST /delete` endpoint to authorize asset removal from R2. Keep server-side only; do not expose in clients. Set via Wrangler secrets or Dashboard.
- [x] Set `BOOTSTRAP_ADMIN_KEY` (temporary; delete after bootstrap)
  - Explanation: One-time secret used by `POST /api/auth/bootstrap-admin` to create the first admin. Remove/rotate after bootstrap for safety.
- [x] (Optional) `CF_ZONE_ID`, `CF_API_TOKEN` for purge
  - Explanation: Enables optional cache purge calls after deletes. Token should be scoped for your zone with `Cache Purge: Zone` (and optionally `Workers: Edit`) permissions.

Example (Wrangler secrets):

```bash
wrangler secret put WORKER_DELETE_KEY
wrangler secret put BOOTSTRAP_ADMIN_KEY
# Optional
wrangler secret put CF_API_TOKEN
```

## 2) Bootstrap admin

- [x] With `BOOTSTRAP_ADMIN_KEY` set, run:

```bash
curl -i -X POST "$WORKER_URL/api/auth/bootstrap-admin" \
  -H "x-bootstrap-key: $BOOTSTRAP_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  --data '{"email":"admin@example.com","password":"changeme"}'  
```

## 3) UI auth → Worker

- [x] Replace legacy auth in `admin.html`, `brand-register.html`, `admin-register.html`, `login.html`
- [x] Use `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`

Dashboard-only setup (no Wrangler)

- Pages domain: Create/attach your Pages project to a custom domain (e.g., `https://shop.inrl.co`). Add this exact origin to `ALLOWED_ORIGINS` in the Worker.
- Worker routes (same-origin): In Cloudflare Dashboard → Workers → your worker → Settings → Routes → add:
  - `shop.inrl.co/api*` (auth + data)
  - `shop.inrl.co/upload` (file uploads)
  - `shop.inrl.co/delete` (asset deletion)
  - `shop.inrl.co/purge` (optional CDN purge)
  If you also serve `www`, add equivalents for `www.shop.inrl.co/*`.
- Why this matters: `assets/js/auth-worker.js` calls relative `/api/...` with `credentials: 'include'` so the browser sends the session cookie only when the API is same-origin. Mapping `/api*` (and `/upload`) on your site domain ensures the Worker handles those requests on the same origin.
- Preview domains: If you use Pages previews (e.g., `https://<project>.pages.dev`), include that origin in `ALLOWED_ORIGINS` as well so CORS preflight succeeds during OPTIONS/JSON calls.
- CORS & cookies: The Worker sets `Access-Control-Allow-Origin` to the request origin when it matches `ALLOWED_ORIGINS`. Cookie-based sessions require same-origin; cross-origin (e.g., calling a `workers.dev` URL from your site) will not send cookies. Prefer the same-origin `/api` route and map `/upload` to the same domain as the UI.
- Conflicts: Ensure you do not also define Pages Functions for `/api/*` on the same domain. If you do, remove or change those so Worker Routes own `/api*`. Similarly, avoid a Pages Function for `/upload` if the Worker handles uploads.
- Health check: After adding the route, visit `https://shop.inrl.co/api/auth/me` in the browser (you should get `{ user: null }` unauthenticated) and `https://shop.inrl.co/` should still serve your Pages site.

DNS for `shop.inrl.co` (Dashboard-only)

- In Cloudflare DNS, add a CNAME record `shop` → your Pages hostname (e.g., `<project>.pages.dev`), proxied (orange cloud).
- In Cloudflare Pages → your project → Custom Domains → add `shop.inrl.co` and complete verification.
- Keep `assets.inrl.co` as a separate subdomain for asset delivery (already routed). Set `ASSETS_DOMAIN` to `https://assets.inrl.co` in Worker variables so returned URLs are under assets.

## 4) Admin targets → Worker/D1

- [x] List targets via `GET /api/targets`
- [x] Create via `POST /api/targets`
- [x] Activate via `POST /api/targets/:id/activate`
- [x] Deactivate via `POST /api/targets/:id/deactivate`
- [x] Delete via `DELETE /api/targets/:id` (also removes R2 assets)
 - [x] Filters wired (brand, product, clientId)

## 5) Viewer → Worker

- [x] Fetch active target from `GET /api/viewer/active?brand=&product=`
- [x] Apply returned `mindurl` / `videourl` to MindAR viewer (`index.html`)

## 6) Asset uploads → Worker

- [ ] Continue using `POST /upload` in `admin.html` (already integrated)
- [ ] Ensure `ASSETS_DOMAIN` is correct/public

## 7) Data migration (legacy → D1)

- [ ] Export CSV/SQL for `targets`, `admins`, `profiles` (for brands/role)
- [ ] Transform to D1 schema: `users(email, role, password_hash?)`, `brands`, `brand_users`, `targets`, `brand_limits`
- [ ] Write/import script (SQL or Worker one-off) to seed D1

## 8) Hosting on Cloudflare Pages

- [x] Set up Pages project pointing to repo root
- [x] Configure custom domain and `ALLOWED_ORIGINS`
- Build settings (no Wrangler):
  - Build command: leave empty (static files only)
  - Output directory: `.` (repo root with index.html) or `ecommerce` if serving from that folder
  - Do NOT set `npx wrangler deploy` here; Workers are routed via Dashboard → Worker Routes

## 9) Remove legacy

- [x] Remove legacy hosting directories
- [x] Strip legacy SDK includes from HTML files

## 14) Homepage CMS (admin dashboard)

- [x] Dashboard tab UI — Products + Homepage Editor tabs (Bootstrap tab nav)
- [x] Homepage Editor pane in `ecommerce/dashboard.html` with sections:
  - Billboard (title + description)
  - Hero slides (image/title/text/link/label + add/remove)
  - Who We Are (label, headline, body, stats)
  - Features (label, headline, 3 cards with title/body)
  - Testimonials (quote/author/role, add/remove)
  - Newsletter headline
- [x] Worker `GET /api/homepage` returns full content (all sections)
- [x] Worker `POST /api/homepage` now saves extended fields (`whoWeAre`, `features`, `testimonials`, `newsletter`)
- [x] `ecommerce/index.html` `initHomepageCms()` populated from `/api/homepage` for all sections
- [x] Hero banner flash fix — hero section starts `visibility:hidden`, revealed after Swiper is initialised from CMS data
- [x] Single-slide hero — when billboard fallback is the only slide, navigation arrows are hidden and Swiper navigation is disabled
- [x] Add `ecommerce/index.html` DOM population for `whoWeAre`, `features`, `testimonials`, `newsletter` sections (CMS-driven content rendering)

## 12) Ecommerce ↔ AR integration

- [x] Connect the AR dashboard to the ecommerce side (product catalog → target linking)
  - Worker: `GET /api/viewer/active?brand=&product=` prefers `products.slug → products.ar_target_id` when available.
- [x] Add an ecommerce dashboard to regulate products (CRUD + publish/unpublish + link AR target)
- [x] Add “Store” preview link in Product Dashboard to open the store product page (`/ecommerce/single-product.html?product=<slug|id>`)
- [x] Unify accounts + roles across ecommerce and AR (single session + same role)
  - Role hierarchy: `admin` (full), `brand`/`user` (brand-scoped), `client` (viewer/shop)
  - Use the same Worker cookie session for both `/admin.html` and `/ecommerce/*` (same-origin `/api/*` with `credentials: 'include'`)
  - Update ecommerce UI to read `GET /api/auth/me` and enforce role-based redirects consistently
  - Ensure D1 `users.role` is the single source of truth (no separate ecommerce auth)

### Ecommerce navigation cleanup (template “Pages” dropdown)

- [x] Fix the “Pages” dropdown links in `ecommerce/index.html` (currently template placeholders)
  - [x] Cart: added `ecommerce/cart.html`
  - [x] Checkout: links to `ecommerce/checkout.html`
  - [x] My Account: added `ecommerce/account.html` (Worker auth-aware)
  - [x] Wishlist / Order Tracking: routed to `ecommerce/coming-soon.html?page=...`
  - [x] About / Contact / FAQs / Error Page / Coming Soon: routed to `ecommerce/coming-soon.html?page=...`

### Pages TODO (shop)

Goal: make each page in the shop nav “real” (not placeholders) and consistent across all `ecommerce/*.html`.

- [ ] Navigation consistency
  - [x] `navArDashboard` added to all pages that have auth-aware nav — Dashboard + AR Dashboard shown for admin and brand roles
  - [x] Replace placeholder top-nav links (`href="#"`) for **Blog** and **Contact** — no Blog link exists; Contact is a real page
  - [x] Ensure Login/Logout links reflect Worker session (`GET /api/auth/me`) on every page — confirmed on all 14 ecommerce pages

- [x] About (`ecommerce/about.html`)
  - [x] Replace template copy with INRL/MindAR-specific content — real INRL brand content (hero, stats, mission, values, CTA)

- [x] Cart (`ecommerce/cart.html`)
  - [x] Verify cart UI uses the shared cart storage/logic (add/remove/update qty + totals)
  - [x] Verify "Continue to Checkout" carries the correct state

- [x] Checkout (`ecommerce/checkout.html`)
  - [x] Decide order submission target — aligned to Worker `/api/orders` (same-origin)
  - [x] Confirm success/failure UX and post-checkout cart clearing — cart cleared on success

- [ ] Coming Soon (`ecommerce/coming-soon.html`)
  - [ ] If used as a placeholder for other pages, standardize query param usage (e.g. `?page=wishlist`) and visible title

- [ ] Contact (`ecommerce/contact.html`)
  - [ ] Decide how the contact form is handled (email link vs Worker endpoint) and remove dead form actions

- [ ] Error Page (`ecommerce/error.html`)
  - [ ] Confirm 404 routing behavior (Pages `_redirects`) shows this page when appropriate

- [x] FAQs (`ecommerce/faqs.html`)
  - [x] Replace template FAQs with real support content — Shipping, AR & Digital Identity, Returns & Exchanges sections

- [x] My Account (`ecommerce/account.html`)
  - [x] Require login; redirect unauthenticated users to `/login.html`
  - [x] Verify account details load from Worker session/user (`/api/auth/me`)

- [x] Order Tracking (`ecommerce/order-tracking.html`)
  - [x] Rebuilt with full INRL dark theme navbar + order ID lookup form (real-time tracking TBD)

- [x] Wishlist (`ecommerce/wishlist.html`)
  - [x] Rebuilt with full INRL dark theme navbar + functional localStorage wishlist (Wishlist.add/remove/list via cart.js)

- [ ] Single Product (`ecommerce/single-product.html`)
  - [x] Fix product image gallery thumbnail scroller (Swiper re-init + mousewheel/drag)
  - [x] Populate product tabs from `/api/products` (Description + Additional information)
  - [x] Reviews: load + submit via `GET/POST /api/products/:slug/reviews`
  - [x] Related products: load from `/api/products` filtered by category
  - [ ] Decide whether Shipping & Return content should be CMS-managed

## 10) Verification

- [x] Admin login/logout works
- [ ] Deployed smoke test (Pages + Worker Routes) works end-to-end
  - Verify Worker routes are mapped on the same origin as Pages:
    - `/api*`, `/upload`, `/delete`, `/purge`
  - Verify on `https://<your-site>`:
    - `/api/auth/me` returns `{ user: null }` when logged out
    - `/login.html` can log in
    - `/ecommerce/index.html` loads
    - `/ecommerce/product.html?product=<slug>` loads product + reviews
    - (legacy) `/ecommerce/single-product.html?product=<slug>` redirects to `product.html`
- [ ] Run automated smoke test script:
  - `powershell -ExecutionPolicy Bypass -File scripts/verify-step10.ps1 -BaseUrl "https://<your-site>" -Email "admin@example.com" -Password "..." -ProductSlug "<existing-slug>"`
- [ ] Upload .mind/video/image -> URLs resolve from R2
- [ ] Create/activate target -> Viewer plays video
- [ ] Delete target -> R2 assets deleted

## 13) User flows (admin/brand vs shoppers)

Goal: Document and verify the real end-to-end paths users take through auth, dashboards, and the shop.

### Admin / Brand flow

- [x] Sign in at `/login.html` (Worker session) and redirect by role
  - `admin` → `/admin.html`
  - `brand` → `/brand.html`
- [x] Role-based access guards
  - `/admin.html` requires `admin|brand`
  - `/brand.html` requires `brand` (and redirects admins to `/admin.html`)
  - `/ecommerce/dashboard.html` requires `admin|brand`
- [x] Manage product catalog in `/ecommerce/dashboard.html` (CRUD + publish + link AR target)
- [x] Preview store product page from dashboard (`Store` link → `/ecommerce/single-product.html?product=<slug|id>`)
- [x] AR Dashboard link added to `/ecommerce/dashboard.html` tab nav (visible to both brand and admin users)
- [x] Admin stats panel in `/admin.html` expanded — shows Total Targets, Active Targets, Brand Accounts, Total Products, Published, AR-Linked Products (fetches `/api/targets` + `/api/products` in parallel)
- [x] Worker-native brand user provisioning — admin can create brand users via `/api/admin/brand-users` from the Admin section of `/admin.html`
- [x] Worker `GET /api/admin/users` endpoint — lists all registered users (admin only, filterable by role)
- [x] Brand Accounts table in Admin section of `/admin.html` — lists brand users with email, brand(s), and creation date; refreshes on every dashboard load
- [x] Replace/remove legacy Supabase invite/token UI in `/admin.html` (no legacy code found — already clean)
- [x] Navigation consistency — `navArDashboard` link added to `coming-soon.html`, `error.html`, `order-tracking.html`, `wishlist.html`; Dashboard/AR Dashboard now visible for both admin and brand roles
- [x] `account.html` auth-aware nav — Login/Logout/Dashboard/AR Dashboard links wired to Worker session

### Shopper flow

- [x] Anonymous shopping works (browse store pages without login)
- [x] Deprecated `/ecommerce/login.html` redirects to `/login.html` (single login for AR + shop)
- [x] Shopper account model — Option B implemented
  - `ecommerce/signup.html` created (INRL dark-theme, Bootstrap, mirrors login.html)
  - Posts to `/api/auth/register` (rate-limited, creates `role:'client'` user)
  - `ecommerce/login.html` "Create one" link updated → `signup.html`
  - `canDashboard` fixed across all 10 ecommerce pages (`admin || brand`)
  - `navArDashboard` wired on all pages not previously fixed
- [ ] Verify cart behavior end-to-end (add/remove/update qty + cart count + totals across pages)
- [x] Checkout submission: aligned to Worker `/api/orders`
  - Fixed: `ecommerce/js/config.js` `MINDAR_API_BASE` changed from `http://localhost:8080` to `''` (same-origin)
  - `checkout.js` already calls `${API_BASE}/api/orders`; cart is cleared on success
- [x] Single product page hydrates from `/api/products`
  - Gallery Swiper scroller works after dynamic slide injection
  - Tabs: Description + Additional information populate from product record

---

## 15) AR Dashboard redesign ✅

Goal: Bring `admin.html` and `brand.html` in line with the INRL ecommerce design system (dark theme, Bootstrap 5, Roboto Mono / Averia Serif Libre, green `#00ED0A` accent, brutalist card borders) so the full product feels visually consistent.

- [x] Redesign `admin.html` — replaced Tailwind with Bootstrap 5 + INRL dark theme
  - Dark `#1C1C1C` background, `#212121` card panels, `3px solid #333` borders
  - Green `#00ED0A` accent for active states, buttons, badges
  - Roboto Mono for labels/code, Averia Serif Libre for headings
  - Top navbar replacing sidebar (matches ecommerce pages), Bootstrap offcanvas on mobile
  - Stats panel, target table, brand accounts table — all restyled
- [x] Redesign `brand.html` — same design system (brand-scoped view)
  - Upload form, target list, activate/deactivate controls
- [x] Top navbar on both pages with auth-aware nav links using `auth-worker.js`



## 11) Optional: CDN purge support (CF_API_TOKEN / CF_ZONE_ID)

When to enable: If `ASSETS_DOMAIN` uses your Cloudflare zone (custom domain) and you cache assets aggressively (e.g., long TTL, Cache Everything), add purge so deletions/overwrites reflect instantly at the edge.

- [ ] Ensure `ASSETS_DOMAIN` is under your Cloudflare zone (not workers.dev)
- [ ] Copy your Zone ID: Websites → your domain → Overview → Zone ID → set Worker variable `CF_ZONE_ID`
- [ ] Create API token: My Profile → API Tokens → Create Custom Token
  - Permissions: `Cache Purge: Zone` (Edit)
  - Zone Resources: Include → Specific Zone → select your domain
  - (Optional) Add `Workers: Edit` if you plan to expand programmatic worker configs
  - Create token and copy the value
- [ ] Add Worker secret `CF_API_TOKEN` (Worker → Settings → Secrets)
- [ ] Deploy
- [ ] Verify purge on delete: upload a file, then delete the target in admin (Worker deletes R2 and purges); the asset URL should return 404 quickly

Manual purge test (optional)

Use the Worker request tester to call `POST /purge` with body:

```json
{ "urls": ["https://ASSETS_DOMAIN/path/to/file"] }
```

Expect `{ ok: true }`, then re-check the asset URL.

---

## 16) Printful Integration

Goal: Wire Printful as the print-on-demand fulfillment backend. When a customer places an order, the Worker forwards it to Printful automatically. Printful prints, packs, and ships the item; webhooks push tracking back so customers can see real status on the order-tracking page.

### Overview of the full flow

```
Customer checkout (checkout.html)
  → POST /api/orders (Worker)
    → Save order to D1
    → Forward to Printful POST /v2/orders
    → Store printful_order_id in D1
  ← { order_id }

Printful ships the item
  → POST /api/webhooks/printful (Worker)
    → Verify webhook token
    → Update D1 order: tracking_number, tracking_url, carrier, status

Customer visits order-tracking.html
  → GET /api/orders/:id (Worker)
  ← { printful_status, tracking_number, tracking_url, carrier }
```

---

### Phase 1 — Printful account & Worker secrets

- [ ] Create a Printful store and connect your product catalog at printful.com
- [ ] Generate a Printful API token: Printful Dashboard → Settings → Stores → API → Generate token
- [ ] Add Worker secret `PRINTFUL_API_KEY` (Wrangler or CF Dashboard → Worker → Settings → Secrets)
- [ ] Add Worker variable `PRINTFUL_STORE_ID` (string, found in Printful dashboard URL or store settings)

```bash
wrangler secret put PRINTFUL_API_KEY
```

---

### Phase 2 — D1 schema additions

- [ ] Add Printful columns to `products` table:

```sql
ALTER TABLE products ADD COLUMN printful_sync_product_id INTEGER;
ALTER TABLE products ADD COLUMN printful_sync_variant_id INTEGER;
```

- [ ] Add Printful + tracking columns to `orders` table:

```sql
ALTER TABLE orders ADD COLUMN printful_order_id TEXT;
ALTER TABLE orders ADD COLUMN printful_status TEXT DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN tracking_number TEXT;
ALTER TABLE orders ADD COLUMN tracking_url TEXT;
ALTER TABLE orders ADD COLUMN carrier TEXT;
ALTER TABLE orders ADD COLUMN shipped_at TEXT;
```

- [ ] Add SQL migration file at `sql/printful_migration.sql` with both `ALTER TABLE` blocks above
- [ ] Run migration against your D1 database (CF Dashboard → D1 → your db → Console, or `wrangler d1 execute`)

---

### Phase 3 — Product catalog sync with Printful

Goal: each product in D1 carries its Printful `sync_product_id` and `sync_variant_id` so orders can be forwarded correctly.

- [ ] Worker endpoint `POST /api/admin/printful/sync` (admin-only):
  - Call Printful `GET /v2/sync-products?store_id=PRINTFUL_STORE_ID`
  - For each sync product + its variants, upsert into D1 `products`:
    - `printful_sync_product_id`, `printful_sync_variant_id`
    - Optionally sync `name`, `price`, and `image_url` from Printful
  - Return `{ synced: N }` summary
- [ ] Alternative (manual): Admin sets `printful_sync_variant_id` per product in the dashboard product edit form — add the field to the dashboard product CRUD form in `ecommerce/dashboard.html`
- [ ] Dashboard "Printful" tab in `ecommerce/dashboard.html`:
  - "Sync from Printful" button → calls `POST /api/admin/printful/sync`
  - Display sync status (`printful_sync_variant_id` set / unset) per product in the product table

---

### Phase 4 — Product variants at checkout

Goal: Printful products have size/color variants. Cart items must carry the correct `printful_sync_variant_id` so the order maps to the right SKU.

- [x] Worker `GET /api/products/:slug/variants` — return the list of variants (fetched from Printful or stored in D1) with `id`, `name`, `size`, `color`, `price`, `printful_sync_variant_id`
- [x] `ecommerce/product.html` (and `single-product.html`) — fetch variants and render size/color selectors; set selected `variantId` before "Add to Cart"
- [x] `ecommerce/js/cart.js` — store `variantId` (i.e. `printful_sync_variant_id`) alongside each cart item when adding to cart
- [x] `ecommerce/js/checkout.js` — include `variantId` per item in the `POST /api/orders` payload

Cart item shape (target):

```json
{ "id": "slug-SIZE", "name": "Tee – M", "price": 35, "qty": 1, "variantId": 123456789 }
```

---

### Phase 5 — Worker order endpoint → Printful fulfillment

File: `cloudflare/worker/index.js` — update `POST /api/orders` handler.

- [ ] After saving the order to D1, build the Printful order payload:

```json
{
  "recipient": {
    "name": "First Last",
    "address1": "...",
    "city": "...",
    "state_code": "CA",
    "country_code": "US",
    "zip": "...",
    "email": "customer@example.com"
  },
  "items": [
    { "sync_variant_id": 123456789, "quantity": 1 }
  ]
}
```

- [ ] Call `POST https://api.printful.com/v2/orders?store_id=PRINTFUL_STORE_ID` with `Authorization: Bearer PRINTFUL_API_KEY`
- [ ] On success: store `printful_order_id` + `printful_status: 'pending'` in D1 `orders` row
- [ ] On Printful API error: log, set `printful_status: 'error'`, still return `{ order_id }` so checkout succeeds (do not block the customer)
- [ ] Add helper `callPrintful(path, method, body)` in the Worker to centralise Printful HTTP calls + error handling

---

### Phase 6 — Printful webhooks → order status

- [ ] Add Worker secret `PRINTFUL_WEBHOOK_TOKEN` (any random string you generate, e.g. `openssl rand -hex 32`)
- [ ] Register the webhook **via the dashboard** — go to `ecommerce/dashboard.html` → Printful tab → enter your site URL → click "Register Webhook". This calls `POST /api/admin/printful/webhook/register` which hits Printful's API (`POST /v2/webhooks`) automatically.
- [ ] Worker endpoint `POST /api/webhooks/printful` (no auth cookie required, public):
  - Read `X-Printful-Webhook-Token` header; reject with 401 if mismatch
  - Parse event body; look up D1 order by `printful_order_id`
  - `package_shipped` → update `tracking_number`, `tracking_url`, `carrier`, `shipped_at`, `printful_status: 'shipped'`
  - `order_updated` → update `printful_status` from event data
  - `order_failed` → set `printful_status: 'failed'`
  - Return `{ ok: true }` (Printful expects 200)
- [ ] Add `/api/webhooks/printful` route to Worker path routing (before auth middleware — this endpoint has its own token validation)
- [ ] Add the webhook route to Cloudflare Worker Routes on the same domain: `shop.inrl.co/api/webhooks/printful`

---

### Phase 7 — Order tracking page

- [ ] Worker `GET /api/orders/:id`:
  - Admin/brand: return full order row (all columns incl. `printful_status`, `tracking_number`, `tracking_url`, `carrier`)
  - Client: verify `orders.customer_email` matches session user email before returning
- [ ] `ecommerce/order-tracking.html` — after fetching the order:
  - Show `printful_status` badge (pending / shipped / failed)
  - If `tracking_url` is set, show "Track Package" link and carrier name
  - If `tracking_number` is set, show copy-to-clipboard or direct carrier link

---

### Phase 8 (optional) — Live shipping rates at checkout

- [ ] Worker `POST /api/shipping/rates`:
  - Accept `{ recipient, items }` from client
  - Proxy to Printful `POST /v2/shipping/rates`
  - Return array of `{ id, name, rate, currency, minDeliveryDays, maxDeliveryDays }`
- [ ] `ecommerce/checkout.html` — after address is filled, call `/api/shipping/rates` and render a shipping method selector; add selected shipping rate to the order payload
- [ ] Include `shipping` choice in `POST /api/orders` payload → pass `retail_costs.shipping` or the chosen rate to the Printful order

---

### Phase 9 — Admin dashboard: Printful orders view

- [ ] Dashboard `ecommerce/dashboard.html` → "Printful" tab:
  - Orders table: `order_id` | `customer` | `printful_status` | `carrier` | `tracking_number` | `shipped_at` | Actions
  - "Refresh status" button per order → calls `POST /api/admin/printful/orders/:printful_order_id/sync` which re-fetches from Printful `GET /v2/orders/:id` and updates D1
  - Filter by status (pending / shipped / failed)
- [ ] Worker `POST /api/admin/printful/orders/:printful_order_id/sync` (admin-only):
  - Call Printful `GET /v2/orders/:printful_order_id`
  - Update D1 `orders` row with latest status + tracking

---

### Phase 10 — Verification

- [ ] Place a test order end-to-end: browse product → select variant → add to cart → checkout → confirm `printful_order_id` is stored in D1
- [ ] Verify Printful receives the order in the Printful dashboard (Orders section)
- [ ] Trigger a test webhook from Printful (Dashboard → Webhooks → Send test) and verify D1 order updates
- [ ] Verify `order-tracking.html` shows correct status and tracking link after webhook fires
- [ ] (Optional) Verify shipping rates appear in checkout after address entry

---

## Flow review follow-ups (2026-10-01)

From the end-to-end review of product creation → checkout → AR. Items 1–4 of that review (unauthenticated Printful webhook + `javascript:` tracking links, double Printful submission on duplicate Stripe events, product delete wiping wardrobes, shipping never charged) are fixed. These remain:

### Security / data

- [x] **Unverified email takes over guest orders and pieces.** _(Done 2026-10-12: checkout requires an account; order lists, order detail and piece ownership use `user_id` only — no email matching. Guest lookup on order-tracking still needs order id + email.)_ `apiRegister` has no email verification, but `provisionGarmentUnitsForOrder`, `apiListMyOrders` and `apiGetOrder` all trust an email match. Someone who registers a guest buyer's email gets their pieces (and AR control) plus name and address. Add email verification and only email-match against verified accounts.
- [x] **Claim code is both the ownership secret and the public QR.** _(Done 2026-10-06: claiming removed; every shirt is owned from payment and its code is only a public `/p/<code>` link.)_ `apiGetPiece` builds `viewer_url` as `index.html?piece=<claim_code>`, the same code `/api/pieces/claim` accepts. Unclaimed pieces (guest order, no account) can be claimed by anyone who scans the shirt. Add a separate public viewer id on `garment_units`; keep the claim code on the collar tag only.
- [ ] **Brand-supplied text runs as HTML on the AR viewer.** `index.html` puts `activeTarget.name` / `product_title` into `innerHTML` (`footerMeta`). Escape it. Also block `image/svg+xml` in `handleUpload` (or serve uploads with `Content-Disposition: attachment` / a CSP), since R2 files are served from the shop origin.
- [x] **Brand accounts can read any order's PII.** _(Done 2026-10-12: `apiGetOrder` is admin or the order's own account only.)_ `apiGetOrder` lets `brand` see every order like `admin`. Restrict brands to orders containing their own products (or to admin only).

### Orders / fulfillment

- [x] **No way to resubmit a paid order that failed to reach Printful.** _(Done 2026-10-06: Orders → Shirts → Resubmit to Printful, `POST /api/admin/orders/:id/resubmit`.)_ `finalizeOrderPrintfulSubmission` sets `printful_status='error'`; the only admin action (`apiPrintfulOrderSync`) needs an existing Printful order id. Add an admin "resubmit to Printful" action for paid orders without a confirmed Printful order.
- [ ] **Sync Product (v1) orders never receive webhook updates.** `apiPrintfulWebhook` matches only `printful_order_id`; v1 ids are stored in `printful_order_id_v1`. Match both columns.
- [x] **Resume payment can double-charge.** Fixed 2026-11-27: the old session is expired first (refused if it was already paid); `test/resume-payment.test.mjs`.
- [ ] Mixed carts (Sync Product + catalog items) become two Printful orders, so Printful bills shipping twice while checkout quotes it once. Decide whether to quote per group.
- [ ] **Per-shirt QRs render before Stripe gets its 200 (P3).** _What:_ return the webhook's 200 after the paid lock and minting, and run QR rendering plus Printful submission in `ctx.waitUntil` (or a queue). _Why:_ a 2.5 in emblem is 750 x 750 = 562,500 pixels per shirt (`qrPng`, `index.js` `Math.round(Number(sizeIn) * 300)`), all inside `apiStripeWebhook` before it responds; a big order can exceed the Worker CPU limit and leave a paid order unsent. _Context:_ Orders → Resubmit to Printful already recovers that state (shown when there is no `printful_order_id`). Start by timing a 10-shirt order in the local D1 shim. _Depends on:_ the Worker plan's CPU limit. (From /plan-eng-review 2026-10-12, D7.)

### AR targets

- [ ] **"See what it plays" breaks until the target is activated.** `product.html` shows the live-layer link whenever `ar_target_id` is set, but `apiViewerActive` requires `targets.is_active`. Either auto-activate on link or let the product-link path ignore `is_active` (as `apiViewerOrder`/`apiViewerPiece` already do).
- [ ] **Activation cap checked before sibling deactivation.** `apiActivateTarget` counts active targets before switching off the brand's other target for the same product, so swapping a product's marker at the cap is refused. Exclude same-product siblings from the count.

### Data safety

- [ ] **Deleting a brand login deletes its AR markers.** `targets.user_id` is `ON DELETE CASCADE`, so `apiAdminDeleteUser` on a brand account removes every target it uploaded; `products.ar_target_id` then goes null and every sold piece of those products stops playing AR. Reassign targets to the brand (or set user_id null) instead of cascading.

### Smaller defects

- [x] Create endpoints re-read the new row with `last_insert_rowid()` in a separate D1 query (`apiCreateProduct`, `apiCreateTarget`, `apiCreateBrandDesign`); a concurrent write can return the wrong row. Use `RETURNING` or `meta.last_row_id`.
- [x] Duplicate slug on `apiCreateProduct` isn't caught (500 instead of 409).
- [x] Global error handler returns full stack traces to clients (`fetch` handler, `detail`). Log them, return a generic message.
- [x] Personal AR video upload (`apiUploadOrderArVideo`) works on unpaid orders; require `payment_status='paid'`. _(Done 2026-10-06: endpoint removed; order links play the shirt's own video.)_

## INRL BETA self-printed test shirt (2026-10-12)

Test shirt for nico@wearenot.co made without checkout (QR placement bypassed): code `FQP5-KZ5W`, link `https://shop.inrl.co/p/FQP5-KZ5W`, files in `print-files/`.

- [ ] **View / download the test shirt QR** after deploying: as nico, Wardrobe → INRL BETA (test print) → Download QR (the QR is generated the first time the page opens); as admin, open `ecommerce/piece.html?id=unit_test_FQP5KZ5W` → Download print file (design + QR) — needs QR placement saved first.
- [ ] **Run the test-shirt SQL in the D1 Console** (creates the shirt in nico's wardrobe; see the chat of 2026-10-12). Check it returned 1 row written.
- [ ] **Recompile AR target #45 from `print-files/inrl-beta-back-ar-marker.png`** (back design, white disc where the QR goes) so the back scans and tracks.
- [ ] **Print the test shirt** from `print-files/inrl-beta-back-PRINT-FQP5-KZ5W.png` at 100% / Actual size; check the QR is 2.06 in wide; scan it with a phone (signed in as admin to verify, as nico to play).
- [ ] **Upload the back print file in QR placement** (Printful tab → INRL BETA → QR placement → Placement Back → `print-files/inrl-beta-back-print-transparent.png` → Save). Until then checkout refuses INRL BETA ("Not available for purchase yet").
- [ ] **Get the original high-resolution artwork.** The current file is 849 × 1227 px enlarged 3.9×, so it prints soft (small text blurs). Regenerate the three `print-files/` from it.
- [ ] **Redesign the bottom-right corner** so the 2 in QR slot doesn't cover the camera-arrow icon and the corner frame; re-mark the slot in #FF00FF.
- [ ] **Deploy the QR work:** paste `cloudflare/worker/index.js` into the Worker; deploy `ecommerce/dashboard.html`, `ecommerce/piece.html`, `ecommerce/js/qr-print.js`, `ecommerce/js/qr-print-file.js`, `viewer.html`; run `sql/garment_units_verified_migration.sql` in the D1 Console; confirm `PUBLIC_SITE_URL = https://shop.inrl.co`.
- [ ] **Commit the QR work** (T1-T10, tests, spec, TODO) — `print-files/` holds large PNGs; decide whether to keep them out of git.
- [ ] **Clean up the test shirt** after testing if it shouldn't stay: it has no order, so it isn't in Orders → Shirts; remove its row in the D1 Console (`delete from garment_units where id = 'unit_test_FQP5KZ5W'`) only if it has no video layers you want to keep.
- [ ] Optional: the design-check notes on `viewer.html` (overused font, skipped heading level, cramped padding) predate this work; review separately.

## Future development

### AR marker freshness

- [ ] **Warn when the AR marker was compiled from a different file than the print file (P3).** _What:_ store a fingerprint of the marker's source image on the target and show "AR marker out of date" on the product when it differs from the current print file. _Why:_ after a design change the marker can go stale and AR on new shirts tracks badly. _Context:_ deferred from the 2026-10-12 design review (T11) by eng review 2 (D1); print files are now stored as uploaded with the #FF00FF slot kept (D4), so compile the marker from that same file. Start in `admin.html` (marker compile) and `apiPrintfulListLinkedProducts`. _Depends on:_ the QR placer changes (T3-T4).

### DESIGN.md for the admin dashboard

- [ ] **Write a DESIGN.md for the dashboard.** _What:_ record the dashboard's colours (teal `#12a2b8`, charcoal surfaces), type, buttons (`btn-inrl` / `btn-inrl-outline`), status chips (`printfulStatusChip`) and `form-text` hints. _Why:_ the approved QR proof panel, test sheet and placer changes (spec, design review 2026-10-12) are otherwise styled by copying nearby code. _Context:_ no DESIGN.md exists; run /design-consultation. _Depends on:_ nothing. (From /plan-design-review 2026-10-12, D20.)

### Contact form sends from the server

`ecommerce/contact.html` already posts `{name, email, order, message}` to `POST /api/contact` and, while that route answers 404/501, opens the visitor's own email app with the message written out to contact@inrl.co (they still have to press Send).

- [ ] Worker `POST /api/contact`: rate-limited (reuse `RATE_LIMIT_MAX_AUTH`), validate name/email/message (cap message at ~5000 chars), send through `sendMail` (Resend, already used by forgot-password) to a new `CONTACT_TO` variable (default contact@inrl.co) with `reply_to` = the visitor's email so Reply answers them. Return 200 on send, 502 on a Resend failure, 501 while email isn't configured (keeps the mailto fallback).
- [ ] Add `reply_to` support back to `sendMail` (payload field `reply_to`).
- [ ] Spam: add Cloudflare Turnstile to the form (and verify the token in the Worker) before going live — an open endpoint that emails us will be found by bots.
- [ ] Optional: also store each message in D1 (`contact_messages`) with an admin list in the dashboard, so nothing is lost if an email bounces.
- [ ] Set `CONTACT_TO` on `mindar-worker` and send a test message.

### Payments taken back after shipping

- [ ] **Flag refunded and disputed orders (P2).** _What:_ handle Stripe `charge.refunded` and `charge.dispute.created` in `apiStripeWebhook` (match the order by `stripe_payment_intent_id`), mark the order (e.g. `refunded` / `disputed`), show it in the dashboard's orders, and subscribe the Stripe webhook to both events. _Why:_ a refund made in Stripe, or a chargeback on a stolen card, leaves the order looking paid and Printful keeps printing and shipping it. _Context:_ found in the payment review of 2026-12-05; everything before payment is safe (signed webhook, amount check, prices from D1, delayed payments wait for `async_payment_succeeded`). Until this lands, cancel in Printful by hand after any refund, and check Stripe Radar is blocking high-risk payments.
- [ ] **Close the Stripe payment page when a customer cancels an unpaid order (P3).** _What:_ `apiCancelOrder` expires the order's open Checkout Session, as resume-payment and admin self-fulfil already do. _Why:_ the page stays payable after cancelling, and paying it ships the cancelled order. No money is lost, but it is surprising.
