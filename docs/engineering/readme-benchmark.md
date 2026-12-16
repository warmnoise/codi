# Benchmark de Presentación y README — Hackatón México

**Proyecto evaluado:** Merchant OS (`warmnoise/codi`, rama `merchant-os`)  
**Referencias verificadas:**
1. **Transfiéreme** — [`rarmentas/dev-dey-transfiereme`](https://github.com/rarmentas/dev-dey-transfiereme) y landing pública [`transfiereme.asware.com.mx`](https://transfiereme.asware.com.mx/) (3er lugar documentado en DevDay Exchange Community Hackathon CDMX del 7 de noviembre de 2026).
2. **DeUna** — [`Santiago-mnd/cursor-hackathon-2026`](https://github.com/Santiago-mnd/cursor-hackathon-2026) (referencia pública adicional del Hackatón México; no se atribuyen premios no documentados).

> **Nota sobre alcance:** Se verificaron públicamente ambos repositorios y la landing de Transfiéreme. Otras menciones del ecosistema se omitieron al no contar con documentación pública verificable de resultados.

---

## Tabla comparativa

| Elemento | Referencia (Transfiéreme / DeUna) | Merchant OS actual | Mejora propuesta |
|---|---|---|---|
| **Presentación inicial** | Gancho de 1 línea arriba del pliegue (*«El tendero recibe pedidos por WhatsApp y cobra con CoDi, sin terminal ni comisiones»*). | Título + subtítulo descriptivo, sin evidencia visual ni métricas de contexto arriba del pliegue. | Abrir con propuesta de valor en 1 frase, GIF real del celular operando y 3 diferenciales clave. |
| **Demo del producto** | Landing interactiva (`transfiereme.asware.com.mx`) + guía «Pruébalo en 2 minutos» paso a paso. | Solo comandos CLI de desarrollo (`pnpm dev`, `adb install`). | Sección «Pruébalo en 2 minutos» con flujo real para APK Android, Web y API, más enlace al video/GIF. |
| **Vídeos** | Espacio reservado para video de 3 min (pendiente en su README) y clips en landing. | No enlazado en el README aunque ya existe `video_highlights_editado.mp4`. | Incluir GIF animado embebido (`docs/assets/capturas/demo-flujo.gif`) extraído del recorrido real en Xiaomi. |
| **Capturas** | Tabla HTML de 4 columnas con capturas móviles reales (`docs/assets/capturas/*.png`). | Cero imágenes en el repositorio (`README.md` solo texto). | Extraer 9 capturas reales del video en Xiaomi (`docs/assets/capturas/01..09.png`) y mostrarlas en grilla visual. |
| **Flujo de usuario** | Explicación en 3 pasos (*Arma la venta → Cliente paga → Te avisamos*) + diagrama `sequenceDiagram` en Mermaid. | Lista de viñetas por pantalla sin diagrama visual de extremo a extremo. | Diagrama de secuencia Mermaid del cobro CoDi + recorrido de 3 pasos en mostrador. |
| **Arquitectura** | Desglose claro por módulos reales (Django, Flutter, WAHA, STT) sin mezclar versiones viejas. | Árbol breve de carpetas sin distinguir claramente el estado de Capacitor vs legacy `apps/mobile`. | Diagrama de arquitectura real de `merchant-os` (`apps/front` Capacitor 7 + `apps/api` SQLite + `packages/domain`). |
| **Integración pey** | Separa claramente `POST /codi/qr`, webhook firmado y modo demo (`es_demo` $0.01). | Mencionado de forma general sin separar QR en vivo vs confirmación por webhook. | Matriz explícita separando: integración técnica, generación QR en vivo (`472 bytes`), y confirmación webhook vs manual. |
| **Impacto** | Cifras verificables de INEGI 2024 (1,063,448 abarrotes), ANPEC 2025 (13.8% con terminal) y Banxico CoDi (0% comisión). | Afirmación cualitativa sin datos duros citados. | Incorporar datos verificables de INEGI / ANPEC / Banxico para dimensionar el mercado de tienditas en México. |
| **Instalación** | Comandos reproducibles + separación de variables de entorno y seguridad. | Guía básica correcta pero sin tabla de estado real de funcionalidades. | Mantener guía reproducible + tabla de estado real (`IMPLEMENTADA Y VERIFICADA`, `IMPLEMENTADA`, `PARCIAL`, etc.). |
| **Roadmap** | Tabla de fases (Fase 0 previa, Fase 1 entrega, Fase 2 planeada) con honestidad técnica. | Sin roadmap ni clasificación de madurez por capacidad. | Añadir matriz de estado real auditada sobre el código actual y roadmap claro post-hackatón. |
