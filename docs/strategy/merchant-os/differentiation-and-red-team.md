# Diferenciación Competitiva, Riesgos y Red Team (`differentiation-and-red-team.md`)

## 1. Por Qué Un Comerciante Elegiría Nuestro Producto Frente a Competidores
| Competidor | Su Fortaleza | Su Debilidad Estructural | Nuestra Ventaja Defendible |
|---|---|---|---|
| **Mercado Pago / Clip** | Terminales subsidiadas, Tap-to-Pay, crédito instantáneo | Protegen **~4.1% MDR** (nunca empujarán SPEI de costo fijo); **cero** fiado, caja real, PIN anti-robo ni P&L | Ahorramos >60–90% en comisiones en tickets ≥$250 MXN vía SPEI verificado + resolvemos caja, fiado y exportación contable en la misma pantalla. |
| **Treinta / Abona / Tu Tiendita** | Libretas de fiado populares en LATAM | **Cero confirmación automática SPEI**, alta dependencia de internet, alto churn en informales | Confirmación real por webhook (cero capturas falsas) + enlaces de cobro que liquidan el fiado automáticamente + offline-first real. |
| **Yimi / Loyverse / Kyte / QUIUBO** | POS offline maduros | **Cero SPEI auto-confirmado**, Loyverse sin fiado ni CFDI, QUIUBO cuesta $649–$999/mes | Cobros verificados nativos + fiado conectado a WhatsApp (`wa.me`) a $249 MXN/mes + camino opt-in a CFDI/RESICO en V1. |
| **Eleventa / Pulpos** | Inventario profundo y CFDI | Web/PC-first (exigen computadora) o caros para micro-negocios | 100% móvil-nativo desde un celular, sin PC ni hardware costoso, con Foto-a-Inventario e IA determinista en V1. |

## 2. Hallazgos del Red Team Independiente (Ciclo 5 — Alto Razonamiento) y Correcciones Aplicadas

| Riesgo Crítico Detectado por Red Team | Impacto Si Se Ignora | Corrección Obligatoria Ya Incorporada |
|---|---|---|
| **1. ICP de Tienditas Informales (<$100 MXN, puro efectivo/*granel*)** | 60–80% churn a 90 días; nadie escanea $15 MXN en hora pico; rechazo a KYC/RFC por miedo al SAT. | **Pivote de ICP Día 1:** Comercios y servicios urbanos semi-formales ($250–$2,500 MXN/ticket) que ya tienen RFC/CLABE (ferreterías, farmacias indep., estéticas, talleres, veterinarias, boutiques, cafés, clínicas). |
| **2. Trampa de Tap-to-Phone & Stripe Connect MX** | Equipos <$3,000 MXN tienen NFC irregular; Stripe Terminal MX no tiene MSI en persona y exige RFC/CLABE. | **Cuña de pagos invertida:** MVP lidera con **enlaces/QR SPEI dinámicos + enlaces online Tarjeta/MSI** (cero requisito NFC, sí habilita MSI); Tap-to-Phone pasa a capacidad opt-in en V1. |
| **3. Frankensystem de 12 módulos en MVP** | Parálisis de desarrollo (>9 meses) y UX saturada imposible de adoptar. | **MVP quirúrgico de 8–10 semanas:** POS calculadora + escaneo opcional + caja con PIN dueño + fiado con enlaces `wa.me` auto-conciliables + Excel mensual. IA, PowerSync y RESICO condicionados a **>40% retención D30 y ≥150 clientes pagando**. |
| **4. Impuesto Apple/Google IAP (15–30%) y Costo/Baneo Meta WABA** | Erosión severa de margen y riesgo de bloqueo de número compartido al cobrar fiados. | Checkout de suscripción **100% Web/WhatsApp** (0% IAP + CFDI 4.0 deducible) y cobros de fiado por **`wa.me` ($0 costo API, cero riesgo de baneo)** en MVP. |
| **5. Custodia Irregular (CNBV) y Responsabilidad Fiscal (SAT)** | Clausura regulatoria o demandas por expulsión RESICO. | Cero custodia de fondos (contrato tripartito BaaS/IFPE), cero custodia de `e.firma`, Modo Formal apagado por defecto y validación jurídica Tier 3 obligatoria antes de Go-Live. |
