# Matriz Legal, Regulatoria, Privacidad y Seguridad (`legal-regulatory-security.md`)

*Clasificación de viabilidad jurídica: **T1** Evidencia normativa primaria | **T2** Interpretación preliminar | **T3** Validación obligatoria pendiente con abogado mexicano.*

## 1. Matriz Normativa Vigente (México 2025–2026)

| Área / Norma | Disposición Aplicable | Impacto Práctico en Smartphone Merchant OS | Nivel |
|---|---|---|---|
| **Ley Fintech (LRITF Arts. 22–25, 46)** | Licencia IFPE y cuentas concentradoras segregadas (CNBV/Banxico) | **NO custodiamos ni administramos fondos.** Toda CLABE virtual y liquidación SPEI corre bajo contrato tripartito con IFPE/BaaS/STP licenciado (dueño de KYC/PLD/FT). Evita 14–24+ meses y ~$4.5M+ MXN de capital IFPE. | **T1 / T3** (contrato BaaS) |
| **Banxico Circular 14/2017 y Circulares 9/2026 & 10/2026** | Reglas SPEI/DiMo/CoDi y Homologación UX obligatoria desde **14/12/2026** | No somos Participante Indirecto; consumimos BaaS/IFPE. La homologación de ≤4 pasos en apps bancarias impulsa la adopción de nuestros QR SPEI/DiMo en 2027. | **T1** |
| **Crédito / Fiado (LGOAAC / SOFOM)** | Regulación de otorgamiento de crédito | El **fiado es 100% libreta digital otorgada por el propio comerciante** (cero fondeo, cero scoring crediticio propio, cero riesgo de balance → **cero licencia SOFOM**). | **T1 / T2** |
| **Tarjetas (PCI DSS v4.0 & PCI MPoC)** | Estándar de seguridad de datos de tarjeta y SoftPOS | **Fuera de alcance PCI DSS** para flujos SPEI/efectivo; **SAQ-A** para enlaces de pago Stripe/Conekta; en V1, **Stripe Terminal SDK certificado MPoC** absorbe 100% del kernel NFC/PIN-on-Glass. | **T1** |
| **Fiscal / SAT (CFF Arts. 17-K, 29, 29-A, 30; LISR 113-E–113-J; RMF 2026)** | CFDI 4.0, REP 2.0 (cancelación 3 días), retención 5 años, PAC (Secc. 2.7.2) | **Modo Formal / RESICO está APAGADO por defecto** en MVP. Al activarse en V1: timbrado 100% delegado a PAC autorizado (Facturama/SW Sapien), bóveda XML 5 años (S3 Object Lock), **NUNCA custodiar `e.firma`**, y ToS explícito como *herramienta informativa* (el contador/contribuyente valida declaraciones; evita *Esquemas Reportables* CFF Arts. 197–202). | **T1 / T3** (ToS fiscal) |
| **Privacidad (Nueva LFPDPPP, DOF 20/03/2025)** | Abroga ley de 2010; **INAI extinto** → autoridad: **Secretaría Anticorrupción y Buen Gobierno**; Art. 8 consentimiento expreso | *Aviso de Privacidad* debe nombrar a la nueva autoridad (nunca INAI). Exige **consentimiento expreso** (Art. 8) para RFC, CLABE, historial financiero y CFDI; mecanismo ARCO (20 días); cláusulas *Responsable/Encargado* (DPA) para datos de clientes de fiado. | **T1 / T3** (redacción legal) |
| **Consumidor y App Stores (LFPC Art. 76 Bis, Apple 3.1.3, Google Play)** | Precios en MXN, suscripciones, cancelación fácil y facturación móvil en México | México **no** tiene exenciones anti-steering de Apple/Google (15–30% IAP y sin CFDI deducible). **Solución obligatoria:** cobro de suscripción vía **Web/WhatsApp** (Stripe MX / SPEI con CFDI 4.0) y app móvil como *companion* de solo inicio de sesión (Apple 3.1.3(c)). | **T1 / T2** |
| **Estructura Corporativa e IP (LGSM / LMV / IMPI)** | S.A.P.I. de C.V. vs. SAS (tope $7.67M MXN en 2026); IMPI Clases 9, 36, 42 | Constituir **S.A.P.I. de C.V.** (evitar SAS por prohibición de inversionistas corporativos); registrar marca y logo ante IMPI en Clases 9, 36 y 42. | **T1** |

## 2. Seguridad, Privacidad y Continuidad Operativa
- **Aislamiento Multi-Tenant y Anti-Robo en Mostrador:** PostgreSQL con **Row-Level Security (`tenant_id`)**, SQLite cifrado con **SQLCipher** en el celular, **PIN de 4 dígitos del dueño** para cancelaciones o descuentos >10% (MVP), y MFA TOTP/WebAuthn para panel web/admin.
- **Seguridad de Webhooks SPEI/Pagos:** Verificación estricta HMAC/mTLS → cola SQS → inserción atómica con `UNIQUE(provider, clave_rastreo)` + conciliación nocturna contra estado de cuenta BaaS.
- **Bóveda de Llaves CSD (V1):** Cifrado de envolvente vía AWS/GCP KMS o bóveda del PAC; **prohibición absoluta de custodiar llaves privadas `e.firma`**.
- **Estándares:** **OWASP ASVS Level 2** + pentest anual (requisito contractual de BaaS/STP); SOC 2 Type II / ISO 27001 como buena práctica al escalar a B2B/bancos.
- **Recuperación ante Desastres (Robo/Pérdida de Celular):** Respaldo incremental cifrado a la nube + restauración instantánea en teléfono nuevo vía OTP/WhatsApp. En backend: PITR PostgreSQL (**RPO ≤ 5 min, RTO ≤ 1 hr**) y WORM S3 Object Lock (5 años para XML).
