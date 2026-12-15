# Estrategia de Pagos e Infraestructura de Cobro (`payments-strategy.md`)

## 1. Realidad Verificada de Rieles de Pago en México (2026)
- **Apple Tap to Pay on iPhone:** **Activo en México desde el 24 de marzo de 2026** (primer país en LatAm; iPhone XS+). Soportado por **Stripe Terminal**, Adyen, Clip, Mercado Pago y Visa Acceptance SDK.
- **Stripe Terminal MX (Android + iPhone):** Activo (Public Preview) en México con un solo SDK certificado **PCI MPoC** para tarjetas presentes (Visa, Mastercard, Amex, Carnet). **Limitaciones críticas verificadas:** (1) Exige **RFC personal de 13 caracteres + CLABE** en Stripe Connect; (2) **NO soporta Meses Sin Intereses (MSI)** en tarjeta presente (solo en enlaces online); (3) ~64% de smartphones en México cuestan <$250 USD con penetración NFC irregular en equipos <$3,000 MXN.
- **Banxico Circulares 9/2026 & 10/2026 (obligatorias desde el 14 de diciembre de 2026):** Estandarizan en todas las apps bancarias un flujo de ≤4 pasos desde pantalla principal para transferencias, QR con monto/referencia precargada y DiMo (10 dígitos).
- **Banxico CEP:** No existe API REST pública instantánea (portal con CAPTCHA + hasta 30 min de retraso bancario). **Nunca** usar *scraping* de CEP para POS en tiempo real.

## 2. Enrutamiento Híbrido Inteligente (Solución a los Unit Economics)

| Rango / Escenario | Método Recomendado | Costo Estimado | Ventaja Estratégica |
|---|---|---|---|
| **Efectivo (cualquier ticket)** | Registro local offline (`SETTLED_LOCAL`) | **$0 MXN** | Cero fricción, funciona 100% sin señal. |
| **Tickets <$250 MXN (Digital)** | QR DiMo/CoDi estático del comercio (manual) o **Tap-to-Phone (V1)** (~2.9–3.5% + IVA = $2.90–$3.50 en $100) | <$3.50 MXN | Evita quemar $3.50–$4.00 de CLABE virtual en tickets pequeños. |
| **Tickets ≥$250 MXN (Mostrador o Remoto)** | **QR / Enlace SPEI Dinámico** vía CLABE virtual BaaS/STP | **$3.00–$4.00 MXN fijos** (baja a $0.50–$1.50 con STP directo a escala) | Ahorra al comercio >60%–90% frente al 4.1% de tarjeta ($10.25 en $250; $41 en $1,000) con **confirmación webhook en 3–10 seg**. |
| **Compras con Tarjeta / MSI (Remoto o sin NFC)** | **Enlace de Pago Online (Stripe MX / Conekta)** vía `wa.me` | ~3.5% + $3–$4 MXN + IVA | Funciona en **cualquier celular sin NFC** y **desbloquea Meses Sin Intereses (MSI)**. |
| **Fiado / Crédito del Comercio** | Libreta digital (`LEDGER_IOU`) + enlace SPEI/Tarjeta por `wa.me` | $0 al anotar; tarifa al cobrar digital | Conciliación automática al pagarse; cero riesgo crediticio para nosotros. |

## 3. Arquitectura de Pagos Divididos (Split Payments)
Cada venta (`Order`) contiene `1..N` registros inmutables `PaymentLeg`:
- Ejemplo: `$200 efectivo [SETTLED_LOCAL]` + `$380 SPEI [PENDING_PROVIDER → CONFIRMED]` + `$100 fiado [LEDGER_IOU]`.
- Las patas de efectivo y fiado se confirman localmente offline; las patas electrónicas **únicamente** pasan a `CONFIRMED` al recibir el **webhook firmado del servidor** (HMAC/mTLS + `clave_rastreo` única en SQS). Nunca se confía en capturas de pantalla.

## 4. Qué Desarrollamos Nosotros vs. Terceros Certificados

| Capa | Construimos Nosotros | Tercero Certificado / Regulado (OBLIGATORIO Comprar) |
|---|---|---|
| **Checkout, Carrito y Pagos Divididos** | UI móvil, POS calculadora, máquina de estados `PaymentLeg`, libreta de fiado, orquestador de webhooks | — |
| **SPEI / DiMo / CLABEs Virtuales** | Generador de QR dinámico, reglas de enrutamiento (>$250), reconciliación de orden | **IFPE / BaaS / STP** (Prometeo, Fintoc, STP — cuentas concentradoras, PLD/KYC, liquidación) |
| **Tarjetas (Online Links & V1 Tap-to-Phone)** | Flujo de cobro y onboarding embebido | **PSP Certificado PCI MPoC** (Stripe Connect / Terminal MX, Adyen o Conekta) |
| **Facturación CFDI 4.0 (V1 Opt-In)** | Borrador CFDI, QR Autofacturación, bóveda 5 años | **PAC Autorizado SAT** (Facturama primario / SW Sapien respaldo) |
