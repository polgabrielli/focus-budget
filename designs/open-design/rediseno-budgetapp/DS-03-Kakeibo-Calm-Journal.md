# Design System 03 · Kakeibo Calm Journal
## Filosofía y Referencias
Inspirado en el método japonés **Kakeibo (家計簿 — libro de cuentas para la economía doméstica)**, la estética editorial de **Kinfolk** y la papelería de **Muji**. Diseñado específicamente para **reducir la ansiedad financiera en usuarios con TDAH**: reemplaza los gráficos agresivos y las alertas rojas estridentes por una narrativa conversacional serena, texturas de papel washi/lino y una visualización orgánica de jardín de piedras.

## Estrategia Anti-Slop
- **Narrativa en lugar de "Hero Metric" vacío:** El primer vistazo abre con una frase editorial clara que resume cuántos días quedan del mes, cuánto dinero real tenés disponible hoy y cómo viene tu ritmo.
- **Paleta Botánica y Mineral:** Cero grises azulados de Tailwind (`slate-800`). Usa Lino Washi (`#FAF6F0`), Carbón Sumi (`#1E1C1A`), Verde Matcha (`#285943`), Terracota Persimón (`#C85A32`) y Noche de Ciprés (`#111614`).
- **Tipografía de Alta Legibilidad:** Combina una serifa editorial clásica (`Libre Caslon Text`) para los resúmenes reflexivos con `Atkinson Hyperlegible` (creada por el Braille Institute) para garantizar lectura instantánea sin fatiga visual.

## Tokens de Color (Modo Claro y Modo Oscuro Switcheable)

| Token CSS | Modo Claro (Washi Linen) | Modo Oscuro (Kyoto Cypress) | Uso Semántico |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FAF6F0` | `#111614` | Papel de fondo cálido y descansado |
| `--bg-surface` | `#FFFFFF` | `#18201D` | Hojas de registro y tarjetas de reflexión |
| `--bg-elevated` | `#F1ECE2` | `#202A26` | Contenedores secundarios y chips |
| `--text-primary` | `#1E1C1A` | `#EFECE6` | Tinta principal Sumi / Pergamino claro |
| `--text-secondary` | `#5C564F` | `#A3B0A9` | Notas al margen y contextos |
| `--accent-primary` | `#285943` | `#52B788` | Acento Matcha / Bambú para acciones positivas |
| `--semantic-expense` | `#C85A32` | `#E07A5F` | Terracota suave (no punitivo) para gastos |
| `--semantic-warning` | `#B67B1E` | `#E9C46A` | Ocre dorado para "Después veo" y recordatorios |

## Sistema Tipográfico
- **Reflexión y Balance (`--font-serif`):** `'Libre Caslon Text', serif` — Aporta calidez humana y jerarquía editorial.
- **Interfaz y Lectura Rápida (`--font-sans`):** `'Atkinson Hyperlegible', sans-serif` — Máxima diferenciación de caracteres para evitar errores de lectura en TDAH.
- **Importes y Fechas (`--font-mono`):** `'Inconsolata', monospace` — Limpia, abierta y humanista.

## Arquitectura de Componentes
1. **Encabezado de Cuaderno Kakeibo:** Muestra el pulso del mes en lenguaje natural + barra de piedras orgánicas proporcionales al gasto de cada pilar.
2. **Agrupación por Intención Vital:** Las 8 categorías se presentan como tarjetas horizontales amplias con sus Smart Chips visibles directamente en la tarjeta para registrar en 1 solo toque.
3. **Bitácora Cronológica Suave:** Historial con líneas punteadas de libro contable japonés y sección "Después veo" tratada como una bandeja de calma ("Sin apuro: clasificá cuando quieras").
