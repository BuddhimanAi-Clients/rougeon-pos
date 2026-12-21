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
| `/sale` | new sale: search by name or SKU, pick the member, membership discount (can be withheld with a reason), pay by cash, QR or split. A PR giveaway can be handed over or sent by courier. Sale prices from Admin > Offers apply by themselves |
| `/success` | sale completed |
| `/receipt/:saleId` | 80 mm or 58 mm thermal receipt, opens the print dialog |
| `/history`, `/history/:saleId` | this cashier's sales |
| `/dashboard` | store sales totals and low stock |
| `/customers` | find and register members |
| `/birthdays` | today's and upcoming member birthdays |
| `/sync` | sends sales still waiting in the offline queue |

## Online and offline

The product catalogue is cached in the browser so the sale screen can still
load without a connection. Completing a sale currently needs a connection and
a selected member. Sales queued offline (IndexedDB database `rogueon-pos`,
store `queued-sales`, keyed by `clientSaleId`) are sent from `/sync` through
`POST /api/v1/pos/sync`, which is retry-safe.

## Layout

```text
src/
├── App.tsx            routes
├── components/        PosLayout (shell)
├── pages/             one file per page
├── lib/               api.ts (fetch wrapper), auth-client.ts, offline-db.ts (IndexedDB queue + catalogue cache)
└── types/pos.ts       API response types
```

## Installable app (PWA) and offline read-only mode

The built app installs as its own app (Chrome/Edge "Install", iOS/Android "Add to Home Screen").
`pwa.vite.ts` writes `dist/sw.js` on `pnpm build` from `pwa/sw.template.js`; there is no service worker in `pnpm dev`.

- The app (scripts, styles, everything in `public/` up to 1 MB) is saved on install, so it opens with no connection.
- API reads are network-first and saved; offline, the saved copy is shown with a banner
  ("Offline · read-only", with how old it is, or that the screen was never opened on this device).
- Offline the app is read-only: `apiRequest` refuses POST/PATCH/PUT/DELETE while the device is offline,
  and React Query mutations fail at once instead of replaying later. Nothing is queued.
- Product photos are saved as they are viewed (up to 300).
- Signing in or out wipes the saved API data (shared devices).
- A new deploy shows "A new version is ready · Reload"; the app checks every 30 minutes and on return to the tab.
- `vercel.json` serves `sw.js` and the manifest uncached.

Dropdowns use `components/Select.tsx` (store-style list; a bottom sheet on phones) instead of `<select>`.
