# Design System 07 — Botanical Mist & Silk (Bruma de Eucalipto y Seda Translúcida)

## 1. Filosofía Estética y Referencias
- **Inspiración:** Variante orgánica y biofílica de la imagen de referencia, combinada con la serenidad sensorial de *Endel*, *Aesop* y *Oura*.
- **Tesis de Diseño:** Reemplaza los azules fríos por una **bruma de eucalipto, salvia y seda tibia**. Elimina por completo el concepto punitivo del gasto: cada registro se trata como *"recursos destinados con intención"* mediante un deslizador suave de seda y cápsulas con Smart Chips integrados.

## 2. Sistema Tipográfico y Jerarquía
- **Display Editorial Serif:** `Newsreader` (con cursiva óptica relajante para *"Respira, vas con +15% de calma"*).
- **UI Sans:** `Albert Sans` (pesos `400`–`700`) — geometría orgánica de baja fatiga visual.
- **Cifras Tabulares:** `Martian Mono` (`tabular-nums`).

## 3. Paleta Dual (Modo Oscuro Noche de Eucalipto / Modo Claro Rocío y Seda)
| Token Semántico | Modo Oscuro (Eucalyptus Night) | Modo Claro (Morning Dew & Silk) | Uso Arquitectónico |
| :--- | :--- | :--- | :--- |
| `--bg-gradient` | `#0D1E1B → #1B3B34 → #3B665B → #8BAEA3` | `#C5DDD3 → #E1EFE9 → #F5F7F4 → #FCFBF9` | Gradiente botánico relajante |
| `--bg-pearl-card` | `rgba(248, 246, 240, 0.88)` | `rgba(255, 254, 251, 0.92)` | Cápsulas de seda marfil translúcida |
| `--accent` | `#A7F3D0` (Mint Dew) | `#1F5E4E` (Botanical Sage) | Doble Halo de Respiración y deslizador suave |
| `--expense` | `#FDE68A` (Champagne Glow) | `#3D6B5E` (Cypress Soft) | Gastos sin color rojo punitivo |

## 4. Mejoras de Experiencia Anti-Estrés
1. **Doble Halo de Respiración Financiera:** Compara el tiempo transcurrido del mes (halo exterior punteado) contra los recursos usados (arco de seda interior) mostrando el margen positivo de tranquilidad.
2. **Deslizador de Seda + Cápsulas 1-Tap:** Permite elegir un monto deslizando suavemente una perla o tocando una burbuja, y asentarlo en cualquier categoría o Smart Chip (`Colegio`, `Carrefour`, `PedidosYa`) desde la misma tarjeta.
