# Design System 04 · Schiphol Wayfinding & Split-Flap
## Filosofía y Referencias
Inspirado en el legendario sistema de señalética del **Aeropuerto de Ámsterdam-Schiphol (Paul Mijksenaar / Benno Wissing)** y los boletos aéreos de la era del jet (**Coupon Wallet**). Para una mente con TDAH, el mayor peligro financiero es olvidar un vencimiento o perder la noción de cuánto "combustible" (plata) queda para aterrizar a fin de mes. Esta propuesta convierte la app en un **sistema de navegación aérea de alta visibilidad**.

## Estrategia Anti-Slop
- **Señalética de Decisión Inmediata:** Una banda superior en **Amarillo Señal Schiphol (`#FACC15`)** con tipografía negra y pictogramas en recuadro negro indica siempre la acción prioritaria del día (ej. pagar un vencimiento hoy o clasificar un gasto pendiente).
- **Tablero Split-Flap y Pista de Aterrizaje:** El ritmo mensual ("Plata vs. Calendario") se visualiza como una **Pista de Aterrizaje (Runway 01-31)** donde ves exactamente tu posición del día vs. tu reserva de dinero.
- **Vencimientos y Cuotas como Cupones Troquelados:** Los servicios del Radar y las cuotas de Compromisos tienen bordes troquelados (`border-dashed`), códigos de ruta (`EXP-10`, `HIJ-03`) y sellos de estado (`PAGADO`, `EN FECHA`).

## Tokens de Color (Modo Claro y Modo Oscuro Switcheable)

| Token CSS | Modo Claro (Daylight Terminal) | Modo Oscuro (Night Tarmac) | Uso Semántico |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#EEF1F5` | `#0B0D11` | Estructura general de la terminal |
| `--bg-surface` | `#FFFFFF` | `#141820` | Paneles de información y cupones |
| `--bg-signage` | `#FACC15` | `#F5C400` | Banda de señalética crítica (Texto siempre `#0B0D11`) |
| `--text-primary` | `#0F1319` | `#F8FAFC` | Texto de alta visibilidad |
| `--accent-primary` | `#0052CC` | `#38BDF8` | Azul Tránsito para rutas e interacciones |
| `--semantic-income` | `#047857` | `#34D399` | Pista libre / Ingresos acreditados |
| `--semantic-expense` | `#DC2626` | `#F87171` | Salida / Vencimiento inmediato |

## Sistema Tipográfico
- **Señalética y UI (`--font-sans`):** `'Hanken Grotesk', sans-serif` — Claridad geométrica heredera de la tradición de señalética europea.
- **Tablero Split-Flap y Códigos (`--font-mono`):** `'Chivo Mono', monospace` — Caracteres sólidos para tableros de dígitos, importes y códigos de cupón.

## Arquitectura de Componentes
1. **Banda Superior Wayfinding:** Fija el rumbo con ícono direccional `↗`, puerta de embarque financiera y botón de resolución en 1 toque.
2. **Tablero Split-Flap de Balance y Cotización:** Cifras en casilleros individuales de alto contraste con conmutador instantáneo ARS / USD (MEP y Oficial).
3. **Tarjetas Cupón con Troquelado Lateral:** Tanto en Radar como en Compromisos, pagar una factura o cuota estampa visualmente el comprobante.
