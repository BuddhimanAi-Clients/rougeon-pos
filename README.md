# ROGUEON POS

In-store point of sale for the ROGUEON store. `cashier` and `admin` accounts
can sign in.

Part of the ROGUEON system. The API, database and full documentation live in
the backend repository (`rougeon-backend-`, see its `README.md`, `docs/pos.md`
and `docs/`). The other apps are the Admin panel (`rogueon-admin`) and the
storefront (`rougeon-website-`).

## Stack

React 19, TypeScript, Vite, React Router, TanStack Query, Better Auth client,
Sonner toasts, lucide-react icons, Oxlint. Package manager: pnpm.

## Setup

```bash
cp .env.example .env      # VITE_API_URL=http://localhost:3000
pnpm install
pnpm dev
```

The backend must be running, and this app's origin must be listed in the
backend's `CORS_ORIGINS` (requests send cookies).

## Commands

```bash
pnpm dev        # dev server
pnpm build      # type-check and build to dist/
pnpm lint       # oxlint
pnpm preview    # serve the build
```

Deployed on Vercel; `vercel.json` rewrites every path to `index.html`.

## Pages

| Path | Page |
|---|---|
| `/login` | staff sign in |
| `/sale` | new sale: search by name or SKU, pick the member, membership discount (can be withheld with a reason), pay by cash, QR or split. Tapping a size opens a confirm step; scanning an exact SKU adds it directly. The payment QR opens full screen for the customer to scan. A PR giveaway can be handed over or sent by courier. Sale prices from Admin > Offers apply by themselves |
| `/success` | sale completed |
| `/receipt/:saleId` | 80 mm or 58 mm thermal receipt, opens the print dialog |
| `/history`, `/history/:saleId` | this cashier's sales; `?customer=unknown` lists those without customer details, which an admin can add |
| `/dashboard` | store sales totals and low stock |
| `/customers` | find and register members |
| `/birthdays` | today's and upcoming member birthdays |
| `/sync` | sends sales still waiting in the offline queue |

## Selling offline

The whole catalogue, every product photo, the customer list and the payment QR are saved on the device
(IndexedDB `rogueon-pos` and the service worker's caches), so the sale screen opens, searches and sells with
no connection. It refreshes every minute (catalogue) or five minutes (customers, QR) while online.

- **Sales** made offline go into `queued-sales`, keyed by `clientSaleId`, and are sent through
  `POST /api/v1/pos/sync` on reconnect, when the app comes to the front, every minute, or from `/sync`. Repeating
  is safe. Each sale belongs to the person who made it and is sent when they are signed in.
- **Customers** registered offline go into `queued-customers` and are sent before their sales. A phone number the
  server already has is matched, not duplicated. Customers on offline sales need a backend that answers
  `offlineCustomers: true` on `GET /api/v1/pos`; with an older one, offline sales are saved without a customer.
- **Needs a connection:** till discounts, PR giveaways and receipts.
- **No answer to a live sale:** the next try first looks whether the server recorded it, so it is not charged twice.
- The customer list is removed from the device on sign-out.

**When is it offline?** Only when the backend's `/api/v1/health` fails twice in a row (`lib/pwa.ts`).
`navigator.onLine` and slow requests only trigger that check, because the browser's flag is wrong on some networks
(VPN, firewall, waking from sleep). While offline it asks again every 10 seconds.

## Design

The POS uses the Admin's look. `src/admin-ui.css` is copied from the Admin's `src/index.css` (shell, buttons, cards,
tables); change it there first. `src/sale.css` holds what only the till has, and `src/fonts.css` the shared fonts.

## Layout

```text
src/
├── App.tsx            routes
├── components/        PosLayout (shell)
├── pages/             one file per page
├── lib/               api.ts (fetch wrapper), auth-client.ts, offline-db.ts (IndexedDB),
│                      catalog.ts (saved data), sale-queue.ts and customers.ts (offline queue), pwa.ts (connection)
└── types/pos.ts       API response types
```

## Installable app (PWA) and saved screens

The built app installs as its own app (Chrome/Edge "Install", iOS/Android "Add to Home Screen").
`pwa.vite.ts` writes `dist/sw.js` on `pnpm build` from `pwa/sw.template.js`; there is no service worker in `pnpm dev`.

- The app (scripts, styles, everything in `public/` up to 1 MB) is saved on install, so it opens with no connection.
- Sales numbers and sales/order lists refresh every 10 seconds and whenever the app is opened (`src/lib/live.ts`).
- API reads are network-first and saved; offline, the saved copy is shown with a banner
  ("Offline", with how old it is, or that the screen was never opened on this device).
- Offline, `apiRequest` refuses POST/PATCH/PUT/DELETE; only sales and new customers are queued (see Selling offline).
- Every product photo is saved ahead of time (up to 400); the payment QR has its own cache.
- Signing in or out wipes the saved API data (shared devices).
- A new deploy shows "A new version is ready · Reload"; the app checks every 30 minutes and on return to the tab.
- `vercel.json` serves `sw.js` and the manifest uncached.

Dropdowns use `components/Select.tsx` (store-style list; a bottom sheet on phones) instead of `<select>`.
