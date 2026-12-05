import { api } from "./api.js";
import { money, esc, fechaCorta } from "./ui.js";

// Dashboard del periodo: cifras clave + tres graficos de distinto tipo.
//   1. Dona      — en que categorias se va el gasto (parte de un todo).
//   2. Barras    — ingresos vs egresos de los ultimos 6 periodos (comparar magnitudes).
//   3. Linea     — gasto acumulado dia a dia contra lo que entro (evolucion en el mes).
// Todo sale ya agregado del servidor (/resumen y /tendencia): no se baja ningun movimiento.
// Cada grafico trae su tabla: algunos colores no llegan a 3:1 sobre fondo claro, asi que
// el color nunca es el unico canal (leyenda con montos + vista de tabla).

const CHART_JS = "https://cdn.jsdelivr.net/npm/chart.js@4.4.6/dist/chart.umd.min.js";
const MAX_SLICES = 5; // 5 categorias + "Otras": mas porciones que eso ya no se leen en una dona

let cursor = new Date();
let periodo = null;
let resumen = null;
let tendencia = [];
let graficos = [];
let observador = null;

let cargaChartJs = null;
function cargarChartJs() {
  // Solo esta vista usa Chart.js: se descarga la primera vez que se abre, no en cada carga de la app.
  cargaChartJs ??= new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = CHART_JS;
    s.onload = ok;
    s.onerror = () => { cargaChartJs = null; mal(new Error("No se pudo cargar la librería de gráficos.")); };
    document.head.appendChild(s);
  });
  return cargaChartJs;
}

export async function render(container) {
  await cargarChartJs();
  try {
    periodo = await api.get(`/periodos/actual?anio=${cursor.getFullYear()}&mes=${cursor.getMonth() + 1}`);
  } catch {
    periodo = null;
  }

  if (!periodo) {
    destruir();
    container.innerHTML = `${cabecera(nombreMes())}
      <div class="surface empty-state mt-3"><i class="bi bi-calendar-x d-block fs-4 mb-2"></i>Este mes no tiene periodo.</div>`;
    bindNav(container);
    return;
  }

  [resumen, tendencia] = await Promise.all([
    api.get(`/periodos/${periodo.id}/resumen`),
    api.get("/periodos/tendencia?n=6"),
  ]);

  container.innerHTML = vista();
  bindNav(container);
  dibujar(container);

  // Cambiar de tema repinta los graficos con los colores del modo nuevo.
  observador?.disconnect();
  observador = new MutationObserver(() => { if (container.isConnected && !container.classList.contains("d-none")) dibujar(container); });
  observador.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
}

function nombreMes() {
  const s = cursor.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cabecera(titulo) {
  return `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      <button class="btn btn-icon" id="btn-prev-mes" title="Mes anterior" aria-label="Mes anterior"><i class="bi bi-chevron-left"></i></button>
      <h1 class="h5 mb-0 fw-semibold" aria-live="polite">${esc(titulo)}</h1>
      <button class="btn btn-icon" id="btn-next-mes" title="Mes siguiente" aria-label="Mes siguiente"><i class="bi bi-chevron-right"></i></button>
    </div>`;
}

function bindNav(container) {
  const mover = (d) => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() + d, 1); render(container); };
  container.querySelector("#btn-prev-mes").onclick = () => mover(-1);
  container.querySelector("#btn-next-mes").onclick = () => mover(1);
}

// ── Datos ───────────────────────────────────────────────────────────────
function slices() {
  const todas = resumen.porCategoria.map(c => ({ nombre: c.nombre ?? "Sin categoría", monto: c.monto }));
  if (todas.length <= MAX_SLICES + 1) return todas;
  const resto = todas.slice(MAX_SLICES).reduce((s, c) => s + c.monto, 0);
  return [...todas.slice(0, MAX_SLICES), { nombre: "Otras", monto: resto }];
}

function acumulado() {
  let suma = 0;
  return resumen.porDia.map(d => ({ fecha: d.fecha, total: (suma += d.monto) }));
}

// ── Vista ───────────────────────────────────────────────────────────────
function tile(label, valor, extra = "", clase = "") {
  return `<div class="col-6 col-lg-3"><div class="surface tile h-100">
      <div class="label">${label}</div>
      <div class="tile-value numeric ${clase}">${valor}</div>
      ${extra ? `<div class="text-muted-app" style="font-size:.75rem">${extra}</div>` : ""}
    </div></div>`;
}

function tarjeta(titulo, sub, canvasId, alto, tabla, extra = "") {
  return `
    <div class="surface p-3 h-100 d-flex flex-column">
      <div class="fw-medium">${titulo}</div>
      <div class="text-muted-app mb-3" style="font-size:.75rem">${sub}</div>
      ${extra}
      <div class="chart-box" style="height:${alto}px"><canvas id="${canvasId}" role="img" aria-label="${esc(titulo)}"></canvas></div>
      <details class="mt-2">
        <summary class="text-muted-app" style="font-size:.75rem;cursor:pointer">Ver como tabla</summary>
        <div class="table-responsive mt-2">${tabla}</div>
      </details>
    </div>`;
}

function vista() {
  const { totalIngresos: ing, totalGastos: gas } = resumen;
  const entro = ing + (periodo.saldoInicial ?? 0);
  const saldo = entro - gas;
  const pct = entro > 0 ? Math.round(gas / entro * 100) : null;
  const top = resumen.porCategoria[0];
  const sl = slices();
  const acu = acumulado();

  const tablaDona = `<table class="table table-sm"><thead><tr><th>Categoría</th><th class="text-end">Monto</th><th class="text-end">%</th></tr></thead><tbody>
      ${sl.map(c => `<tr><td>${esc(c.nombre)}</td><td class="text-end numeric">${money(c.monto)}</td><td class="text-end numeric">${gas ? Math.round(c.monto / gas * 100) : 0}%</td></tr>`).join("")}
    </tbody></table>`;
  const tablaBarras = `<table class="table table-sm"><thead><tr><th>Periodo</th><th class="text-end">Ingresos</th><th class="text-end">Egresos</th></tr></thead><tbody>
      ${tendencia.map(t => `<tr><td>${esc(t.nombre)}</td><td class="text-end numeric">${money(t.ingresos)}</td><td class="text-end numeric">${money(t.gastos)}</td></tr>`).join("")}
    </tbody></table>`;
  const tablaLinea = `<table class="table table-sm"><thead><tr><th>Día</th><th class="text-end">Gastado ese día</th><th class="text-end">Acumulado</th></tr></thead><tbody>
      ${resumen.porDia.map((d, i) => `<tr><td>${fechaCorta(d.fecha)}</td><td class="text-end numeric">${money(d.monto)}</td><td class="text-end numeric">${money(acu[i].total)}</td></tr>`).join("")}
    </tbody></table>`;

  // Leyenda de la dona: nombre + monto + %, asi la identidad no depende solo del color.
  const leyenda = sl.length ? `<ul class="list-unstyled chart-leyenda mb-3">
      ${sl.map((c, i) => `<li><span class="chart-swatch" style="background:var(--series-${i + 1})"></span>
        <span class="text-truncate">${esc(c.nombre)}</span>
        <span class="numeric ms-auto">${money(c.monto)} <span class="text-muted-app">${gas ? Math.round(c.monto / gas * 100) : 0}%</span></span></li>`).join("")}
    </ul>` : "";

  return `
    ${cabecera(periodo.nombre)}
    <div class="row g-2 g-sm-3 mt-1 mb-3">
      ${tile("Saldo", money(saldo), "", saldo < 0 ? "text-neg" : "")}
      ${tile("Ingresos", money(ing), periodo.saldoInicial ? `+ ${money(periodo.saldoInicial)} de saldo inicial` : "")}
      ${tile("Egresos", money(gas))}
      ${tile("Usado", pct === null ? "—" : `${pct}%`, top ? `Mayor gasto: ${esc(top.nombre ?? "Sin categoría")}` : "de lo que entró")}
    </div>

    <div class="row g-3">
      <div class="col-12 col-xl-5">
        ${sl.length
          ? tarjeta("Gastos por categoría", `${resumen.porCategoria.length} categorías este mes`, "g-dona", 220, tablaDona, leyenda)
          : `<div class="surface p-3 h-100"><div class="fw-medium">Gastos por categoría</div><div class="empty-state">Sin gastos este mes</div></div>`}
      </div>
      <div class="col-12 col-xl-7">
        ${tarjeta("Ingresos vs egresos", "Últimos 6 periodos", "g-barras", 300, tablaBarras)}
      </div>
      <div class="col-12">
        ${acu.length
          ? tarjeta("Gasto acumulado del mes", "Cuánto llevas gastado cada día, contra lo que entró", "g-linea", 260, tablaLinea)
          : ""}
      </div>
    </div>`;
}

// ── Graficos ────────────────────────────────────────────────────────────
function destruir() {
  for (const g of graficos) g.destroy();
  graficos = [];
}

function dibujar(container) {
  destruir();
  const css = getComputedStyle(container);
  const v = (n) => css.getPropertyValue(n).trim();
  const tinta = v("--app-muted"), grid = v("--chart-grid"), base = v("--chart-axis"), surface = v("--app-surface");

  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = tinta;

  const tooltip = {
    backgroundColor: v("--app-surface"), titleColor: v("--app-text"), bodyColor: v("--app-text"),
    borderColor: v("--app-border"), borderWidth: 1, padding: 10, boxPadding: 4, usePointStyle: true,
    callbacks: { label: (c) => ` ${c.dataset.label ?? c.label}: ${money(c.parsed.y ?? c.parsed)}` },
  };
  const ejeY = {
    beginAtZero: true, border: { display: false },
    grid: { color: grid, drawTicks: false }, ticks: { padding: 8, callback: (x) => money(x).replace(/\.00$/, "") },
  };
  const ejeX = { grid: { display: false }, border: { color: base } };

  const dona = container.querySelector("#g-dona");
  if (dona) {
    const sl = slices();
    graficos.push(new Chart(dona, {
      type: "doughnut",
      data: {
        labels: sl.map(c => c.nombre),
        datasets: [{
          data: sl.map(c => c.monto),
          backgroundColor: sl.map((_, i) => v(`--series-${i + 1}`)),
          borderColor: surface, borderWidth: 2, hoverOffset: 6, // 2px de superficie entre porciones
        }],
      },
      options: {
        maintainAspectRatio: false, cutout: "68%",
        plugins: {
          legend: { display: false }, // la leyenda va en HTML, con montos
          tooltip: { ...tooltip, callbacks: { label: (c) => ` ${c.label}: ${money(c.parsed)} (${Math.round(c.parsed / resumen.totalGastos * 100)}%)` } },
        },
      },
    }));
  }

  graficos.push(new Chart(container.querySelector("#g-barras"), {
    type: "bar",
    data: {
      labels: tendencia.map(t => t.nombre.replace(/ \d{4}$/, "")),
      datasets: [
        { label: "Ingresos", data: tendencia.map(t => t.ingresos), backgroundColor: v("--series-1") },
        { label: "Egresos", data: tendencia.map(t => t.gastos), backgroundColor: v("--series-2") },
      ].map(d => ({ ...d, borderRadius: 4, borderSkipped: "start", maxBarThickness: 28, categoryPercentage: .7, barPercentage: .9 })),
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: { x: ejeX, y: ejeY },
      plugins: {
        legend: { position: "top", align: "end", labels: { usePointStyle: true, pointStyle: "rectRounded", boxWidth: 10, boxHeight: 10 } },
        tooltip,
      },
    },
  }));

  const linea = container.querySelector("#g-linea");
  if (linea) {
    const acu = acumulado();
    const entro = resumen.totalIngresos + (periodo.saldoInicial ?? 0);
    graficos.push(new Chart(linea, {
      type: "line",
      data: {
        labels: acu.map(d => fechaCorta(d.fecha)),
        datasets: [
          {
            label: "Gastado acumulado", data: acu.map(d => d.total),
            borderColor: v("--series-2"), backgroundColor: v("--series-2-soft"), fill: true,
            borderWidth: 2, tension: .25, pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 12,
          },
          {
            label: "Lo que entró", data: acu.map(() => entro),
            borderColor: v("--series-1"), borderWidth: 2, borderDash: [6, 4], pointRadius: 0, pointHitRadius: 12, fill: false,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false }, // crosshair: un tooltip con las dos series
        scales: { x: { ...ejeX, ticks: { maxTicksLimit: 10, autoSkip: true } }, y: ejeY },
        plugins: {
          legend: { position: "top", align: "end", labels: { usePointStyle: true, pointStyle: "line", boxWidth: 18 } },
          tooltip,
        },
      },
    }));
  }
}
