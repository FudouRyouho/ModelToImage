# ModelToImage

> **Un ZIP con un OBJ. Dos resultados listos para descargar.**
>
> Convertí una escena Wavefront OBJ local en una imagen PNG y un GIF animado de rotación, directamente en tu navegador.

`ZIP OBJ` → `Importación en el navegador` → `Render WebGL` → **PNG + GIF**

Sin cuentas, subidas, almacenamiento de modelos en un servidor ni procesamiento por lotes. Cada ejecución genera ambos resultados.

## Créditos y atribuciones

ModelToImage es un prototipo de código abierto y se apoya en estas referencias:

- **Estilos y tokens de diseño:** adaptados de la hoja de tema de [React Spectrum](https://github.com/adobe/react-spectrum) (Adobe), commit [`6be3466`](https://github.com/adobe/react-spectrum/tree/6be3466d87cc628ee69461230c1b5f4e3b64c6e3), bajo licencia Apache-2.0 ([LICENSE](https://github.com/adobe/react-spectrum/blob/6be3466d87cc628ee69461230c1b5f4e3b64c6e3/LICENSE) y [NOTICE](https://github.com/adobe/react-spectrum/blob/6be3466d87cc628ee69461230c1b5f4e3b64c6e3/NOTICE.txt)). La adaptación está en `app/styles/theme.css`; no se instala React Spectrum ni React Aria.
- **Organización del espacio de trabajo:** inspirada en [Online 3D Viewer](https://pradhe.github.io/Online-3D-Viewer/), con paneles laterales y un visor central. Su [repositorio](https://github.com/pradhe/Online-3D-Viewer) (commit [`30863be`](https://github.com/pradhe/Online-3D-Viewer/tree/30863be2238b14981f43423ab9f8b9e3eedf9963)) no declara una licencia, por lo que solo se toma la idea general del diseño: no se copian su código ni sus estilos.

## Inicio rápido

### Con Docker

```sh
docker compose up --build -d
```

Abrí [http://localhost:8080](http://localhost:8080). Para usar otro puerto, definí `MODELTOIMAGE_PORT`. Para detener la aplicación:

```sh
docker compose down
```

El ancho y el alto de salida (PNG y GIF) llegan hasta 1024 px, y la animación hasta 360 fotogramas y 50 FPS. Para permitir salidas más grandes, definí `MTI_MAX_OUTPUT_SIZE` (entre 512 y 2048) en el entorno o en un archivo `.env` y reconstruí la imagen con `docker compose up --build -d`. El valor queda fijado al compilar. Por encima de 1024 px el consumo de memoria del navegador crece mucho y no está medido.

La imagen compila la aplicación de una sola página (SPA) con Node y sirve los archivos estáticos con Nginx. `/healthz` es el endpoint de salud del contenedor; los modelos no se envían al contenedor para procesarlos.

### Desarrollo local

Requiere Node.js 20.19+ o 22.12+.

```sh
npm ci
npm run dev
```

Abrí la URL que muestra Vite y seguí el flujo descrito a continuación.

## Uso

1. Elegí **Choose ZIP** o el selector de **Model ZIP** en la pestaña **Input**. El modelo se carga para una vista previa local, sin generar todavía el GIF.
2. En el visor **Model**, arrastrá para orbitar; con el botón derecho o con `Shift` + arrastrar desplazás la vista (pan); la rueda acerca o aleja hacia el cursor (el arrastre con el botón central y el pellizco táctil hacen zoom centrado). Con el visor enfocado: flechas para orbitar, `Shift` + flechas para desplazar, `+`, `=` o `-` para el zoom (centrado), y `F` o `0` para restablecer la vista. También podés usar el botón **Reset view** o hacer doble clic en el visor: vuelve a la vista inicial del modelo actual sin recargarlo ni cambiar el giro en vivo. Los botones `+` y `−` hacen zoom centrado. La vista tiene amortiguación (inercia), que se desactiva si el sistema pide reducir el movimiento. El desplazamiento está limitado para facilitar la recuperación del modelo; **Reset view** vuelve al encuadre inicial. La vista que dejes en el visor es la que se usa para el PNG y el GIF.
3. Si hace falta, ajustá **Render settings** y elegí **Generate PNG + GIF**. Mantené la pestaña abierta hasta que termine el procesamiento. Durante el trabajo una barra muestra la fase y el avance (cuadros capturados o porcentaje de codificación) y no se puede seleccionar otro ZIP ni cambiar los ajustes; **Cancel** detiene la generación, descarta los resultados parciales y deja el preview listo para volver a generar.
4. Al terminar, usá **GIF preview** para ver el GIF generado en el mismo visor o **Model** para volver al modelo. La vista del GIF no está disponible durante la generación ni antes de que existan resultados. Abrí **Output** y descargá ambos archivos con **Download PNG** y **Download GIF**.

El panel **Scene** reserva el espacio para la jerarquía del modelo; esa función todavía no está disponible.

Si ocurre un error, la interfaz muestra el mensaje correspondiente. Una vez terminado el trabajo, podés seleccionar otro ZIP: el visor vuelve a **Model** y se borran los resultados anteriores. Iniciar otra generación también descarta los resultados anteriores; descargalos antes.

## Qué podés convertir

Seleccioná un ZIP que contenga:

- Exactamente un archivo `.obj`.
- Opcionalmente, un archivo `.mtl` y sus texturas PNG, JPEG o TGA.

Las rutas de los recursos deben resolverse dentro del ZIP. Se rechazan los archivos y las URL externas. Límites del archivo: **64 MiB comprimidos**, **128 entradas**, **64 MiB por entrada expandida** y **128 MiB expandidos en total**.

## Resultados y ajustes

Cada ejecución genera una imagen PNG y un GIF animado de rotación. Descargalos antes de iniciar otra generación, elegir otro ZIP o salir de la página: los enlaces son URL temporales del navegador, no archivos guardados. Los ajustes se conservan en el almacenamiento local del navegador; los modelos importados y los resultados no.

- **Background** define el color del fondo del preview y de los archivos. **Transparent PNG background** hace transparente solo el PNG; el GIF conserva el color de fondo.
- **Auto rotate preview** muestra el giro en vivo antes de generar, sin codificar un GIF. El giro se pausa durante la interacción y respeta la preferencia del sistema de reducir movimiento. El GIF generado gira aunque la opción esté desactivada.
- El marco sobre el visor indica el área de salida sin cambiar la cámara. Si aparece punteado y etiquetado como aproximado, la proporción de salida supera el encuadre exacto disponible en el preview.

Usá al menos dos fotogramas enteros, una velocidad de fotogramas positiva y dimensiones enteras positivas. Se requiere compatibilidad con WebGL y suficiente memoria en el navegador.

## Privacidad

El ZIP se lee y se procesa localmente en el navegador. La geometría, las texturas y las imágenes generadas no se suben ni se guardan en un servidor. Al cerrar la pestaña, el trabajo termina y se liberan las URL temporales.

## Verificaciones

```sh
npm test
npm run test:spa
npm run typecheck
npm run lint
npm run format:check
npm run test:ui
npm run test:docker
```

`npm test` corre dos grupos: `test:unit` (`node:test`, archivos `*.test.ts` de `app/utils` y `app/store`) y `test:components` (Vitest con jsdom, archivos `*.test.tsx` en cualquier carpeta de `app`). `test:spa` compila el paquete de producción y comprueba los archivos generados, incluido el archivo de trabajo que utiliza el codificador de GIF. `test:ui` recorre la interfaz en un Chromium o Chrome sin GPU; si no está en una ruta habitual, indicá el ejecutable con la variable `CHROMIUM_PATH`. `test:docker` requiere Docker y curl; verifica la página, el endpoint de salud y los recursos estáticos del contenedor. `format:check` valida el formato; ejecutá `npm run format` para aplicarlo. Estas pruebas automatizadas no reemplazan una ejecución en un navegador con WebGL usando tu propio paquete de modelos.

La integración continua (`.github/workflows/ci.yml`) ejecuta estas verificaciones, salvo `test:docker`, en cada pull request y en cada push a `master`, con Node 22. El lint falla ante cualquier advertencia.

## Benchmark

```sh
npm run bench
npm run bench -- 512x90 1024x360
```

Compila el paquete de producción y genera el PNG y el GIF en un Chromium sin interfaz, un perfil detrás de otro (`TAMAÑOxFOTOGRAMAS`; por defecto `512x90`, `1024x180` y `1024x360`), cada uno en un navegador nuevo. Después repite varios trabajos de `1024x180` en una misma pestaña. Usa un modelo texturizado que genera el propio script; `BENCH_ZIP` mide tu paquete, `BENCH_REPEAT` cambia la cantidad de repeticiones (por defecto 5; `0` las omite) y `CHROMIUM_PATH` elige el navegador. No forma parte de la integración continua.

Los resultados se imprimen y se guardan en `bench-results.json`, que se reemplaza en cada corrida:

| Columna      | Significado                                                                    |
| ------------ | ------------------------------------------------------------------------------ |
| `seconds`    | Desde «Generate» hasta que el GIF está disponible                              |
| `idleMiB`    | Memoria del navegador con el modelo cargado, antes de generar                  |
| `peakMiB`    | Máximo muestreado durante el trabajo                                           |
| `gifMiB`     | Tamaño del GIF                                                                 |
| `settledMiB` | Memoria después de cada trabajo repetido, tras forzar la recolección de basura |

La memoria suma todos los procesos del navegador: privada en Windows y Linux, residente en macOS. El pico se muestrea, así que puede perder máximos muy breves. Para detectar una fuga, mirá `settledMiB`: es normal que suba después del primer trabajo y se estabilice; una subida sostenida en cada repetición indica una fuga. Compará solo corridas de la misma máquina, navegador y modelo: los valores cambian entre equipos, por eso el script no falla por tiempo ni por memoria.

## Recursos de referencia

Los modelos de `public/assets` son muestras de referencia; no se cargan como catálogo. Se incluyen en el contexto de Docker cuando están presentes.
