# Design System 05 · Nordic Bento Studio
## Filosofía y Referencias
Inspirado en **Copilot Money**, **Apple Journal** y la arquitectura modular nórdica. Rompe la columna vertical monótona mediante un **mosaico Bento asimétrico de densidad inteligente**, donde los módulos más importantes para el usuario (el Balance con Anillos Concéntricos, el Widget exclusivo de **Hija**, el Ticker Dólar MEP/Oficial y la Bandeja "Después veo") conviven en la primera pantalla con jerarquía espacial clara.

## Estrategia Anti-Slop
- **Mosaico Asimétrico con Propósito (No "3 tarjetas iguales"):** Combina módulos de ancho completo (2 columnas), módulos cuadrados (1×1) y tiras interactivas, eliminando la repetición mecánica.
- **Anillos Concéntricos de Triple Métrica:** En lugar de una dona simple, el módulo central muestra 3 anillos concéntricos simultáneos: **Anillo Exterior** (Presupuesto disponible vs. Gasto), **Anillo Medio** (Tiempo del mes transcurrido) y **Anillo Interior** (Libertad de Deudas %).
- **Paleta Nórdica Mineral:** Abedul y Alabastro (`#F6F7F9`) en modo claro; Medianoche de Fiordo (`#090D14`) en modo oscuro, con **Verde Azulado Báltico (`#0D9488` / `#2DD4BF`)** y **Arándano Nórdico (`#E11D48` / `#FB7185`)**.

## Tokens de Color (Modo Claro y Modo Oscuro Switcheable)

| Token CSS | Modo Claro (Nordic Birch) | Modo Oscuro (Fjord Midnight) | Uso Semántico |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F2F4F7` | `#080C12` | Fondo general del mosaico |
| `--bg-surface` | `#FFFFFF` | `#101722` | Módulos Bento principales |
| `--bg-elevated` | `#E8ECF2` | `#182232` | Pastillas interactivas y sub-módulos |
| `--text-primary` | `#0F172A` | `#F1F5F9` | Titulares y montos clave |
| `--text-secondary` | `#475569` | `#94A3B8` | Subtítulos y referencias |
| `--accent-primary` | `#0D9488` | `#2DD4BF` | Acento Báltico para acciones e indicadores |
| `--accent-hija` | `#BE185D` | `#F472B6` | Acento exclusivo para el módulo dedicado "Hija" |

## Sistema Tipográfico
- **Titulares y Módulos (`--font-sans`):** `'Sora', sans-serif` — Geométrica contemporánea con terminaciones nítidas que estructuran cada bloque Bento.
- **Datos y Conversión Bimonetaria (`--font-mono`):** `'Fira Code', monospace` — Precisión tabular para importes y porcentajes.

## Arquitectura de Componentes
1. **Bento Hero (Triple Anillo + Resumen):** Une Balance Neto, Ritmo Mensual y % de Libertad Financiera en una sola pieza visual.
2. **Widget Dedicado "Hija" en Home:** Permite tocar directamente `Cuota`, `Niñera`, `Pañales`, `Colegio` o `Ropa` desde el mosaico principal para abrir el teclado ya pre-filtrado en esa sub-etiqueta.
3. **Dock Flotante Inferior con Acceso Directo al Teclado (`+`):** Permite cambiar de vista o lanzar una carga rápida con el pulgar desde cualquier lugar.
