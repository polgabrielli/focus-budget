# Design System 02 · Braun ET-66 Tactile Instrument
## Filosofía y Referencias
Homenaje directo a la calculadora **Braun ET 66 (Dieter Rams & Dietrich Lubs, 1987)** y a los instrumentos de campo de **Teenage Engineering**. Trata a Focus Budget no como una página web, sino como un **instrumento físico de bolsillo para el pulgar**: pantalla LCD/OLED empotrada en la mitad superior y botonera mecánica convexa de respuesta inmediata en la mitad inferior.

## Estrategia Anti-Slop
- **Fricción Cero para TDAH:** El teclado numérico no está oculto detrás de un modal; vive integrado en el chasis principal junto a las 8 teclas de categoría para permitir el flujo **Monto → Categoría en 1.5 segundos**.
- **Color Funcional (Regla de Dieter Rams):** El chasis es monocromático cálido (aluminio anodizado en modo claro, policarbonato grafito mate en modo oscuro). El color solo aparece donde hay una decisión clave: la tecla de confirmación lleva el mítico **Naranja Señal (`#EA580C`)** y la tecla de ingreso/salvavidas lleva **Oliva Técnico (`#4D7C0F`)**.

## Tokens de Color (Modo Claro y Modo Oscuro Switcheable)

| Token CSS | Modo Claro (Anodized Aluminum) | Modo Oscuro (Bakelite Chassis) | Uso Semántico |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#E5E2DA` | `#141513` | Chasis físico del instrumento |
| `--bg-lcd` | `#CFD4C8` | `#0A0D0A` | Visor empotrado de lectura de datos |
| `--bg-keycap` | `#F4F2ED` | `#222421` | Superficie táctil de teclas y módulos |
| `--text-primary` | `#181917` | `#F0F2EB` | Leyendas de teclas y lectura principal |
| `--text-lcd` | `#111712` | `#A3E635` | Lectura digital de alto contraste en el visor |
| `--accent-primary` | `#EA580C` | `#FF5500` | Botón maestro de ejecución / acción primaria |
| `--semantic-income` | `#3F6212` | `#84CC16` | Indicador de ingreso y libertad financiera |
| `--semantic-expense` | `#BE123C` | `#FB7185` | Salida de dinero y alerta de vencimiento |

## Sistema Tipográfico
- **Chasis y Controles (`--font-sans`):** `'Familjen Grotesk', sans-serif` — Grotesca técnica con curvas precisas ideal para leyendas grabadas sobre teclas.
- **Visor Digital y Teclado (`--font-mono`):** `'Azeret Mono', monospace` — Monoespaciada geométrica de carácter instrumental para montos, cotizaciones MEP/Oficial y contadores de cuotas.

## Arquitectura de Componentes
1. **Visor Empotrado Multi-Modo (LCD Well):** Muestra el Balance Neto, un medidor de arco tipo velocímetro analógico-digital, la cotización MEP/Oficial en vivo y el próximo vencimiento urgente.
2. **Banco de 8 Interruptores Táctiles (Category Rockers):** Botones físicos con punto LED de estado y acumulado mensual.
3. **Teclado Mecánico Integrado en Pantalla Principal:** Teclas con bisel sutil (`box-shadow: 0 2px 0 var(--border-strong)`) y estado activo de compresión física (`transform: translateY(1.5px)`).
