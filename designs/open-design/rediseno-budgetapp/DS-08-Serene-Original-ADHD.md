# Design System 08 — Serene Original ADHD (Elementos Originales + Calma Cero Ruido)

## 1. Filosofía Estética y Foco TDAH
- **Objetivo Principal:** Combinar la estética sutil, relajante, translúcida y de iconos finos (`1.25px`) de las propuestas **06** y **07** con los **componentes de UI exactos del producto original** (*Focus Budget*), reduciendo al mínimo absoluto los elementos distractores para personas con TDAH.
- **Principio de Revelación Progresiva (Zero-Noise):** En la pantalla principal solo conviven **2 focos visuales**:
  1. El **Pulso Central Original** (conmutable en 1 toque entre *Anillo de Dona*, *Ritmo Plata vs. Calendario* y *Top 5 Smart Chips*).
  2. La **Grilla Fija 2×4 de 8 Categorías** para conservar la memoria muscular y cargar cualquier gasto en `1.5 segundos`.
- Todo el historial y desglose secundario permanece **plegado en un cajón suave** hasta que el usuario decide abrirlo, eliminando la fatiga visual.

## 2. Sistema Tipográfico y Jerarquía
- **Display Editorial Serif:** `Cormorant Garamond` (pesos `500`–`600`) para el monto disponible central y el mes activo.
- **UI Sans Humanista:** `Figtree` (pesos `400`–`700`) para etiquetas limpias de alta legibilidad.
- **Cifras Tabulares:** `Fira Code` (`tabular-nums`).

## 3. Paleta Dual (Modo Oscuro Cielo Sereno / Modo Claro Bruma de Alba)
| Token Semántico | Modo Oscuro (Twilight Calm) | Modo Claro (Morning Mist) | Uso Arquitectónico |
| :--- | :--- | :--- | :--- |
| `--bg-gradient` | `#0A1B32 → #14365D → #2B5E86 → #749FB9` | `#C4DDF4 → #E2EFFB → #F5F9FD → #FFFFFF` | Gradiente atmosférico continuo |
| `--bg-pearl-card` | `rgba(246, 250, 255, 0.90)` | `rgba(255, 255, 255, 0.92)` | Botones perlados de la grilla 2×4 |
| `--bg-surface` | `rgba(16, 40, 72, 0.64)` | `rgba(255, 255, 255, 0.80)` | Tarjeta translúcida del Anillo Central |
| `--accent` | `#7DD3FC` (Sky Glow) | `#1D5FA8` (Horizon Cerulean) | Segmentos activos y foco |
| `--income` | `#6EE7B7` (Seafoam Calm) | `#13755B` (Eucalyptus Mint) | Margen libre e ingresos |

## 4. Reglas de Ergonomía TDAH Aplicadas
1. **Máximo 3 datos por botón de categoría:** Icono vectorial fino (`1.25px`) + Nombre corto + Monto compacto (o `+ Anotar`).
2. **Posición espacial inmutable (Grilla 4×2):** Las 8 categorías nunca cambian de lugar para que el pulgar opere de memoria.
3. **Cero signos negativos ni rojo de castigo:** Los gastos se muestran como recursos asignados en tonos cerúleos, salvia y perla.
