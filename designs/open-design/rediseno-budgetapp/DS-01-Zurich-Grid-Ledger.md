# Design System 01 · Zürich Grid Ledger
## Filosofía y Referencias
Inspirado en los especímenes tipográficos reticulados de **Wim Crouwel (New Alphabet / Stedelijk Museum)**, la precisión tabular de **Wise** y la claridad estructural suiza. Elimina por completo las tarjetas flotantes con sombras difusas ("card bloat") y las reemplaza por una **retícula arquitectónica expuesta de 1px** donde cada celda tiene una función semántica inequívoca.

## Estrategia Anti-Slop
- **Cero tarjetas anidadas ni sombras decorativas:** La jerarquía proviene de la proporción de las celdas, el peso tipográfico y las líneas divisorias de `1px solid`.
- **Cero gradientes violetas/índigo:** Paleta anclada en Papel Archivo Suizo (`#F4F3EF`) y Carbón Blueprint (`#0C0E12`), con acento **Azul Cobalto Internacional** (`#0047AB` / `#4D88FF`) y **Bermellón Suizo** (`#D9381E`).
- **Visualización no-cliché:** En lugar del gráfico de dona genérico, utiliza una **Matriz deADN Proporcional en Barra Apilada de Alta Precisión** con reglas milimétricas.

## Tokens de Color (Modo Claro y Modo Oscuro Switcheable)

| Token CSS | Modo Claro (Archival Paper) | Modo Oscuro (Carbon Blueprint) | Uso Semántico |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F4F3EF` | `#0C0E12` | Lienzo base de la aplicación |
| `--bg-surface` | `#FFFFFF` | `#12161C` | Celdas primarias de datos |
| `--bg-elevated` | `#EAE8E1` | `#191E26` | Celdas activas / cabeceras de tabla |
| `--text-primary` | `#111315` | `#F3F4F6` | Titulares y cifras principales (Contraste > 14:1) |
| `--text-secondary` | `#4A4F55` | `#9CA3AF` | Etiquetas técnicas y metadatos (Contraste > 5.5:1) |
| `--border-grid` | `#18181B` | `#2A313C` | Retícula estructural visible de 1px |
| `--accent-primary` | `#0047AB` | `#4D88FF` | Acción primaria, foco y navegación activa |
| `--semantic-income` | `#0B6E4F` | `#2DD4BF` | Ingresos y amortización positiva |
| `--semantic-expense` | `#D9381E` | `#FF6B4A` | Salidas de caja y alertas críticas |
| `--semantic-warning` | `#B45309` | `#FBBF24` | Bandeja "Después veo" y vencimientos próximos |

## Sistema Tipográfico
- **Display & UI (`--font-sans`):** `'Schibsted Grotesk', sans-serif` — Neo-grotesca escandinava/suiza de geometría abierta y excelente legibilidad a pequeña escala.
- **Cifras y Celdas Tabulares (`--font-mono`):** `'Martian Mono', monospace` con `font-variant-numeric: tabular-nums` obligatorio en montos, cotizaciones ARS/USD, porcentajes y fechas.
- **Escala Tipográfica:**
  - Balance Principal: `2.25rem` (36px), peso `800`, tracking `-0.03em`
  - Encabezado de Módulo: `1.125rem` (18px), peso `700`, tracking `-0.02em`
  - Celda de Categoría / Movimiento: `0.875rem` (14px), peso `600`
  - Metadato Técnico / Cotización: `0.75rem` (12px), peso `500`

## Arquitectura de Componentes
1. **Navegación de Índice Superior + Barra de Acción Inferior:** Índice numerado (`01 REGISTRO`, `02 TECLADO`, `03 RADAR`, `04 DEUDAS`, `05 IA/SYNC`) con conmutador inmediato Claro/Oscuro y ARS/USD.
2. **Matriz de Categorías 2×4 sin espacios muertos:** Celdas contiguas con borde compartido (`gap: 1px; background: var(--border-grid)`), barra de proporción inferior e indicador numérico en `Martian Mono`.
3. **Bandeja "Después veo" Integrada:** Fila destacada de rescate rápido en 1 toque sin modales bloqueantes.
