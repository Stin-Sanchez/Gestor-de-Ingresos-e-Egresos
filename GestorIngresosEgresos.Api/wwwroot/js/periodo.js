import { api } from "./api.js";
import { money, dateInputValue, fechaCorta, esc, toast, confirmar } from "./ui.js";
import { openModal, closeModal, alGuardar } from "./modal.js";

const POR_PAGINA = 12;

let cursor = new Date(); // mes que se esta mostrando
let periodo = null;
let ingresos = [];
let gastos = [];
let categorias = [];
let filtroCat = null; // categoria elegida en el panel; filtra la tabla
let busqueda = "";
let pagina = 1;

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

  [ingresos, gastos] = await Promise.all([
    api.get(`/periodos/${periodo.id}/ingresos`),
    api.get(`/periodos/${periodo.id}/gastos`),
  ]);

  busqueda = "";
  filtroCat = null;
  pagina = 1;
  container.innerHTML = vista();
  bind(container);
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
  const totalIngresos = ingresos.reduce((s, i) => s + i.monto, 0);
  const totalGastos = gastos.reduce((s, g) => s + g.monto, 0);
  const saldo = (periodo.saldoInicial ?? 0) + totalIngresos - totalGastos;
  return { totalIngresos, totalGastos, saldo };
}

// Ingresos y gastos se muestran juntos, ordenados por fecha, como una sola cuenta.
function movimientos() {
  const todos = [
    ...ingresos.map(i => ({ ...i, __tipo: "ingreso" })),
    ...gastos.map(g => ({ ...g, __tipo: "gasto" })),
  ].sort((a, b) => new Date(b.fecha) - new Date(a.fecha) || b.id - a.id);

  const q = busqueda.toLowerCase();
  return todos.filter(m =>
    (filtroCat === null || (m.__tipo === "gasto" && nombreCategoria(m) === filtroCat)) &&
    (!q || (m.descripcion || "").toLowerCase().includes(q) || (m.categoriaNombre || "").toLowerCase().includes(q)));
}

const SIN_CATEGORIA = "Sin categoría";
const nombreCategoria = (g) => g.categoriaNombre || SIN_CATEGORIA;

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

// Barras ordenadas en vez de dona: con 8+ categorias la dona no se lee, y esto es texto
// (accesible) con el monto y el porcentaje a la vista. Tocar una filtra la tabla.
function categoriasHtml(total) {
  if (!gastos.length) return `<div class="empty-state py-4">Sin gastos</div>`;
  const porCategoria = new Map();
  for (const g of gastos) porCategoria.set(nombreCategoria(g), (porCategoria.get(nombreCategoria(g)) ?? 0) + g.monto);
  const orden = [...porCategoria.entries()].sort((a, b) => b[1] - a[1]);
  const mayor = orden[0][1];

  return orden.map(([cat, monto]) => {
    const sin = cat === SIN_CATEGORIA;
    return `
      <button type="button" class="cat-fila ${filtroCat === cat ? "activa" : ""}" data-cat="${esc(cat)}" aria-pressed="${filtroCat === cat}">
        <span class="d-flex justify-content-between gap-2" style="font-size:.875rem">
          <span class="text-truncate">${sin ? `<i class="bi bi-question-circle me-1" style="color:#d9a406" aria-hidden="true"></i>` : ""}${esc(cat)}</span>
          <span class="numeric text-nowrap">${money(monto)} <span class="text-muted-app">${Math.round(monto / total * 100)}%</span></span>
        </span>
        <span class="progress d-flex" aria-hidden="true"><span class="progress-bar ${sin ? "cat-barra-sin" : "cat-barra"}" style="width:${monto / mayor * 100}%"></span></span>
      </button>`;
  }).join("") + (porCategoria.has(SIN_CATEGORIA)
    ? `<div class="text-muted-app mt-2 px-2" style="font-size:.75rem">Ponle categoría a lo que está en "${SIN_CATEGORIA}" para saber en qué se te va.</div>`
    : "");
}

function tablaHtml() {
  const filas = movimientos();
  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  if (pagina > paginas) pagina = paginas;

  const desde = (pagina - 1) * POR_PAGINA;
  const pagina_actual = filas.slice(desde, desde + POR_PAGINA);

  return `
    <div class="table-responsive">
      <table class="table table-hover tabla-compacta">
        <thead><tr><th style="width:5rem">Fecha</th><th>Descripción</th><th class="text-end">Monto</th><th style="width:4.5rem"></th></tr></thead>
        <tbody id="tabla-movimientos">
          ${pagina_actual.map(filaHtml).join("")
            || `<tr><td colspan="4" class="empty-state">${busqueda ? "Ningún movimiento coincide" : "Sin movimientos este mes"}</td></tr>`}
        </tbody>
      </table>
    </div>
    ${filas.length > POR_PAGINA ? paginacionHtml(filas.length, paginas, desde, pagina_actual.length) : ""}`;
}

function paginacionHtml(total, paginas, desde, enPagina) {
  return `
    <div class="d-flex justify-content-between align-items-center gap-2 p-3 flex-wrap" style="border-top:1px solid var(--app-border)">
      <span class="text-muted-app numeric" style="font-size:.8125rem">${desde + 1}–${desde + enPagina} de ${total}</span>
      <div class="d-flex align-items-center gap-1">
        <button class="btn btn-icon" id="btn-pag-prev" ${pagina === 1 ? "disabled" : ""} title="Anterior" aria-label="Página anterior"><i class="bi bi-chevron-left"></i></button>
        <span class="numeric px-2" style="font-size:.8125rem">${pagina} / ${paginas}</span>
        <button class="btn btn-icon" id="btn-pag-next" ${pagina === paginas ? "disabled" : ""} title="Siguiente" aria-label="Página siguiente"><i class="bi bi-chevron-right"></i></button>
      </div>
    </div>`;
}

function filaHtml(m) {
  const esIngreso = m.__tipo === "ingreso";
  const ligadoADeuda = esIngreso ? m.esCobro : m.esAbono;

  const etiqueta = ligadoADeuda ? `<span class="chip chip-neutral">${esIngreso ? "Cobro" : "Abono"}</span>`
    : esIngreso ? `<span class="chip chip-neutral">${m.tipo}</span>`
    : m.esSobre ? `<span class="chip chip-neutral">Sobre</span>`
    : m.categoriaNombre ? `<span class="text-muted-app" style="font-size:.75rem">${esc(m.categoriaNombre)}</span>` : "";

  return `
    <tr data-id="${m.id}" data-tipo="${m.__tipo}">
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
  document.getElementById("btn-prev-mes").onclick = () => cambiarMes(container, -1);
  document.getElementById("btn-next-mes").onclick = () => cambiarMes(container, 1);
}

// Solo repinta la tabla: el panel y la busqueda no deben perderse al pasar de pagina.
function repintarTabla(container) {
  container.querySelector("#filtro-activo").innerHTML = filtroCat === null ? "" : `
    <div class="d-flex align-items-center gap-2 px-3 pt-3" style="font-size:.8125rem">
      <span class="text-muted-app">Mostrando egresos de</span>
      <button type="button" class="chip chip-neutral bg-transparent" id="btn-quitar-filtro" aria-label="Quitar filtro ${esc(filtroCat)}">
        ${esc(filtroCat)} <i class="bi bi-x" aria-hidden="true"></i>
      </button>
    </div>`;
  container.querySelector("#btn-quitar-filtro")?.addEventListener("click", () => filtrar(container, null));
  container.querySelector("#zona-tabla").innerHTML = tablaHtml();
  bindTabla(container);
}

function filtrar(container, cat) {
  filtroCat = filtroCat === cat ? null : cat;
  pagina = 1;
  container.querySelector("#zona-categorias").innerHTML = categoriasHtml(totales().totalGastos);
  bindCategorias(container);
  repintarTabla(container);
}

function bindCategorias(container) {
  for (const b of container.querySelectorAll(".cat-fila"))
    b.onclick = () => filtrar(container, b.dataset.cat);
}

function bindTabla(container) {
  container.querySelector("#btn-pag-prev")?.addEventListener("click", () => {
    if (pagina > 1) { pagina--; repintarTabla(container); }
  });
  container.querySelector("#btn-pag-next")?.addEventListener("click", () => {
    pagina++; repintarTabla(container);
  });

  for (const tr of container.querySelectorAll("#tabla-movimientos tr[data-id]")) {
    const id = Number(tr.dataset.id);
    const tipo = tr.dataset.tipo;
    tr.querySelector(".btn-editar")?.addEventListener("click", () =>
      tipo === "ingreso" ? formIngreso(container, ingresos.find(i => i.id === id)) : formGasto(container, gastos.find(g => g.id === id)));
    tr.querySelector(".btn-eliminar")?.addEventListener("click", () => eliminar(container, tipo, id));
  }
}

function bind(container) {
  bindNav(container);
  document.getElementById("btn-nuevo-ingreso").onclick = () => formIngreso(container);
  document.getElementById("btn-nuevo-gasto").onclick = () => formGasto(container);
  document.getElementById("btn-fab-gasto")?.addEventListener("click", () => formGasto(container));

  document.getElementById("buscar").oninput = (e) => {
    busqueda = e.target.value;
    pagina = 1;
    repintarTabla(container);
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
      await cargarPeriodo(container);
      toast("Ingreso guardado.");
    } catch (e) { toast(e.message, "danger"); }
  });
}

function formGasto(container, g) {
  const body = openModal(g ? "Editar egreso" : "Nuevo egreso", `
    <div class="row g-3">
      <div class="col-7"><label class="form-label" for="f-monto">Monto</label>
        <input type="number" step="0.01" min="0" inputmode="decimal" class="form-control" id="f-monto" value="${g?.monto ?? ""}" autofocus></div>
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

  alGuardar(body, async () => {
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
      await cargarPeriodo(container);
      toast("Egreso guardado.");
    } catch (e) { toast(e.message, "danger"); }
  });
}

async function eliminar(container, tipo, id) {
  if (!confirmar("¿Eliminar este movimiento?")) return;
  try {
    await api.del(tipo === "ingreso" ? `/ingresos/${id}` : `/gastos/${id}`);
    await cargarPeriodo(container);
    toast("Movimiento eliminado.");
  } catch (e) { toast(e.message, "danger"); }
}
