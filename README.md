

Una herramienta sencilla y funcional para la gestión de finanzas personales. Diseñada para operar de manera **totalmente independiente**, esta aplicación funciona como una libreta digital inteligente donde tú tienes el control absoluto de los datos que ingresas.

> **Nota:** Esta aplicación **NO** se conecta a cuentas bancarias ni servicios externos. Es un entorno seguro y privado para llevar tus registros manualmente.

## 💡 ¿Por qué usar esta app?

* **100% Privada:** Al no requerir conexión con bancos, tus credenciales financieras nunca están en riesgo.
* **Simplicidad:** Sin gráficos complejos ni funciones innecesarias. Solo lo que necesitas saber: cuánto entra y cuánto sale.
* **Control Manual:** Ideal para quienes prefieren registrar cada movimiento por sí mismos para ser más conscientes de sus gastos.

## 🚀 Funcionalidades

* ✅ **Registro Rápido:** Agrega ingresos o egresos en segundos.
* ✅ **Balance al Instante:** Visualiza la diferencia entre lo que ganas y lo que gastas automáticamente.
* ✅ **Historial Limpio:** Revisa tus movimientos pasados en una lista clara y ordenada.
* ✅ **Categorización Básica:** Etiqueta tus gastos (Comida, Casa, Ocio) para saber a dónde va tu dinero.

## 🛠️ Tecnologías

Este repo tiene dos versiones de la misma app:

* **`GestorIngresosEgresos/`** — la app de escritorio original (C# / WinForms).
* **`GestorIngresosEgresos.Api/`** — la migración a web (ASP.NET Core 9 minimal API + frontend vanilla JS/Bootstrap 5/Chart.js), pensada para correr en un homelab vía Docker. Ver `GestorIngresosEgresos.Api/README.md` para arquitectura y endpoints.

Ambas comparten la misma base de datos MySQL.

    <img width="1920" height="1040" alt="image" src="https://github.com/user-attachments/assets/ff88b00c-64dd-4ddc-b365-5cadb530304a" />

## 🐳 Correr la versión web (Docker)

Crea un `.env` junto al `docker-compose.yml`:

```env
MYSQL_ROOT_PASSWORD=cambia-esto
```

```bash
docker compose up -d --build
```

Queda en `http://<ip-del-server>:8081`. Usuario inicial: `admin` / `admin123` (creado por `migration_v2.sql`), o crea el tuyo desde la pantalla de acceso.

### HTTPS con Tailscale

Usando el Tailscale que ya corre en el host (no hace falta ningún contenedor extra):

```bash
sudo tailscale serve --bg --https=8443 http://127.0.0.1:8081
tailscale serve status
```

Queda en `https://<hostname>.<tu-tailnet>.ts.net:8443`, con certificado automático.

Se usa un puerto distinto de 443 porque un nodo de Tailscale tiene un solo hostname
MagicDNS, y el 443 de este server puede estar ya ocupado por otra app. Si prefieres una
URL sin puerto, `--https=443` sirve siempre que nada más lo esté usando.

> Requiere MagicDNS y certificados HTTPS habilitados en la consola de Tailscale.

### Aplicar una migración sobre una base que ya existe

`docker-compose.yml` solo corre las migraciones cuando crea la base por primera vez.
Si ya tenías datos, aplícala a mano:

```bash
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" GestorIngresosDB' < docs/sql/migration_v5.sql
```

La contraseña se toma de la variable que ya vive dentro del contenedor. No uses
`-p` a secas con un archivo redirigido: sin TTY, `mysql` lee la contraseña de stdin
y se come la primera línea del script, con lo que falla con *access denied*.

### Si pierdes el segundo factor

El 2FA no tiene códigos de respaldo. Si pierdes el teléfono, desactívalo desde la base:

```bash
docker compose exec mysql mysql -uroot -p GestorIngresosDB \
  -e "UPDATE usuarios SET totp_activo = 0, totp_secret = NULL WHERE username = 'TU_USUARIO';"
```

## 🗃️ Migraciones

Los scripts de esquema viven en `docs/sql/` y deben aplicarse en orden sobre `GestorIngresosDB` (para la versión web, `docker-compose.yml` ya las aplica automáticamente al crear el contenedor de MySQL):

1. `migration.sql`
2. `migration_v2.sql`
3. `migration_v3.sql` — agrega la tabla `presupuestos`; requerida para la funcion de presupuestos y tambien para registrar gastos, ya que el guardado de gastos consulta esa tabla.
4. `migration_v4.sql` — agrega `usuario_id` a `periodos` y `deudas` para aislar los datos entre usuarios (necesario solo para la versión web multiusuario).
5. `migration_v5.sql` — agrega correo, avatar y segundo factor TOTP a `usuarios`.
6. `migration_v6.sql` — deudas en dos direcciones (`tipo` en `deudas`, `deuda_id` en `ingresos`).
7. `migration_v7.sql` — convierte `periodos.sueldo_base` en un ingreso de tipo `SUELDO` y elimina la columna.
8. `migration_v8.sql` — ciclo de vida del periodo: `dia_corte` y `dias_gracia` en `usuarios`, `reabierto` en `periodos`. Un periodo cerrado pasa a ser solo lectura.
9. `migration_v9.sql` — agrega `deuda_ampliaciones`: prestar mas sobre una deuda existente sube `monto_original` y queda en el historial.

---
*Hecho para mantener las finanzas claras, sin complicaciones.*


## 📲 Avisos y registro por WhatsApp (n8n + Evolution)

El `docker-compose.yml` trae un Evolution propio (`evolution`, con su Postgres y Redis) y cuelga
la API y Evolution de la red de n8n (`automation_default` por defecto, cámbiala con `N8N_NETWORK`).

1. Agrega al `.env` (las llaves con `openssl rand -hex 24`):

   ```env
   N8N_API_KEY=...          # mínimo 32 caracteres; vacío = acceso de n8n apagado
   N8N_USUARIO_ID=1         # id en la tabla usuarios de la cuenta que maneja el bot
   EVOLUTION_API_KEY=...
   EVOLUTION_DB_PASSWORD=...
   ```

2. `docker compose up -d --build`, entra a `http://127.0.0.1:8093/manager` (túnel SSH si hace
   falta), crea la instancia `gestor` y escanea el QR con el número del bot.
3. En n8n importa `docs/n8n/gestor-whatsapp.json`, llena el bloque de configuración del nodo
   **Gestor** (llaves, `MI_NUMERO`, y opcionalmente `GROQ_API_KEY` para clasificación con IA) y activa el workflow.

Qué hace:

| Disparador | Qué manda |
|---|---|
| Le escribes `+500 sueldo` | Anota el ingreso (`sueldo`/`quincena` → SUELDO, `extra`/`bono` → EXTRA, lo demás OTRO) y te dice cuánto tienes sin repartir. |
| Le escribes `50 tacos #caprichos` | Anota el consumo en el sobre y responde cuánto te queda. Si te pasas, la API lo bloquea y te lo dice. |
| Le escribes `4 taxi`, `53 escritorio`, `infraestructura 10.15$` | Egreso directo (con Groq clasifica lenguaje natural y si hay duda te pregunta con opciones `1`, `2`, `3`; sin Groq usa reglas + historial). Si no alcanza el saldo te avisa sin anotarlo. |
| Le escribes `sí` / `2` / `no` | Confirma o descarta un gasto pendiente que preguntó dónde iba. |
| Le escribes `borrar` o `cambiar a Hogar` | Elimina o mueve a otra categoría/sobre el último movimiento anotado. |
| Le escribes `saldo` | Cuánto entró, cuánto gastaste de verdad, cuánto queda en sobres y sin repartir, y en qué categorías se fue. |
| Le escribes `sobres` | Cómo vas en cada sobre. |
| `saldo noviembre`, `sobres octubre` | Lo mismo para un periodo anterior. |
| Cada 5 min | Avisa los consumos que registraste desde la web. |
| Diario 9am | Sobres que van más rápido que el mes y servicios (`Servicios basicos`) aún en 0. |

Para que te recuerde el agua, la luz, etc., créalos como sobres con la categoría *Servicios
basicos*; pagarlos es registrar un consumo (`45 agua`).

El código del nodo vive en `docs/n8n/gestor.js`. Para probarlo y regenerar el JSON:

```bash
cd docs/n8n && npm i --no-save luxon && node gestor.test.mjs gestor.js
node generar.mjs
```

`generar.mjs` escribe el JSON en ASCII puro (tildes y emojis como `\uXXXX`) para que importarlo
no lo rompa aunque alguna herramienta lo lea como Windows-1252 en vez de UTF-8.
