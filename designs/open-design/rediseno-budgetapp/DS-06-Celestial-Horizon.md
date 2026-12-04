# Design System 06 — Celestial Horizon (Cielo Cerúleo y Perla Esmerilada)

## 1. Filosofía Estética y Referencias
- **Inspiración Directa:** Imagen de referencia adjunta (*"Habit rhythm / A Mindful Week"*) llevada al terreno de la paz mental financiera.
- **Tesis de Diseño:** Registrar un gasto suele disparar micro-estrés por el uso de números rojos, signos menos agresivos y calculadoras duras. **Celestial Horizon** transforma la pantalla en un horizonte atmosférico cerúleo donde el ritmo del mes se lee como un arco solar/lunar y los gastos se asientan como un **"Susurro de 1 toque"** mediante burbujas suaves.

## 2. Sistema Tipográfico y Jerarquía
- **Display Editorial Serif:** `Cormorant Garamond` (pesos `500`–`600`, tracking `-0.015em`) — trazos altos y serenos para el titular *"Un Mes en Calma"*.
- **UI Sans Humanista:** `Figtree` (pesos `400`–`700`) — curvas cálidas y legibilidad relajada en cápsulas translúcidas.
- **Cifras Tabulares Bimonetarias:** `Fira Code` con `font-variant-numeric: tabular-nums`.

## 3. Paleta Dual (Modo Oscuro Cielo Crepuscular / Modo Claro Bruma Matinal)
| Token Semántico | Modo Oscuro (Twilight Sky) | Modo Claro (Morning Sky) | Uso Arquitectónico |
| :--- | :--- | :--- | :--- |
| `--bg-gradient` | `#091E42 → #144587 → #3E78BE → #9EBEE3` | `#B8D8F8 → #DAEBFB → #F2F7FD → #FFFFFF` | Cielo atmosférico continuo de arriba a abajo |
| `--bg-pearl-card` | `rgba(242, 248, 255, 0.86)` | `rgba(255, 255, 255, 0.90)` | Tríptico de tarjetas perladas esmeriladas |
| `--bg-surface` | `rgba(16, 46, 94, 0.62)` | `rgba(255, 255, 255, 0.78)` | Láminas translúcidas con borde especular `1px` |
| `--accent` | `#38BDF8` (Luminous Sky) | `#1A5FB4` (Cerulean Calm) | Perla del horizonte y barras de progreso suaves |
| `--income` | `#6EE7B7` (Seafoam Calm) | `#0D7A5F` (Mint Serenity) | Ingresos y libertad financiera |

## 4. Iconografía Fina y Experiencia Sin Estrés
1. **Iconos de Trazo Fino (`1.25px`):** Todos los iconos vectoriales usan `stroke-width="1.25"` alojados en orbes translúcidos circulares.
2. **Arco de Horizonte Interactivo (`LUN` a `DOM`):** Curva SVG con perla luminosa interactiva que acompaña el ritmo diario sin barras de alerta.
3. **Susurro de Gasto (1-Tap Stress-Free):** Burbujas de monto suaves (`$ 5.000`, `$ 12.000`, `$ 18.500`, `$ 35.000`) + cápsulas con Smart Chips para anotar en 1 segundo sin estrés.
