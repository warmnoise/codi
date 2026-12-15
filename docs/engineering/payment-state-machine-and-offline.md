# Payment State Machine, `pey` Integration & Offline Sync Rules

## 1. Explicit Payment State Machine (9 Validated States)

Allowed transitions ONLY (invalid transitions throw `InvalidPaymentTransitionError`):

| Current State | Allowed Next States | Trigger / Guard |
|---|---|---|
| `DRAFT` | `PENDING`, `CANCELLED` | Intent persisted & submitted to provider (or cancelled before submit) |
| `PENDING` | `PROCESSING`, `PARTIALLY_PAID`, `CONFIRMED`, `EXPIRED`, `FAILED`, `CANCELLED` | Provider webhook, local expiration past `expiresAt`, or explicit cancel |
| `PROCESSING` | `PARTIALLY_PAID`, `CONFIRMED`, `FAILED`, `EXPIRED` | Authenticated provider webhook or timeout |
| `PARTIALLY_PAID` | `CONFIRMED`, `EXPIRED`, `CANCELLED`, `REFUNDED` | Subsequent authenticated webhook completes full amount |
| `CONFIRMED` | `REFUNDED` | Terminal for collection; `REFUNDED` ONLY when provider supports & confirms refund |
| `EXPIRED` | *(terminal)* | Cannot be confirmed unless reconciled via manual discrepancy workflow |
| `FAILED` | *(terminal)* | Create a new `PaymentIntent` to retry |
| `CANCELLED` | *(terminal)* | Create a new `PaymentIntent` to retry |
| `REFUNDED` | *(terminal)* | Terminal |

---

## 2. Documented `pey` (`docs.pey.mx`) Event & Status Mapping

*Rule: Map ONLY documented `pey` events and statuses. NEVER invent undocumented equivalences.*

### Verified `pey` API Endpoints (`docs.pey.mx`)
- `POST https://api.pey.mx/codi/qr` (`Authorization: Bearer <PEY_API_KEY>`) — Creates a dynamic CoDi® QR payment request.
- `POST https://api.pey.mx/payment-link/create` (`Authorization: Bearer <PEY_API_KEY>`) — Creates a hosted checkout link (`paymentLinkId` ULID) supporting CoDi, Cards, Apple Pay, Google Pay.

### Verified `pey` Webhook Verification (Standard Webhooks)
- Headers required: `webhook-id`, `webhook-timestamp`, `webhook-signature`.
- Signing secret format: `whsec_<base64-secret>`.
- Signed message: `${webhookId}.${webhookTimestamp}.${rawBody}` using **HMAC-SHA256** (exact raw HTTP body bytes — NEVER re-serialized JSON!), compared with timing-safe equality across `v1,<base64>` signatures.
- **Replay protection:** Reject if `|nowSeconds - Number(webhookTimestamp)| > 300` (5-minute tolerance) OR if `webhook-id` already exists in `PaymentWebhookEvent`.

### Strict Event Mapping Table
| Documented `pey` Event / Field | Internal State Transition | Validation Requirements |
|---|---|---|
| `codi.qr.payment_received` | `CONFIRMED` | Match `providerIntentId` / reference, `amount` == `expectedAmountCents` (converted cleanly from MXN integer/centavos), currency `MXN`, non-empty `transactionId` |
| `payment_link.status_updated` (`status = "PROCESSING"`) | `PROCESSING` | Match `paymentLinkId` |
| `payment_link.status_updated` (`status = "PARTIAL"`) | `PARTIALLY_PAID` | Match `paymentLinkId`, sum verified `transactions[]` < `expectedAmountCents` |
| `payment_link.status_updated` (`status = "PAID"`) | `CONFIRMED` | Match `paymentLinkId`, sum verified `transactions[]` == `expectedAmountCents`, record `transactionId`s |
| *Undocumented provider events (e.g. `EXPIRED`, `FAILED`, `CANCELLED`, `REFUNDED`)* | **NOT invented** | Stored in `PaymentWebhookEvent` as `DISCREPANCY_FLAGGED` / `UNMAPPED_EVENT` for review; `EXPIRED` is enforced deterministically via `expiresAt` clock if unpaid; `REFUNDED` requires explicit provider confirmation adapter support. |

### Recoverable Notification When Mobile App Is Closed
1. Backend persists `PaymentWebhookEvent` + updates `PaymentIntent` + `PaymentLeg` + `Sale` atomically in DB.
2. Backend appends an entry to `payment_status_events` (cursor-indexed by monotonic `seq` + `storeId`).
3. If mobile app is open, it receives SSE / WebSocket notification immediately; **if mobile app was closed, killed, or offline**, upon reopening it calls `GET /v1/stores/:storeId/payment-events?sinceSeq=<lastSeq>` and reconciles every confirmed payment deterministically.

---

## 3. Offline State Machine & Transactional Outbox Rules

### Strictly Separated Sync & Confirmation States
- `LOCAL_ONLY`: Draft/local state not yet queued for server sync.
- `PENDING_SYNC`: Committed atomically to local SQLite AND enqueued in `outbox_events` awaiting server acknowledgment.
- `SYNCED`: Server acknowledged the idempotent mutation (`clientMutationId`).
- `PENDING_PAYMENT_CONFIRMATION`: Electronic payment (`CODI_QR` / `PAYMENT_LINK`) created with `pey`; awaiting authenticated external webhook. **NEVER treated as confirmed locally.**
- `CONFIRMED`: Payment confirmed either locally (for `CASH` only) or via authenticated server webhook (for `CODI_QR` / `PAYMENT_LINK`).

### Core Offline Guarantees
1. **Cash & Fiado Offline:** Work 100% locally in SQLite inside ACID transactions, writing both domain rows and an `outbox_events` row atomically.
2. **CoDi / Electronic Payments Online-Required:** Creating a CoDi QR or Payment Link requires connectivity to our backend → `pey`. If offline, the UI explicitly informs the merchant and offers Cash or Fiado fallback — NEVER fakes a QR or payment confirmation.
3. **No Last-Write-Wins for Money, Cash, or Inventory:** All cash (`CashMovement`), inventory (`StockMovement`), and debt (`ReceivableEntry`) mutations are **append-only idempotent delta events** keyed by `idempotencyKey` (`clientMutationId`). Duplicate sync deliveries return `200 OK (already applied)` without double-counting.
4. **MVP Single Primary Device Rule & Multi-Device Behavior:**
   - MVP enforces **1 primary device per store** (`Store.primaryDeviceId`) via device lease token on sync.
   - **Documented Multi-Device Behavior:** If a second device attempts to sync mutations while another primary device holds the active cash session, the server rejects non-idempotent cash-session mutations with `409 DEVICE_CONFLICT` and forces a read-only refresh or explicit device handoff (preventing split-brain cash drawers). Multi-device delta sync (PowerSync/HLC) is scheduled for V1.
