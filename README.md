# thalos-web

Thalos muestra las coordenadas de los dos radares HLK-LD2450 y la telemetría de motores que la PCB envía por UART a la ESP32-C6. La web recibe el flujo desde Firebase.

```mermaid
flowchart LR
  Sensor["LD1 + LD2 · motores"] --> PCB["STM32 · fusión y telemetría"]
  PCB -->|"USART1 · 115200"| ESP["ESP32-C6"]
  ESP -->|"WiFi · HTTPS"| Firebase["Firebase Realtime Database"]
  Firebase -->|"Actualizaciones en tiempo real"| Web["Centro de control · React"]
```

## Dónde está cada cosa

| Carpeta | Contenido |
| --- | --- |
| `src/` | La página: pantallas, dibujo del radar y conexión a Firebase. |
| `firmware/` | El programa de la ESP32, sus conexiones y pruebas del sensor. |
| `firebase/` | Reglas de acceso, pruebas de permisos y ejemplos separados en `examples/`. |
| `tests/` | Pruebas de cómo la web interpreta las lecturas. |
| `public/`, `src/assets/` | Logo, favicon e imágenes de la página. |

## Abrir la página

Desde la raíz del repositorio, con Node.js 22.18 o posterior:

```sh
npm install
npm run dev
```

Abre la dirección que muestre Vite y entra en `/dashboard`. Detén el servidor con Ctrl+C cuando termines.

La configuración web está en `.env.local`. Para una instalación nueva, copia `.env.example` a `.env.local` y completa la configuración pública de Firebase.

Las credenciales de la ESP32 están separadas en `firmware/.env.local`: WiFi y cuenta del dispositivo en Firebase. Ambos archivos locales están excluidos de Git. La plantilla del dispositivo es `firmware/.env.example`.

**Cambiar el WiFi requiere volver a compilar y cargar la ESP32.** Cambiar la configuración web requiere reiniciar Vite. Para las conexiones y la carga del programa consulta [la guía de la ESP32](firmware/README.md).

## Centro de control desde UART

`/dashboard` interpreta el mismo `telemetry/devices/robot-01/uart` que Testing.
El formato de la PCB es `T1 x=101 y=233 v=-4 src=3 | T2 x=-1022 y=1481 v=-8 src=2`.
X/Y están en milímetros, v en cm/s y src indica LD1 (1), LD2 (2) o ambos (3).
Se respetan las coordenadas ya fusionadas por el STM32. Se muestran hasta seis
objetivos, origen, distancia y ángulo calculados y velocidad con signo.
El bloque UART identifica la recepción; T1–T6 no son identidades persistentes.

`sin blancos` representa una lectura válida con cero objetivos; `radar sin datos`
invalida la lectura. Se reconstruyen líneas partidas, se descartan fragmentos
incompletos y se separan las sesiones de arranque. Después de cinco segundos sin
una lectura vigente, los puntos desaparecen y la tabla identifica el último
reporte como caducado. Los latidos no actualizan la hora del radar.
La última detección se conserva en estado React durante 1,5 segundos ante
reportes vacíos o un fallo breve de lectura. Una detección nueva actualiza las
coordenadas inmediatamente. Los latidos y los reportes vacíos no prolongan
esa ventana; al desconectarse Firebase o cambiar la sesión se deja de retener.


Las líneas `A: rpm=... u=... I=... | B: rpm=... u=... I=...` alimentan las tarjetas
de motores. La salida u conserva el valor de PWM reportado y la integral I es
el estado del controlador PI. La resolución del radar, VL6180X, batería y matriz
térmica no se deducen de las coordenadas: necesitan sus propios datos UART.
La matriz térmica de Testing conserva su entrada existente y la carga manual.

Esta integración usa los permisos UART ya publicados; no requiere cambiar reglas
ni cargar firmware en la ESP o el STM32. El nodo anterior `sensors/ld2450` queda
fuera de la fuente del Centro de control. Sus reglas se conservan para las
pruebas y firmwares anteriores; los permisos de sensores siguen limitados a la
cuenta del dispositivo.

### Distancias VL y motivo de parada

La vista Radar muestra tres tarjetas (izquierdo, centro y derecho) a partir de las líneas `VL Centro: 100 mm | edad=12 ms` y sus equivalentes laterales. Convierte milímetros a **centímetros**, con un decimal. Si falta una muestra, llega un diagnóstico de error, la captura tiene más de cinco segundos o se pierde la conexión, esa tarjeta muestra `sin deteccion`. Cada VL conserva su propia hora de captura; los latidos y los otros sensores no la renuevan.

La tarjeta **Motivo de parada** usa los umbrales de detección pedidos para la web, en este orden:

- **VL centro:** distancia menor o igual a **10 cm**.
- **VL izquierdo o derecho:** distancia menor o igual a **5 cm** (izquierdo primero si coinciden).
- **LD:** un objetivo a **2 m o menos**, siempre que ningún VL cumpla su umbral.

El motivo se calcula con lecturas recientes, sin usar las detecciones retenidas visualmente durante 1,5 s. No confirma por sí solo que las ruedas ya se hayan detenido ni modifica el control físico de la PCB. Las distancias se reciben por los mismos bloques UART de Firebase, sin cambiar firmware ni reglas.

## Testing de la matriz térmica

En `/testing` está el laboratorio para la AMG8831, con 64 píxeles, escala fija o automática, selección de píxeles y ajustes de orientación. Empieza sin mediciones ni datos simulados.

Para una prueba local, pega un bloque de ocho filas de la consola (se acepta el encabezado `AMG8831 - grados C:`), un arreglo JSON de 64 números o una matriz JSON de 8 × 8. También puedes abrir un archivo `.txt`, `.csv` o `.json` y pulsar **Visualizar lectura**. Usa punto decimal y carga solo un cuadro por vez. La unidad se selecciona explícitamente: grados Celsius para la salida de consola propuesta, o centésimas para los enteros del driver.

Los archivos se procesan en el navegador y no se envían a Firebase. Girar o reflejar cambia la vista y conserva los índices de los píxeles. Las temperaturas se colorean según la escala indicada; los colores no clasifican humanos ni animales. En modo manual, la hora mostrada es la de carga local.

El modo **En vivo** recibe las 64 temperaturas desde Firebase y conserva su hora de recepción en la ESP32. Si dejan de llegar durante cinco segundos, la última matriz se muestra como caducada; un heartbeat de la placa no la vuelve a hacer vigente. El modo **Carga manual** conserva las pruebas locales y no escribe en Firebase. La interpretación de lecturas está en `src/lib/thermal.ts` y la vista en `src/pages/testing-page.tsx`.

La PCB STM32WBA55 envía las distancias con `VL Centro: 42 mm | edad=10 ms` (también `Izquierdo` y `Derecho`), o un diagnóstico de muestra ausente. Estas líneas aparecen directamente en **Mensajes UART**. Para la matriz, envía una línea por cuadro:

```text
AMG8831 seq=1 age=12 ms pixels_cc=[2200,2225,...]
```

El arreglo debe contener **exactamente 64 enteros**, en el orden del driver y en centésimas de °C (`2200` = `22 °C`); los puntos suspensivos del ejemplo solo abrevian la explicación. `age` es el tiempo transcurrido desde la captura del AMG y se resta de la recepción UART. La web espera la línea completa, reconstruye los cortes entre bloques y descarta tramas incompletas o con bloques perdidos. Conserva la última matriz como referencia si falta una muestra, sin renovar su hora. Al reiniciar la ESP descarta la matriz UART de la sesión anterior.

La ESP32-C6 sigue enviando los mismos bloques de hasta 192 bytes a `telemetry/devices/robot-01/uart/chunks`; no necesita interpretar el AMG ni recibir otro firmware. **No hacen falta reglas nuevas**: el usuario de la ESP ya puede escribir esos bloques y la web autenticada puede leerlos. Se mantiene compatible la ruta anterior `sensors/amg8831`; si existen ambas, se usa la matriz con captura más reciente.

## Consola UART de la PCB con ESP32-C6

`/testing` incluye **Mensajes UART**, independiente de la matriz térmica. Muestra
texto recibido por la ESP, hora de recepción, estado de conexión, bytes recibidos
y enviados, cola pendiente, descartes y errores UART. **Pausar vista** y
**Limpiar vista** actúan solo en el navegador. No envían órdenes al robot ni
borran Firebase. Se conservan hasta 200 líneas del historial disponible.

El firmware está en el repositorio hermano
`ThalosRobot/firmware/esp32_uart_bridge`, rama `main`, con entrada GPIO17 a
115200 8N1 y consola USB nativa ESP32C6. Reutiliza la configuración privada de
WiFi/Firebase. No necesita cambiar el mensaje que ya transmite el STM32.

Publica primero las reglas completas de `firebase/database.rules.json` en
Realtime Database. Los nuevos permisos solo permiten que la cuenta del
dispositivo escriba `telemetry/devices/robot-01/uart`; la web sigue siendo lectora.
Con Firebase CLI autenticado, desde esta carpeta:

```sh
firebase deploy --only database --config firebase/firebase.json --project TU_PROJECT_ID
```

La ESP publica además `uart/heartbeat` al conectar y aproximadamente cada
10 segundos mientras tenga acceso a Firebase, aunque no reciba bytes UART.
En Testing aparece **Conexión ESP → Firebase**, con el mensaje
**ESP32-C6 comunicada con Firebase**, contador y hora del servidor. Después de
25 segundos sin un latido reciente, la confirmación se marca caducada.
Este mensaje conserva intactos los contadores y la fecha de recepción del STM32.
Hay que publicar también las reglas actualizadas que habilitan `uart/heartbeat`.

El LED RGB parpadea amarillo buscando WiFi, azul conectado al WiFi y destella
verde al confirmar Firebase datos UART o un latido. Para el diagnóstico por USB,
el firmware distingue un rechazo de permisos de un fallo de transporte HTTPS.

Los datos están en `uart/status` y `uart/chunks/0..127`, un historial circular
acotado. Los bloques son base64 para conservar cualquier byte, incluso NUL,
binarios y UTF-8 partido. La vista reconstruye las líneas, muestra controles
como escapes y avisa de saltos de secuencia. Las secuencias pertenecen a una
sesión de arranque; no se mezclan con lecturas anteriores a un reinicio.

No es un archivo permanente: la ESP tiene una cola RAM de 64 bloques y hasta
16 pendientes en HTTPS. Si se llena, reporta los bytes descartados. El estado
de la ESP y la hora de su último byte permiten distinguir una conexión activa
de una UART que dejó de entregar mensajes. El heartbeat no renueva esa hora.

## Comprobar cambios

```sh
npm test
npm run lint
npm run build
```

Las pruebas de permisos de Firebase necesitan su emulador y se ejecutan por separado. Las instrucciones están en [la guía de la ESP32](firmware/README.md).

## Guías

- [Cableado, carga y solución de problemas de la ESP32](firmware/README.md).

`node_modules/`, `dist/`, `.pio/` y `firmware/.build/` contienen dependencias o archivos locales de desarrollo; no son código que debas editar ni se suben a Git. `firmware/.build/` también conserva las capturas de las pruebas físicas.
