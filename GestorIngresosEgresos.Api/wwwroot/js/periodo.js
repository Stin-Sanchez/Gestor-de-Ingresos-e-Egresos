import { api } from "./api.js";
import { money, dateInputValue, fechaCorta, esc, toast, confirmar, paginacionHtml, alPaginar } from "./ui.js";
import { openModal, closeModal, alGuardar } from "./modal.js";

// La tabla se pagina, filtra y busca en el servidor (/periodos/{id}/movimientos);
// las tarjetas y el panel de categorias salen de /periodos/{id}/resumen.
const TAM = 12;

let cursor = new Date(); // mes que se esta mostrando
let periodo = null;
let resumen = null;
let movs = null;        // pagina actual de movimientos
let categorias = [];
let filtroCat = null;   // { id, nombre } elegido en el panel; id 0 = sin categoria
let busqueda = "";
let pagina = 1;
let tBusqueda = null;

const cerrado = () => periodo?.estado === "CERRADO";

export async function render(container) {
  // Siempre fresco: se pueden crear o renombrar desde Ajustes sin recargar la pagina.
  categorias = await api.get("/categorias");
  await cargarPeriodo(container);
}

async function cargarPeriodo(container) {
  const anio = cursor.getFullYear();
  const mes = cursor.getMonth() + 1;

  try {
    periodo = await api.get(`/periodos/actual?anio=${anio}&mes=${mes}`);
  } catch {
    periodo = null;
  }

  if (!periodo) {
    container.innerHTML = `${cabecera(nombreMes())}
      <div class="surface empty-state mt-3">
        <i class="bi bi-calendar-x d-block fs-4 mb-2"></i>
        Este mes no tiene movimientos registrados.
      </div>`;
    bindNav(container);
    return;
  }

  busqueda = "";
  filtroCat = null;
  pagina = 1;
  [resumen, movs] = await Promise.all([api.get(`/periodos/${periodo.id}/resumen`), pedirMovimientos()]);
  container.innerHTML = vista();
  bind(container);
}

function pedirMovimientos() {
  const qs = new URLSearchParams({ pagina, tam: TAM });
  if (busqueda.trim()) qs.set("q", busqueda.trim());
  if (filtroCat) qs.set("categoria", filtroCat.id);
  return api.get(`/periodos/${periodo.id}/movimientos?${qs}`);
}

// Tras guardar o borrar: mismos filtros y pagina, datos frescos.
async function refrescar(container) {
  [resumen, movs] = await Promise.all([api.get(`/periodos/${periodo.id}/resumen`), pedirMovimientos()]);
  container.innerHTML = vista();
  bind(container);
  container.querySelector("#buscar").value = busqueda;
}

function cambiarMes(container, delta) {
  cursor = new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1);
  cargarPeriodo(container);
}

function nombreMes() {
  const s = cursor.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function totales() {
  const { totalIngresos, totalGastos } = resumen;
  const saldo = (periodo.saldoInicial ?? 0) + totalIngresos - totalGastos;
  return { totalIngresos, totalGastos, saldo };
}

const SIN_CATEGORIA = "Sin categoría";

function cabecera(titulo) {
  return `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      <button class="btn btn-icon" id="btn-prev-mes" title="Mes anterior" aria-label="Mes anterior"><i class="bi bi-chevron-left"></i></button>
      <h1 class="h5 mb-0 fw-semibold" aria-live="polite">${esc(titulo)}</h1>
      <button class="btn btn-icon" id="btn-next-mes" title="Mes siguiente" aria-label="Mes siguiente"><i class="bi bi-chevron-right"></i></button>
      ${cerrado() ? `<span class="chip chip-neutral"><i class="bi bi-lock me-1"></i>Cerrado</span>` : ""}
    </div>`;
}

function vista() {
  const { totalIngresos, totalGastos, saldo } = totales();

  return `
    ${cabecera(periodo.nombre)}

    <div class="row g-2 g-sm-3 mt-1 mb-3">
      ${tile("Saldo", saldo, saldo < 0 ? "text-neg" : "", "col-12 col-sm-4")}
      ${tile("Ingresos", totalIngresos, "text-pos", "col-6 col-sm-4")}
      ${tile("Gastos", totalGastos, "text-neg", "col-6 col-sm-4")}
    </div>

    ${ritmoHtml(totalIngresos + (periodo.saldoInicial ?? 0), totalGastos)}

    <div class="row g-3">
      <div class="col-12 col-xl-8">
        <div class="surface">
          <div class="d-flex justify-content-between align-items-center gap-2 p-3 flex-wrap" style="border-bottom:1px solid var(--app-border)">
            <div class="input-group input-group-sm flex-grow-1" style="max-width:320px">
              <span class="input-group-text bg-transparent" style="border-color:var(--app-border)"><i class="bi bi-search text-muted-app" aria-hidden="true"></i></span>
              <input type="search" class="form-control" id="buscar" placeholder="Buscar…" aria-label="Buscar movimientos">
            </div>
            <div class="d-flex gap-2">
              <button class="btn btn-quiet btn-sm" id="btn-nuevo-ingreso" ${cerrado() ? "disabled" : ""}><i class="bi bi-plus-lg me-1 text-pos" aria-hidden="true"></i>Ingreso</button>
              <!-- En movil el egreso lo lleva el boton flotante, en la zona del pulgar. -->
              <button class="btn btn-primary btn-sm d-none d-md-inline-block" id="btn-nuevo-gasto" ${cerrado() ? "disabled" : ""}><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Egreso</button>
            </div>
          </div>
          <div id="filtro-activo"></div>
          <div id="zona-tabla">${tablaHtml()}</div>
        </div>
      </div>

      <div class="col-12 col-xl-4">
        <div class="surface p-3">
          <div class="label mb-2">Gastos por categoría</div>
          <div id="zona-categorias">${categoriasHtml(totalGastos)}</div>
        </div>
      </div>
    </div>

    ${cerrado() ? "" : `<button class="btn btn-primary fab d-md-none" id="btn-fab-gasto"><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Egreso</button>`}`;
}

function tile(label, valor, clase, col) {
  return `<div class="${col}">
      <div class="surface tile">
        <div class="label">${label}</div>
        <div class="tile-value numeric ${clase}">${money(valor)}</div>
      </div>
    </div>`;
}

// Responde la pregunta de fondo: ¿estoy gastando mas de lo que entra? Los sobres cuentan
// enteros, igual que en el saldo, porque esa plata ya esta separada.
function ritmoHtml(entro, usado) {
  if (entro <= 0) {
    return usado > 0
      ? `<div class="surface p-3 mb-3 ritmo" style="font-size:.875rem"><i class="bi bi-exclamation-triangle me-1" style="color:#d9a406" aria-hidden="true"></i>
          Registraste gastos pero ningún ingreso este mes.</div>`
      : "";
  }
  const pct = Math.round(usado / entro * 100);
  const estado = pct >= 100 ? "EXCEDIDO" : pct >= 80 ? "ALERTA" : "OK";
  const mensaje = pct >= 100 ? `Gastaste ${money(usado - entro)} más de lo que entró.`
    : pct >= 80 ? `Te queda poco margen: ${money(entro - usado)}.`
    : `Vas bien: te quedan ${money(entro - usado)}.`;
  return `
    <div class="surface p-3 mb-3 ritmo">
      <div class="d-flex justify-content-between align-items-baseline gap-2 flex-wrap" style="font-size:.875rem">
        <span>Usaste el <strong class="numeric">${pct}%</strong> de lo que entró</span>
        <span class="text-muted-app">${mensaje}</span>
      </div>
      <div class="progress mt-2" role="progressbar" aria-label="Porcentaje usado de lo que entró"
           aria-valuenow="${Math.min(pct, 100)}" aria-valuemin="0" aria-valuemax="100">
        <div class="progress-bar ritmo-${estado}" style="width:${Math.min(pct, 100)}%"></div>
      </div>
    </div>`;
}

// Barras ordenadas: texto accesible con monto y porcentaje a la vista. Tocar una filtra
// la tabla. Los graficos (dona, tendencia, gasto diario) viven en el Dashboard.
function categoriasHtml(total) {
  const filas = resumen.porCategoria;
  if (!filas.length) return `<div class="empty-state py-4">Sin gastos</div>`;
  const mayor = filas[0].monto;

  return filas.map(({ categoriaId, nombre, monto }) => {
    const id = categoriaId ?? 0;
    const sin = id === 0;
    const etiqueta = nombre ?? SIN_CATEGORIA;
    const activa = filtroCat?.id === id;
    return `
      <button type="button" class="cat-fila ${activa ? "activa" : ""}" data-cat="${id}" data-nombre="${esc(etiqueta)}" aria-pressed="${activa}">
        <span class="d-flex justify-content-between gap-2" style="font-size:.875rem">
          <span class="text-truncate">${sin ? `<i class="bi bi-question-circle me-1" style="color:#d9a406" aria-hidden="true"></i>` : ""}${esc(etiqueta)}</span>
          <span class="numeric text-nowrap">${money(monto)} <span class="text-muted-app">${Math.round(monto / total * 100)}%</span></span>
        </span>
        <span class="progress d-flex" aria-hidden="true"><span class="progress-bar ${sin ? "cat-barra-sin" : "cat-barra"}" style="width:${monto / mayor * 100}%"></span></span>
      </button>`;
  }).join("") + (filas.some(f => f.categoriaId === null)
    ? `<div class="text-muted-app mt-2 px-2" style="font-size:.75rem">Ponle categoría a lo que está en "${SIN_CATEGORIA}" para saber en qué se te va.</div>`
    : "");
}

function tablaHtml() {
  return `
    <div class="table-responsive">
      <table class="table table-hover tabla-compacta">
        <thead><tr><th style="width:5rem">Fecha</th><th>Descripción</th><th class="text-end">Monto</th><th style="width:4.5rem"></th></tr></thead>
        <tbody id="tabla-movimientos">
          ${movs.items.map(filaHtml).join("")
            || `<tr><td colspan="4" class="empty-state">${busqueda || filtroCat ? "Ningún movimiento coincide"
              : resumen.totalIngresos > 0 ? "Sin movimientos este mes"
              : `<i class="bi bi-piggy-bank d-block fs-4 mb-2" aria-hidden="true"></i>Empieza registrando lo que te entró este mes.
                 <div class="mt-2"><button class="btn btn-primary btn-sm" id="btn-primer-ingreso" ${cerrado() ? "disabled" : ""}><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Registrar ingreso</button></div>`}</td></tr>`}
        </tbody>
      </table>
    </div>
    ${paginacionHtml(movs, "movimientos")}`;
}

function filaHtml(m) {
  const esIngreso = m.clase === "ingreso";
  const ligadoADeuda = esIngreso ? m.esCobro : m.esAbono;

  const etiqueta = ligadoADeuda ? `<span class="chip chip-neutral">${esIngreso ? "Cobro" : "Abono"}</span>`
    : esIngreso ? `<span class="chip chip-neutral">${m.tipo}</span>`
    : m.esSobre ? `<span class="chip chip-neutral">Sobre</span>`
    : m.categoriaNombre ? `<span class="text-muted-app" style="font-size:.75rem">${esc(m.categoriaNombre)}</span>` : "";

  return `
    <tr data-id="${m.id}" data-clase="${m.clase}">
      <td class="text-muted-app numeric" style="font-size:.8125rem">${fechaCorta(m.fecha)}</td>
      <td>
        <div class="d-flex align-items-center gap-2 flex-wrap">
          <i class="bi ${esIngreso ? "bi-arrow-down-left text-pos" : "bi-arrow-up-right text-neg"}"></i>
          <span class="text-break">${esc(m.descripcion)}</span>
          ${etiqueta}
        </div>
      </td>
      <td class="text-end numeric fw-medium ${esIngreso ? "text-pos" : ""}">${esIngreso ? "+" : "−"}${money(m.monto)}</td>
      <td class="text-end">
        <span class="row-actions">
          ${ligadoADeuda || cerrado() ? "" : `<button class="btn btn-icon btn-editar" title="Editar" aria-label="Editar ${esc(m.descripcion)}"><i class="bi bi-pencil"></i></button>`}
          ${cerrado() ? "" : `<button class="btn btn-icon danger btn-eliminar" title="Eliminar" aria-label="Eliminar ${esc(m.descripcion)}"><i class="bi bi-trash"></i></button>`}
        </span>
      </td>
    </tr>`;
}

function bindNav(container) {
  container.querySelector("#btn-prev-mes").onclick = () => cambiarMes(container, -1);
  container.querySelector("#btn-next-mes").onclick = () => cambiarMes(container, 1);
}

// Solo repinta la tabla: el panel y la busqueda no deben perderse al pasar de pagina.
async function repintarTabla(container) {
  movs = await pedirMovimientos();
  container.querySelector("#filtro-activo").innerHTML = filtroCat === null ? "" : `
    <div class="d-flex align-items-center gap-2 px-3 pt-3" style="font-size:.8125rem">
      <span class="text-muted-app">Mostrando egresos de</span>
      <button type="button" class="chip chip-neutral bg-transparent" id="btn-quitar-filtro" aria-label="Quitar filtro ${esc(filtroCat.nombre)}">
        ${esc(filtroCat.nombre)} <i class="bi bi-x" aria-hidden="true"></i>
      </button>
    </div>`;
  container.querySelector("#btn-quitar-filtro")?.addEventListener("click", () => filtrar(container, null));
  container.querySelector("#zona-tabla").innerHTML = tablaHtml();
  bindTabla(container);
}

function filtrar(container, cat) {
  filtroCat = cat === null || filtroCat?.id === cat.id ? null : cat;
  pagina = 1;
  container.querySelector("#zona-categorias").innerHTML = categoriasHtml(totales().totalGastos);
  bindCategorias(container);
  repintarTabla(container);
}

function bindCategorias(container) {
  for (const b of container.querySelectorAll(".cat-fila"))
    b.onclick = () => filtrar(container, { id: Number(b.dataset.cat), nombre: b.dataset.nombre });
}

function bindTabla(container) {
  container.querySelector("#btn-primer-ingreso")?.addEventListener("click", () => formIngreso(container));
  alPaginar(container.querySelector("#zona-tabla"), (_, dir) => { pagina += dir; repintarTabla(container); });

  for (const tr of container.querySelectorAll("#tabla-movimientos tr[data-id]")) {
    const m = movs.items.find(x => x.id === Number(tr.dataset.id) && x.clase === tr.dataset.clase);
    tr.querySelector(".btn-editar")?.addEventListener("click", () =>
      m.clase === "ingreso" ? formIngreso(container, m) : formGasto(container, m));
    tr.querySelector(".btn-eliminar")?.addEventListener("click", () => eliminar(container, m.clase, m.id));
  }
}

function bind(container) {
  bindNav(container);
  container.querySelector("#btn-nuevo-ingreso").onclick = () => formIngreso(container);
  container.querySelector("#btn-nuevo-gasto").onclick = () => formGasto(container);
  container.querySelector("#btn-fab-gasto")?.addEventListener("click", () => formGasto(container));

  // Cada tecla no es una consulta: se espera a que el usuario pare de escribir.
  container.querySelector("#buscar").oninput = (e) => {
    busqueda = e.target.value;
    clearTimeout(tBusqueda);
    tBusqueda = setTimeout(() => { pagina = 1; repintarTabla(container); }, 250);
  };

  bindTabla(container);
  bindCategorias(container);
}

function formIngreso(container, ing) {
  const body = openModal(ing ? "Editar ingreso" : "Nuevo ingreso", `
    <div class="row g-3">
      <div class="col-7"><label class="form-label" for="f-monto">Monto</label>
        <input type="number" step="0.01" min="0" inputmode="decimal" class="form-control" id="f-monto" value="${ing?.monto ?? ""}" autofocus></div>
      <div class="col-5"><label class="form-label" for="f-fecha">Fecha</label>
        <input type="date" class="form-control" id="f-fecha" value="${dateInputValue(ing?.fecha)}"></div>
      <div class="col-12"><label class="form-label" for="f-tipo">Tipo</label>
        <select class="form-select" id="f-tipo">
          ${["SUELDO", "EXTRA", "OTRO"].map(t => `<option value="${t}" ${ing?.tipo === t ? "selected" : ""}>${t}</option>`).join("")}
        </select>
        <div class="form-text">Si cobras varias veces al mes, registra cada pago por separado (quincena, fin de mes…).</div></div>
      <div class="col-12"><label class="form-label" for="f-desc">Descripción</label>
        <input type="text" class="form-control" id="f-desc" value="${esc(ing?.descripcion ?? "")}"></div>
      <div class="col-12"><button class="btn btn-primary w-100" id="f-guardar">Guardar</button></div>
    </div>`);

  alGuardar(body, async () => {
    const payload = {
      monto: Number(body.querySelector("#f-monto").value),
      fecha: body.querySelector("#f-fecha").value,
      tipo: body.querySelector("#f-tipo").value,
      descripcion: body.querySelector("#f-desc").value,
    };
    try {
      if (ing) await api.put(`/ingresos/${ing.id}`, payload);
      else await api.post(`/periodos/${periodo.id}/ingresos`, payload);
      closeModal();
      await refrescar(container);
      toast("Ingreso guardado.");
    } catch (e) { toast(e.message, "danger"); }
  });
}

// Sin dinero disponible no tiene sentido abrir el formulario de egreso para que el servidor
// lo rechace al final: se explica que pasa y se ofrece el paso que falta.
function sinFondos(container) {
  const body = openModal("Primero registra un ingreso", `
    <div class="text-center py-2">
      <div class="auth-logo mb-3"><i class="bi bi-piggy-bank" aria-hidden="true"></i></div>
      <p class="mb-1">Todavía no tienes dinero disponible en <strong>${esc(periodo.nombre)}</strong>.</p>
      <p class="text-muted-app" style="font-size:.875rem">
        Registra lo que te entró este mes (tu sueldo, una quincena, un extra…) y después
        podrás anotar en qué lo gastas. Así tu saldo nunca queda en negativo.
      </p>
    </div>
    <button class="btn btn-primary w-100" id="f-ir-ingreso"><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Registrar ingreso</button>
    <button class="btn btn-quiet w-100 mt-2" data-bs-dismiss="modal">Ahora no</button>`);
  body.querySelector("#f-ir-ingreso").onclick = () => formIngreso(container);
}

function formGasto(container, g) {
  const saldo = totales().saldo;
  // Al editar, el monto actual del egreso ya esta descontado del saldo: vuelve a estar disponible.
  const disponible = saldo + (g?.monto ?? 0);
  if (!g && saldo <= 0) { sinFondos(container); return; }

  const body = openModal(g ? "Editar egreso" : "Nuevo egreso", `
    <div class="d-flex justify-content-between align-items-baseline mb-3 px-3 py-2 rounded" style="background:color-mix(in srgb, var(--app-pos) 8%, transparent);font-size:.875rem">
      <span class="text-muted-app">Disponible</span>
      <strong class="numeric text-pos">${money(disponible)}</strong>
    </div>
    <div class="row g-3">
      <div class="col-7"><label class="form-label" for="f-monto">Monto</label>
        <input type="number" step="0.01" min="0" max="${disponible}" inputmode="decimal" class="form-control" id="f-monto" value="${g?.monto ?? ""}" autofocus aria-describedby="f-monto-ayuda">
        <div class="form-text" id="f-monto-ayuda" aria-live="polite"></div></div>
      <div class="col-5"><label class="form-label" for="f-fecha">Fecha</label>
        <input type="date" class="form-control" id="f-fecha" value="${dateInputValue(g?.fecha)}"></div>
      <div class="col-12"><label class="form-label" for="f-cat">Categoría</label>
        <select class="form-select" id="f-cat">
          <option value="">Sin categoría</option>
          ${categorias.map(c => `<option value="${c.id}" ${g?.categoriaId === c.id ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}
        </select></div>
      <div class="col-12"><label class="form-label" for="f-desc">Descripción</label>
        <input type="text" class="form-control" id="f-desc" value="${esc(g?.descripcion ?? "")}"></div>
      <div class="col-12">
        <div class="form-check">
          <input class="form-check-input" type="checkbox" id="f-sobre" ${g?.esSobre ? "checked" : ""}>
          <label class="form-check-label" for="f-sobre" style="font-size:.875rem">
            Es un sobre <span class="text-muted-app">— presupuesto que se consume durante el mes</span>
          </label>
        </div>
      </div>
      <div class="col-12"><button class="btn btn-primary w-100" id="f-guardar">Guardar</button></div>
    </div>`);

  // Aviso en vivo mientras escribe, en vez de enterarse al guardar.
  const inMonto = body.querySelector("#f-monto");
  const ayuda = body.querySelector("#f-monto-ayuda");
  const excede = () => Number(inMonto.value) > disponible + 1e-9;
  const revisar = () => {
    const quedaria = disponible - Number(inMonto.value || 0);
    inMonto.classList.toggle("is-invalid", excede());
    ayuda.className = excede() ? "form-text text-neg" : "form-text";
    ayuda.innerHTML = !inMonto.value ? ""
      : excede() ? `Te faltan <strong class="numeric">${money(-quedaria)}</strong>. Baja el monto o <a href="#" id="f-link-ingreso">registra otro ingreso</a>.`
      : `Te quedarán <span class="numeric">${money(quedaria)}</span> este mes.`;
    ayuda.querySelector("#f-link-ingreso")?.addEventListener("click", (e) => { e.preventDefault(); formIngreso(container); });
  };
  inMonto.addEventListener("input", revisar);
  revisar();

  alGuardar(body, async () => {
    if (excede()) { inMonto.focus(); return; }
    const catVal = body.querySelector("#f-cat").value;
    const payload = {
      monto: Number(body.querySelector("#f-monto").value),
      fecha: body.querySelector("#f-fecha").value,
      categoriaId: catVal ? Number(catVal) : null,
      descripcion: body.querySelector("#f-desc").value,
      esSobre: body.querySelector("#f-sobre").checked,
    };
    try {
      if (g) await api.put(`/gastos/${g.id}`, payload);
      else await api.post(`/periodos/${periodo.id}/gastos`, payload);
      closeModal();
      await refrescar(container);
      toast("Egreso guardado.");
    } catch (e) { toast(e.message, "danger"); }
  });
}

async function eliminar(container, tipo, id) {
  if (!confirmar("¿Eliminar este movimiento?")) return;
  try {
    await api.del(tipo === "ingreso" ? `/ingresos/${id}` : `/gastos/${id}`);
    await refrescar(container);
    toast("Movimiento eliminado.");
  } catch (e) { toast(e.message, "danger"); }
}
