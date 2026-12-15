# Modelo de Negocio, Precios y Viabilidad Financiera (`business-and-pricing-model.md`)

*Nota de rigor (ajustado tras Red Team Cycle 5 y Gap Review Cycles 6–7): Se descartó el modelo "$0 Gratis financiado por 35 bps de Tap-to-Phone" por generar apenas $45–$60 MXN/mes frente a un churn realista de PyMEs mexicanas (7%–9%/mes). La suscripción se cobra por **Web/WhatsApp** (0% impuesto Apple/Google IAP + emisión de CFDI 4.0 deducible).*

## 1. Arquitectura de Precios (MXN, IVA Incluido)
- **Prueba Gratuita 14 Días (Todo Incluido):** Sin tarjeta obligatoria; objetivo: lograr ≥5 cobros verificados o ≥1 fiado cobrado en los primeros 7 días.
- **Plan Pro — $249 MXN/mes (Core MVP / V1):**
  - POS offline rápido + escáner cámara + caja (apertura/cierre) + PIN dueño anti-cancelaciones.
  - Libreta de fiado + recordatorios ilimitados vía `wa.me` ($0 costo Meta API).
  - **20 cobros SPEI Dinámicos incluidos/mes** (enrutados para tickets ≥$250 MXN; excedente $4.50 MXN/tx) + enlaces ilimitados de Tarjeta/MSI (comisión PSP trasladada o absorbida según comercio).
  - Exportación mensual 1-clic a Excel/CSV para contador.
  - *En V1 suma:* Foto-a-Inventario IA, Asistente IA determinista de tienda, Tap-to-Phone opt-in y hasta 3 usuarios/dispositivos (PowerSync).
- **Plan Formal / Multi-Tienda — $449 MXN/mes (V1 Opt-In):**
  - Todo lo de Pro + **Modo Formal / RESICO** (CFDI 4.0 con 50 folios PAC/mes, QR Autofacturación, conciliación SPEI-a-CFDI, bóveda XML 5 años, portal solo-lectura para contador) + hasta 3 sucursales ($149 MXN/sucursal adicional).

## 2. Modelo Financiero y Unit Economics (Por Comercio Activo Pagando / Mes, MXN)
*Insumos verificados vs. estimados: BaaS SPEI ~$3.50 MXN/tx `[Benchmark]` (baja a $1.50 con STP directo en Optimista); IA ~$6 MXN/mes (V1) `[Est.]`; Cloud/Sync ~$15 MXN/mes `[Est.]`; PAC folio ~$0.80 MXN `[Benchmark]`; Meta API $0 en MVP (`wa.me`). Burn operativo lean estimado: **$250,000 MXN/mes** `[Est.]`.*

| Métrica (MXN / comercio / mes) | Conservador (Estrés Red Team) | Base (Realista) | Optimista (Escala + STP Directo) |
|---|---|---|---|
| **ARPU Mezclado** *(SaaS + Excedentes + Rev-Share)* | $225 | **$275** | $360 |
| **COGS Mensual** *(SPEI + Cloud + Soporte + IA/PAC)* | $72 | **$65** | $55 |
| **Utilidad Bruta / Margen Bruto %** | $153 (**68.0%**) | **$210 (76.4%)** | $305 (**84.7%**) |
| **CAC Mezclado** *(Ads + Referidos + Contadores)* | $900 | **$700** | $450 |
| **Payback (Meses)** | 5.9 meses | **3.3 meses** | 1.5 meses |
| **Churn Mensual** | 9.0% | **7.0%** | 4.5% |
| **LTV (Utilidad Bruta / Churn)** | $1,700 | **$3,000** | $6,778 |
| **Relación LTV : CAC** | **1.9x** (ajustado) | **4.3x** (sano) | **15.1x** (fuerte) |
| **Comercios para Punto de Equilibrio (@ $250k/mes)** | 1,634 comercios | **1,191 comercios** | 820 comercios |

## 3. Análisis de Sensibilidad (Qué Supuesto Puede Destruir el Modelo)
1. **Churn mensual >9%:** Si el comercio no adopta los enlaces de pago SPEI/fiado semanalmente y cancela tras 2–3 meses, el LTV:CAC cae por debajo de 2x. *Mitigación:* Retención anclada en flujo de dinero real (fiados cobrados + exportación mensual al contador) y activación guiada en las primeras 48 horas.
2. **Abuso de CLABEs virtuales en tickets pequeños:** Si usuarios procesan 100 SPEIs de $80 MXN incluidos en tarifa plana, el COGS ($350 MXN) destruye el margen. *Mitigación:* Enrutamiento estricto (CLABE dinámica solo para tickets ≥$250 MXN; tope de 20 tx incluidas + excedente automático de $4.50 MXN/tx).
3. **Impuesto App Store (15%–30%):** Cobrar dentro de la app destruiría 15%–30% del ARPU y bloquearía la deducibilidad CFDI. *Mitigación:* Checkout 100% Web/WhatsApp.
