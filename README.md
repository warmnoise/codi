# Merchant OS — Web

Esta es la version web de merchantOS. MerchantOS tambien se penso para version de navegador ya que la mayor parte del trafico en internet es gracias a los navegadores, así que se veo viable crear esta versión del proyecto.

El proyecto principal esta en: [merchant-os](https://github.com/sebastiangp0/merchant-os)

---

## Capturas
Para una mejor apreciación del proyecto adjuntamos las siguientes capturas:

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/1.png" width="210" alt="Pantalla Vender" />
    </td>
    <td align="center">
      <img src="docs/screenshots/2.png" width="210" alt="Pantalla Cajas y Finanzas" />
    </td>
    <td align="center">
      <img src="docs/screenshots/3.png" width="210" alt="Pantalla Libreta de fiado" />
    </td>
  </tr>
  <tr>
    <td align="center"><b>1. Vender</b><br/><sub>La pequeña terminal para hacer cobros</sub></td>
    <td align="center"><b>2. Cajas y Finanzas</b><br/><sub>Un pequeño apartado para ver el resumen financiero del negocio</sub></td>
    <td align="center"><b>3. Libreta de fiado</b><br/><sub>Una libreta digital para gestionar creditos que como negocio otorgamos<sub></td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/4.png" width="210" alt="Pantalla Stock" />
    </td>
    <td align="center">
      <img src="docs/screenshots/5.png" width="210" alt="Pantalla Historial" />
    </td>
    <td align="center">
      <img src="docs/screenshots/6.png" width="210" alt="Pantalla Equipo" />
    </td>
  </tr>
  <tr>
    <td align="center"><b>4. Stock</b><br/><sub>Nuestro pequeño control de inventarios</sub></td>
    <td align="center"><b>5. Historial</b><br/><sub>Importante para poder ver ventas o movimientos de caja al momento</sub></td>
    <td align="center"><b>6. Equipo</b><br/><sub>Poder otorgar a mas de una persona acceso a nuestra aplicación.</sub></td>
  </tr>
</table>

---

## Stack web

- React 19 + TypeScript + Vite
- React Router
- Tailwind CSS v4
- Conectado a `@merchant-os/api`

---

## Correrlo en local

```bash
pnpm install
pnpm --filter @merchant-os/api dev
pnpm --filter pinocchio-r-front dev
```
