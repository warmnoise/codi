# Análisis Competitivo Profundo — México y LATAM (`competitive-analysis.md`)

*Investigación verificada en web (diciembre 2026) sobre los 8 competidores solicitados + 4 referentes clave de mercado.*

## 1. Matriz Comparativa (12 Competidores)

| App | Segmento y Plataforma | Cobros QR/Enlace y Confirmación Real | Métodos de Pago | Inventario (Scan/Cat/Caducidad) | Fiado (Libreta/WA) | Caja y Reportes | Offline | IA | Precio (MXN/mes) | Quejas Principales de Usuarios |
|---|---|---|---|---|---|---|---|---|---|---|
| **Punto Stock** | Abarrotes/farmacias (Android) | **Manual** (marcar pagado) | Efectivo, tarjeta/SPEI manual | Escáner, alerta stock bajo; sin cat. MX | Sí (saldos/abonos) | Apertura/cierre, Excel | **Sí** | No | Freemium (tiers opacos) | Muy nicho, solo Android, sin pagos integrados |
| **Cajón** | Tienditas/ferreterías (iOS/And/Web) | **Manual** (enlaces ext. MP/Clip) | Efectivo, MP/Clip ext., CFDI | Unidades/kg/m, escáner | Sí (ctas. corrientes) | Cortes, utilidad | **Sí** | Gen. anuncios (Pro) | Gratis base; planes MXN | Multitienda y funciones clave en Pro |
| **ONESTOP** | Tienditas MX (And/iOS) | **No auto-SPEI** (MP Point tarjeta) | Efectivo, MP Point, SPEI manual | Inv + **caducidad + merma** | Sí | Caja y utilidad | Parcial | **"Ona"** asistente IA | $0/mes (comisión tx) | Huella temprana; SPEI sigue siendo manual |
| **QUIUBO** | Retail/servicios MX (And/iOS) | **Manual** | Efectivo, tarjeta/SPEI manual | Inv + granel/promos | Sí | Caja y reportes | **Sí** | No | **Pro $649, Max $999** | Precio mensual alto; UX móvil lenta en pico |
| **Abona** | Microcrédito/tienditas (And/Web) | **Manual** | Efectivo, abonos manuales | Inventario básico | **Fuerte** (Fiado+WA) | Básico | Cloud-first | No | Gratis, Fía $99, Cobra $149 | Sin CFDI/SAT; inventario muy limitado |
| **Tu Tiendita** | Abarrotes/tianguis (And/iOS) | **Solo MP** (no SPEI nativo) | Efectivo, MP/OXXO | Inv + granel | Sí + WA | Caja y reportes | Limitado | Voz/foto ("Tito" iOS) | Gratis / ~$160 Pro | Caídas de sincronización con mala señal |
| **Yimi** | Retail y F&B MX (And/iOS/Web) | **No auto-SPEI** | Efectivo, registro tarjeta/SPEI | Completo | Sí + lealtad | Caja y P&L | **Sí** | No core | ~$255–300 Plus; ~$580–650 Prem | Config avanzada/hardware exige panel web |
| **Loyverse** | SMB global/cafés (And/iOS/Web) | **No auto-SPEI** (Clip/MP ext.) | Efectivo, Clip/MP externo | Avanzado (de pago) | **No nativo** | Caja y reportes | **Sí** | No | $0 core; add-ons ~$120–500 c/u | Add-ons en USD; sin fiado ni CFDI MX |
| **Treinta** | Microcomercios LATAM (And/iOS/Web) | **No auto-SPEI** (links externos) | Efectivo, links | Inv + catálogo | **Fuerte** (Fiado+WA) | Caja y utilidad | Online-first | Audio/texto IA | ~$299–600 | Fuerte dependencia de internet; web en Pro |
| **Kyte** | Retail móvil LATAM (And/iOS/Web) | **No auto-SPEI** (Stripe links) | Efectivo, Stripe links | Inv + catálogo | Sí + WA | Caja y gastos | **Sí** | Copy IA | Gratis / ~$189–499 | Web/multiusuario de pago; sin CFDI; bugs sync |
| **Pulpos** | PyMEs formales MX (Web+App) | **Auto tarjeta (Clip)**; SPEI manual | **Divididos**, Clip, CFDI 4.0 | **Mejor en clase** (lotes, caducidad, kits) | Crédito/apartados | P&L completo, CFDI | **Sí** | No | $89–$599+IVA (anual) / hasta $859 | Web-first (no móvil nativo); caro para micro |
| **Mercado Pago / Clip** | Todos los comercios MX (Pagos) | **REAL Auto** (MP QR, Tap-to-Pay) | **Tap-to-Phone**, tarjetas, QR (~3.5–3.6%+IVA) | Catálogo básico; sin mermas | **Ninguno** | Solo ventas/depósitos | **No** | No | $0/mes + ~4.1% efectivo/tx | Sin fiado, sin caja real, sin inventario ni P&L |

## 2. Los 5 Vacíos Sin Resolver en el Mercado (Nuestra Oportunidad Real)
1. **Cero confirmación automática nativa de SPEI dentro de un POS móvil:** Fuera del QR cerrado de Mercado Pago y tarjetas de Clip, **el 100% de las apps de tienda obligan a revisar la app bancaria y marcar "pagado" manualmente**.
2. **Fractura "Pagos vs. Sistema de Tienda":** MP/Clip tienen pagos reales pero cero gestión (sin fiado, sin caja, sin utilidad). Las apps de tienda tienen gestión pero cero conciliación real de pagos.
3. **Fiado desconectado del cobro:** Abona y Treinta mandan recordatorios por WhatsApp, pero **sin enlaces de cobro auto-conciliables** que liquiden la deuda y actualicen la caja al instante.
4. **Brecha Offline vs. Fiado/México:** Loyverse/QUIUBO funcionan offline pero carecen de fiado nativo o cobran $649+/mes; Treinta/Tu Tiendita tienen fiado pero fallan sin señal.
5. **Sin IA práctica de entrada de datos ni finanzas reales:** Ningún competidor combina **Foto-a-Inventario** (ticket del proveedor → stock + costo unitario) con un **Asistente IA determinista** libre de alucinaciones sobre la caja real de la tienda (V1).
