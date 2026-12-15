# Investigación de Usuarios, Segmentos y Día en la Vida (`users-and-segments.md`)

## 1. Segmentación Basada en Evidencia (Lección Clave del Red Team)

| Segmento | Perfil Operativo | ¿Adopta y Paga en MVP? | Razón Verificada |
|---|---|---|---|
| **ICP Primario (Día 1): Comercio y Servicios Urbanos Semi-Formales ($250–$2,500 MXN/ticket)** | **Ferreterías/tlapalerías, farmacias independientes, estéticas/barberías, veterinarias/pet shops, talleres mecánicos, boutiques, cafés/reposterías, clínicas/consultorios** (1–5 empleados). | **SÍ (Foco MVP)** | Ya tienen RFC y CLABE (requeridos por Stripe Connect/BaaS), clientes bancarizados, pedidos/anticipos por WhatsApp, teléfonos Android gama media o iPhone, y dolor real por comprobantes falsos, control de caja y fiados/anticipos. |
| **ICP Secundario (V1/V2): Mini-súpers y Abarrotes Formales** | Tiendas con inventario estructurado, múltiples cajas y facturación ocasional. | **SÍ en V1** | Requieren escáner rápido + Foto-a-Inventario + impresora térmica BT 58mm + Modo Formal. |
| **Segmento NO prioritario en Día 1: Tienditas/Abarrotes 100% Informales (<$100 MXN/ticket, puro efectivo/*granel*)** | Puestos callejeros, fondas informales, tienditas ultra-pequeñas con teléfonos <$3,000 MXN sin NFC. | **NO (Alto churn)** | En hora pico no escanean artículos de $15 MXN ni *granel*; rechazan KYC/RFC por miedo al SAT; y los competidores (Treinta/Khatabook) sufrieron 60–80% churn a 90 días en este segmento. |

## 2. Personas Principales
- **Dueño-Operador ("Carlos", Ferretería / Taller, 38 años, 2 empleados):** Quiere saber cuánto entró en efectivo vs. SPEI vs. tarjeta, evitar que sus empleados cancelen ventas sin permiso, cobrar *fiados* sin pena y mandar un Excel limpio a su contador el día 1 de cada mes.
- **Dueña de Servicios ("Dra. Sofía / Karla", Clínica Dental / Estética, 34 años, 1 recepcionista):** Quiere que su recepcionista cobre anticipos y saldos por WhatsApp o mostrador con confirmación bancaria real **sin darle acceso a su app bancaria**.
- **Empleado / Cajero ("Luis", 24 años):** Usa un celular o tablet en mostrador para registrar ventas en <10 segundos, sin poder borrar ventas ni ver la utilidad total del negocio.

## 3. Un Día Completo Usando Smartphone Merchant OS (De Apertura a Cierre)
1. **08:30 — Apertura de Caja (30 seg):** Carlos abre la app offline en su celular, registra el fondo inicial ($1,500 MXN en monedas/billetes) y entrega el modo cajero a su empleado.
2. **10:15 — Venta Rápida en Mostrador (8 seg):** Un cliente compra material por $680 MXN (o escanea 2 códigos de barras con la cámara, o teclea el monto en la calculadora rápida). Paga **$300 en efectivo + $380 por SPEI** (pago dividido). La app genera un QR/referencia SPEI dinámica; en 5 segundos el webhook del proveedor cambia la pantalla a **PAGADO VERIFICADO** con timbre de audio (cero capturas falsas).
3. **12:40 — Venta a Crédito / Fiado sin Fricción (10 seg):** Un contratista habitual lleva $1,200 MXN fiados. Carlos elige al cliente, valida su límite de crédito ($3,000 MXN) y guarda el cargo en 1 toque. El saldo se suma a la libreta digital.
4. **14:00 — Intento de Cancelación Protegido:** El empleado se equivoca en un cobro y quiere cancelar una venta de $450 MXN; la app exige el **PIN de 4 dígitos del dueño** y deja rastro inmutable en el historial.
5. **16:20 — Cobro de Fiado por WhatsApp (1 toque, $0 costo API):** Carlos toca *"Cobrar fiado"* en un cliente con 10 días de atraso. La app abre WhatsApp (`wa.me`) con un mensaje cordial y un enlace de pago (SPEI o Tarjeta/MSI). Cuando el cliente paga desde su casa, el webhook liquida automáticamente la deuda en la libreta y actualiza el flujo de caja.
6. **20:00 — Cierre de Caja y Resumen Nocturno (2 min):** Carlos cuenta el efectivo físico, registra un gasto rápido (*"$350 pago de agua"*), y ve al instante: ventas por método (Efectivo / SPEI / Tarjeta / Fiado), diferencia de caja, cancelaciones del día y ganancia estimada. A fin de mes toca **"Exportar Excel para Contador"** en 1 clic.
*(En V1, además toma foto a la nota del proveedor para cargar inventario/costos automáticamente y pregunta por voz al Asistente IA: "¿Cuánto gané esta semana después de gastos y qué se me está acabando?").*
