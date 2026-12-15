# Data Contract, Domain Invariants & Financial Accounting Formulas

**Applies to:** `packages/domain`, `apps/api`, `apps/mobile`  
**Currency Unit Rule:** **ALL** monetary quantities MUST be stored and calculated as **signed/unsigned safe integers in minor units (`centavos`, 1 MXN = 100 centavos)**. Floating-point arithmetic (`float`/`double`) is strictly prohibited for money.

---

## 1. Core Entities (18 Required Entities) & Relationships

| # | Entity | Primary Key | Key Foreign Keys / Relations | Core Fields |
|---|---|---|---|---|
| 1 | **`Store`** | `id` (ULID) | `ownerId → Owner.id` | `name`, `currency` (`MXN`), `primaryDeviceId`, `rfc?`, `payoutClabe?`, `createdAt` |
| 2 | **`Owner`** | `id` (ULID) | 1:N `Store` | `fullName`, `phone`, `email`, `pinHash` (4-digit Owner PIN, salted scrypt/SHA-256), `createdAt` |
| 3 | **`Employee`** | `id` (ULID) | `storeId → Store.id` | `fullName`, `role` (`OWNER` \| `CASHIER`), `active`, `createdAt` |
| 4 | **`Product`** | `id` (ULID) | `storeId → Store.id` | `sku?`, `barcode?`, `name`, `unit` (`UNIT` \| `KG` \| `LITER`), `priceCents` (nullable if manual/unknown), `costCents` (nullable if unknown — NEVER invented!), `stockQtyMilli` (integer thousandths for fractional/unit qty), `minStockMilli`, `isUnknownManual`, `active` |
| 5 | **`Sale` (`Order`)** | `id` (ULID) | `storeId`, `cashSessionId`, `employeeId`, `customerId?`, `originalSaleId?` (for returns) | `kind` (`SALE` \| `RETURN`), `status` (`OPEN` \| `PARTIALLY_PAID` \| `FULLY_PAID` \| `CANCELLED`), `syncState`, `subtotalCents`, `discountCents`, `totalCents`, `paidCents`, `changeCents`, `overpaymentCents`, `amountDueCents`, `voidedByOwnerId?`, `createdAt` |
| 6 | **`SaleItem`** | `id` (ULID) | `saleId → Sale.id`, `productId? → Product.id` | `productNameSnapshot`, `barcodeSnapshot?`, `qtyMilli`, `unitPriceCents`, `unitCostCentsSnapshot` (nullable ONLY if unknown manual item; frozen at sale time for historical profit!), `lineTotalCents` |
| 7 | **`PaymentIntent`** | `id` (ULID) | `storeId`, `saleId?`, `receivableId?` | `provider` (`PEY` \| `LOCAL`), `method` (`CODI_QR` \| `PAYMENT_LINK` \| `CASH` \| `FIADO` \| `CARD_EXTERNAL`), `amountCents`, `currency` (`MXN`), `status` (9-state machine), `providerIntentId?` (`paymentLinkId`/QR id), `providerReference?`, `qrPayload?`, `paymentUrl?`, `expiresAt?`, `idempotencyKey`, `createdAt` |
| 8 | **`PaymentLeg`** | `id` (ULID) | `saleId → Sale.id`, `paymentIntentId? → PaymentIntent.id`, `cashSessionId?` | `method` (`CASH` \| `CODI_QR` \| `PAYMENT_LINK` \| `FIADO` \| `CARD_EXTERNAL`), `tenderedCents`, `appliedCents`, `changeCents`, `overpaymentCents`, `status` (`PENDING_PAYMENT_CONFIRMATION` \| `CONFIRMED` \| `CANCELLED` \| `REFUNDED`), `providerEvidenceId?` (`transactionId` / `webhookId`), `syncState`, `createdAt` |
| 9 | **`Customer`** | `id` (ULID) | `storeId → Store.id` | `fullName`, `phone`, `creditLimitCents`, `active`, `createdAt` |
| 10 | **`Receivable` (`Fiado`)** | `id` (ULID) | `storeId`, `customerId → Customer.id`, `saleId? → Sale.id` | `principalCents`, `balanceCents`, `status` (`OPEN` \| `PARTIALLY_PAID` \| `PAID` \| `CANCELLED`), `dueDate?`, `createdAt` |
| 11 | **`ReceivableEntry`** | `id` (ULID) | `receivableId → Receivable.id`, `paymentIntentId?`, `paymentLegId?` | `type` (`CHARGE` \| `PAYMENT` \| `COMPENSATING_REVERSAL`), `amountCents` (+charge / -payment), `idempotencyKey` (UNIQUE — prevents double abono), `referenceId`, `createdAt` |
| 12 | **`CashSession`** | `id` (ULID) | `storeId`, `openedByEmployeeId`, `closedByEmployeeId?` | `status` (`OPEN` \| `CLOSED`), `openingFloatCents`, `expectedCashCents`, `countedCashCents?`, `differenceCents?` (`counted - expected`), `openedAt`, `closedAt?` |
| 13 | **`CashMovement`** | `id` (ULID) | `cashSessionId → CashSession.id`, `storeId`, `employeeId` | `type` (`OPENING_FLOAT` \| `CASH_SALE` \| `FIADO_CASH_COLLECTION` \| `EXPENSE` \| `CASH_WITHDRAWAL` \| `REFUND_CASH` \| `CANCELLATION_REVERSAL` \| `CASH_DIFFERENCE_ADJUSTMENT`), `amountCents` (signed), `reason`, `referenceId`, `idempotencyKey`, `createdAt` |
| 14 | **`StockMovement`** | `id` (ULID) | `storeId`, `productId → Product.id`, `employeeId` | `type` (`SALE` \| `RETURN` \| `CANCELLATION_REVERSAL` \| `SHRINKAGE_MERMA` \| `MANUAL_ADJUSTMENT` \| `GOODS_RECEIPT`), `qtyDeltaMilli` (signed), `unitCostCentsSnapshot?`, `reason`, `referenceId`, `idempotencyKey`, `createdAt` |
| 15 | **`Supplier`** | `id` (ULID) | `storeId → Store.id` | `name`, `phone?`, `notes?`, `createdAt` |
| 16 | **`Purchase`** | `id` (ULID) | `storeId`, `supplierId → Supplier.id` | `status` (`PENDING` \| `RECEIVED` \| `CANCELLED`), `totalCents`, `paidCents`, `receivedAt?`, `createdAt` |
| 17 | **`PurchaseItem`** | `id` (ULID) | `purchaseId → Purchase.id`, `productId → Product.id` | `qtyMilli`, `unitCostCents`, `lineTotalCents` |
| 18 | **`PaymentWebhookEvent`** | `id` (ULID) | `paymentIntentId?` | `provider` (`PEY`), `webhookId` (UNIQUE — Standard Webhooks `webhook-id`), `providerEventType`, `providerTransactionId?`, `signatureVerified` (boolean), `rawPayload`, `processingStatus` (`PROCESSED` \| `DUPLICATE_IGNORED` \| `DISCREPANCY_FLAGGED` \| `REJECTED_SIGNATURE`), `discrepancyReason?`, `receivedAt` |

---

## 2. Eight Non-Negotiable Domain Invariants

1. **No Unrecorded Overpayment:** `sum(assigned PaymentLeg.appliedCents) <= Sale.totalCents`. If `tenderedCents > remainingDueCents`, the delta MUST be explicitly recorded either as `changeCents` (for `CASH`) or `overpaymentCents` (explicitly flagged).
2. **Strict Fully-Paid Rule:** A `Sale` CANNOT enter `FULLY_PAID` while `amountDueCents > 0` (where `amountDueCents = totalCents - sum(CONFIRMED non-FIADO PaymentLeg.appliedCents) - sum(settled Receivable payments)`). Note: a *Fiado* leg creates an open `Receivable`; until collected, the sale's cash/electronic collection is pending (`amountDueCents` on receivable). Specifically, for a sale settled via Cash+Fiado, the POS checkout completes (`OPEN_RECEIVABLE` / `PARTIALLY_PAID` on cash-collected basis) and NEVER marks cash collected until the `Receivable` is paid.
3. **Authenticated Electronic Evidence:** Any `PaymentLeg` with `method in {CODI_QR, PAYMENT_LINK}` CANNOT transition to `CONFIRMED` unless backed by an authenticated `PaymentWebhookEvent` (`signatureVerified = true`, matching `amountCents`, `currency`, `providerIntentId`, and `providerTransactionId`). Local UI NEVER simulates money arrival.
4. **Single-Application Idempotency:** Every `ReceivableEntry`, `PaymentWebhookEvent`, `CashMovement`, and `StockMovement` carries a `UNIQUE(idempotencyKey)` / `UNIQUE(provider, webhookId)` constraint so retries or duplicate notifications apply strictly once.
5. **Traceable Inventory Movements:** Every `StockMovement` MUST have a non-empty `type`, `reason`, and `referenceId` (e.g., `saleId`, `purchaseId`, `adjustmentId`).
6. **Immutable History (Compensating Movements):** Cancellations and returns NEVER `DELETE` rows; they append compensating `StockMovement`, `CashMovement`, and `ReceivableEntry` records referencing the original `saleId`.
7. **Historical Cost Snapshot:** `SaleItem.unitCostCentsSnapshot` is frozen from `Product.costCents` at sale creation so future supplier cost changes NEVER distort historical gross profit. Unknown manual products store `unitCostCentsSnapshot = null` (explicitly excluded/flagged as "unknown cost" — NEVER invented!).
8. **Atomic Transactions:** Every composite operation (Sale checkout, Return, Cancellation, Fiado Abono, Goods Receipt, Cash Close) executes inside a single SQLite/PostgreSQL ACID transaction (`BEGIN ... COMMIT / ROLLBACK`), guaranteeing zero partial updates across cash, stock, and receivables.

---

## 3. Inventory & Cashbox Behaviors

| Operation | Inventory Effect (`StockMovement`) | Cashbox Effect (`CashMovement`) | Receivable Effect (`ReceivableEntry`) |
|---|---|---|---|
| **Sale (Cash)** | `-qty` (`SALE`, ref: `saleId`) | `+appliedCash` (`CASH_SALE`) | None |
| **Sale (CoDi/Link)** | `-qty` on checkout (`SALE`); reversed if expired/cancelled | None (digital settles to bank) | None |
| **Sale (Fiado)** | `-qty` (`SALE`, ref: `saleId`) | None until collected | `+fiadoCents` (`CHARGE`, ref: `saleId`) |
| **Return (Linked to `originalSaleId`)** | `+returnedQty` (`RETURN`, ref: `returnSaleId`) | `-cashRefund` (`REFUND_CASH`) if cash refunded | `-fiadoCredit` (`COMPENSATING_REVERSAL`) if credited to fiado |
| **Cancellation (Owner PIN)** | `+soldQty` (`CANCELLATION_REVERSAL`) | `-cashReversed` (`CANCELLATION_REVERSAL`) | `-fiadoReversed` (`COMPENSATING_REVERSAL`) |
| **Shrinkage (*Merma*)** | `-mermaQty` (`SHRINKAGE_MERMA`, reason mandatory) | None | None |
| **Manual Adjustment** | `±deltaQty` (`MANUAL_ADJUSTMENT`, reason + Owner PIN) | None | None |
| **Pending Purchase** | **None** (stock only changes upon receipt!) | None (or expense only when paid) | None |
| **Goods Receipt** | `+receivedQty` (`GOODS_RECEIPT`, ref: `purchaseId`, updates weighted avg cost) | `-cashPaid` (`EXPENSE` if paid from cashbox) | None |
| **Expense (*Gasto*)** | None | `-expenseCents` (`EXPENSE`, reason mandatory) | None |
| **Cash Withdrawal (*Retiro*)** | None | `-withdrawalCents` (`CASH_WITHDRAWAL`, Owner PIN; NOT an operating expense!) | None |
| **Cash Difference (*Diferencia*)** | None | `countedCash - expectedCash` recorded on `CashSession` + `CASH_DIFFERENCE_ADJUSTMENT` | None |

---

## 4. Financial Accounting Formulas & Worked Example

We strictly separate **7 distinct financial concepts** (all in integer `centavos`):
1. **Gross Sales (*Ventas Brutas*):** `sum(Sale.totalCents where kind = 'SALE' and status != 'CANCELLED')`
2. **Returns (*Devoluciones*):** `sum(Sale.totalCents where kind = 'RETURN')`
3. **Net Sales (*Ventas Netas / Ingresos Devengados*):** `Gross Sales - Returns`
4. **Cash & Digital Collections (*Cobros Efectivos*):** `sum(CONFIRMED CASH + CODI_QR + PAYMENT_LINK appliedCents from sales) + sum(CONFIRMED ReceivableEntry PAYMENT amounts)` *(excludes unpaid Fiado!)*
5. **Accounts Receivable (*Cuentas por Cobrar / Saldo Fiado*):** `sum(Receivable.balanceCents where status in {'OPEN', 'PARTIALLY_PAID'})`
6. **Operating Expenses (*Gastos Operativos*):** `sum(abs(CashMovement.amountCents) where type = 'EXPENSE')` *(strictly excludes `CASH_WITHDRAWAL` owner draws!)*
7. **COGS (*Coste de Mercancía Vendida*) & Estimated Profit (*Utilidad Estimada*):**
   - `COGS = sum(SaleItem.unitCostCentsSnapshot * qty / 1000)` for net sold items with known cost (items with `null` cost are counted separately as `unknownCostRevenueCents` so profit is NEVER fabricated!).
   - `Gross Profit (Utilidad Bruta Estimada) = Net Sales (known-cost items) - COGS`
   - `Estimated Net Operating Profit (Utilidad Operativa Estimada) = Gross Profit - Operating Expenses - Shrinkage Cost (Merma)`
   - `Expected Cash in Drawer (Efectivo Esperado en Caja) = openingFloat + CASH_SALE + FIADO_CASH_COLLECTION - EXPENSE - CASH_WITHDRAWAL - REFUND_CASH - CANCELLATION_REVERSAL_CASH`

### Worked Financial Example (Verified by Automated Unit Tests)
- Opening float: `$1,000.00` (`100000` cents).
- **Sale #1:** 2 items @ `$150.00` price / `$90.00` cost = `$300.00` total (`30000` cents), paid `$300.00` Cash.
- **Sale #2:** 1 item @ `$500.00` price / `$320.00` cost = `$500.00` total (`50000` cents), Split: `$200.00` Cash + `$300.00` Fiado.
- **Fiado Abono:** Customer pays `$100.00` Cash toward Sale #2 Fiado.
- **Expense:** `$80.00` Cash for cleaning supplies (`EXPENSE`).
- **Owner Withdrawal:** `$200.00` Cash (`CASH_WITHDRAWAL` — NOT an expense!).
- **Resulting Metrics:**
  - **Net Sales:** `$800.00` (`80000` cents)
  - **Collections (*Cobros*):** `$300 + $200 + $100 = $600.00` (`60000` cents)
  - **Open Accounts Receivable (*Fiado*):** `$300 - $100 = $200.00` (`20000` cents)
  - **COGS:** `(2 × $90) + $320 = $500.00` (`50000` cents)
  - **Estimated Gross Profit:** `$800 - $500 = $300.00` (`30000` cents)
  - **Operating Expenses:** `$80.00` (`8000` cents)
  - **Estimated Net Operating Profit:** `$300 - $80 = $220.00` (`22000` cents)
  - **Expected Cash in Drawer:** `$1,000 + $300 + $200 + $100 - $80 - $200 = $1,320.00` (`132000` cents)
