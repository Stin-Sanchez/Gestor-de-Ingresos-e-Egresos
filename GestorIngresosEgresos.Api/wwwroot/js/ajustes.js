import { api } from "./api.js";
import { esc, toast, confirmar, paginacionHtml, alPaginar } from "./ui.js";
import { openModal, closeModal, alGuardar } from "./modal.js";
import { avatarHtml, refrescarUsuario } from "./sesion.js";

// Una seccion a la vez (#ajustes/<id>): antes todo iba apilado en una pagina eterna
// y habia que hacer scroll entre perfil, contraseña y periodos para encontrar algo.
const SECCIONES = {
  perfil:     { titulo: "Perfil",     icono: "bi-person",       desc: "Foto y correo" },
  seguridad:  { titulo: "Seguridad",  icono: "bi-shield-lock",  desc: "Contraseña y 2 pasos" },
  periodos:   { titulo: "Periodos",   icono: "bi-calendar3",    desc: "Corte e historial" },
  categorias: { titulo: "Categorías", icono: "bi-tags",         desc: "Clasifica tus egresos" },
};

let seccion = "perfil";
let perfil = null;
let config = null;
let periodos = null; // pagina del servidor
let categorias = null; // pagina del servidor

// Paginacion de servidor: cada pagina se pide a la API con ?pagina=N&tam=10.
const TAM = 10;
const pagina = { categorias: 1, periodos: 1 };

export async function render(container, sub = seccion) {
  seccion = SECCIONES[sub] ? sub : "perfil";
  if (seccion === "perfil" || seccion === "seguridad") perfil = await api.get("/perfil");
  if (seccion === "periodos") [config, periodos] = await Promise.all([
    api.get("/periodos/config"), api.get(`/periodos?pagina=${pagina.periodos}&tam=${TAM}`)]);
  if (seccion === "categorias") categorias = await api.get(`/categorias?pagina=${pagina.categorias}&tam=${TAM}`);
  pintar(container);
}

function pintar(container) {
  const s = SECCIONES[seccion];
  container.innerHTML = `
    <h1 class="h5 fw-semibold mb-3">Ajustes</h1>
    <div class="ajustes-layout">
      <nav class="ajustes-nav nav flex-column gap-1" aria-label="Secciones de ajustes">
        ${Object.entries(SECCIONES).map(([id, x]) => `
          <a href="#ajustes/${id}" class="nav-link ${id === seccion ? "active" : ""}" ${id === seccion ? `aria-current="page"` : ""}>
            <i class="bi ${x.icono}"></i><span>${x.titulo}<small>${x.desc}</small></span>
          </a>`).join("")}
      </nav>
      <div>
        <h2 class="h6 fw-semibold mb-1">${s.titulo}</h2>
        <p class="text-muted-app mb-3" style="font-size:.8125rem">${s.desc}</p>
        ${VISTAS[seccion]()}
      </div>
    </div>`;
  bind(container);
}

const VISTAS = {
  perfil: () => `
    <div class="surface p-3 p-md-4">
      <div class="d-flex align-items-center gap-3 flex-wrap mb-4">
        ${avatarHtml(perfil, "avatar-lg")}
        <div>
          <div class="fw-medium">${esc(perfil.username)}</div>
          <div class="d-flex gap-2 mt-2">
            <label class="btn btn-quiet btn-sm mb-0">
              <i class="bi bi-upload me-1"></i>Cambiar foto
              <input type="file" id="in-avatar" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
            </label>
            ${perfil.avatar ? `<button class="btn btn-quiet btn-sm" id="btn-quitar-avatar"><i class="bi bi-trash me-1"></i>Quitar</button>` : ""}
          </div>
          <div class="form-text">PNG, JPG, GIF o WEBP. Máximo 2 MB.</div>
        </div>
      </div>
      <form id="form-perfil" class="row g-3">
        <div class="col-12">
          <label class="form-label" for="in-email">Correo</label>
          <input type="email" class="form-control" id="in-email" value="${esc(perfil.email ?? "")}" placeholder="opcional" autocomplete="email">
        </div>
        <div class="col-12"><button class="btn btn-primary btn-sm" type="submit">Guardar cambios</button></div>
      </form>
    </div>`,

  seguridad: () => `
    <div class="surface p-3 p-md-4 mb-3">
      <div class="fw-medium mb-3">Cambiar contraseña</div>
      <form id="form-password" class="row g-3">
        <div class="col-12">
          <label class="form-label" for="in-actual">Contraseña actual</label>
          <input type="password" class="form-control" id="in-actual" autocomplete="current-password" required>
        </div>
        <div class="col-12">
          <label class="form-label" for="in-nueva">Nueva contraseña</label>
          <input type="password" class="form-control" id="in-nueva" autocomplete="new-password" minlength="8" required>
          <div class="form-text">Mínimo 8 caracteres.</div>
        </div>
        <div class="col-12"><button class="btn btn-primary btn-sm" type="submit">Cambiar contraseña</button></div>
      </form>
    </div>
    <div class="surface p-3 p-md-4">
      <div class="d-flex justify-content-between align-items-start gap-3 flex-wrap">
        <div>
          <div class="fw-medium mb-1">Verificación en dos pasos
            ${perfil.dobleFactor
              ? `<span class="chip chip-OK ms-1"><i class="bi bi-shield-check me-1"></i>Activa</span>`
              : `<span class="chip chip-neutral ms-1">Desactivada</span>`}
          </div>
          <div class="text-muted-app" style="font-size:.8125rem">
            Pide un código de tu app de autenticación (Google Authenticator, Authy, 1Password…)
            además de la contraseña cada vez que inicias sesión.
          </div>
        </div>
        ${perfil.dobleFactor
          ? `<button class="btn btn-quiet btn-sm" id="btn-2fa-off">Desactivar</button>`
          : `<button class="btn btn-primary btn-sm" id="btn-2fa-on"><i class="bi bi-shield-lock me-1"></i>Activar</button>`}
      </div>
    </div>`,

  periodos: () => `
    <div class="surface p-3 p-md-4 mb-3">
      <div class="fw-medium mb-3">Configuración</div>
      <form id="form-periodos" class="row g-3">
        <div class="col-12 col-sm-6">
          <label class="form-label" for="in-corte">Día de corte</label>
          <input type="number" min="1" max="31" class="form-control" id="in-corte" value="${config.diaCorte}">
          <div class="form-text">El periodo arranca ese día del mes. 1 = mes calendario.</div>
        </div>
        <div class="col-12 col-sm-6">
          <label class="form-label" for="in-gracia">Días de gracia</label>
          <input type="number" min="0" max="28" class="form-control" id="in-gracia" value="${config.diasGracia}">
          <div class="form-text">Margen tras el fin antes de cerrarse solo.</div>
        </div>
        <div class="col-12">
          <button class="btn btn-primary btn-sm" type="submit">Guardar configuración</button>
          <div class="form-text">Solo afecta a los periodos que se creen después; los existentes conservan sus fechas.</div>
        </div>
      </form>
    </div>
    <div class="surface">
      <div class="fw-medium px-3 px-md-4 pt-3">Historial</div>
      <div class="table-responsive">
        <table class="table table-hover tabla-periodos">
          <thead><tr><th>Periodo</th><th>Rango</th><th>Estado</th><th style="width:6rem"></th></tr></thead>
          <tbody>
            ${periodos.items.map(filaPeriodo).join("") || `<tr><td colspan="4" class="empty-state">Sin periodos todavía</td></tr>`}
          </tbody>
        </table>
      </div>
      ${paginacionHtml(periodos, "periodos")}
    </div>`,

  categorias: () => `
    <div class="surface">
      <form id="form-categoria" class="d-flex align-items-center gap-2 p-3 p-md-4 pb-md-3">
        <label class="visually-hidden" for="in-categoria">Nueva categoría</label>
        <input type="text" class="form-control min-w-0 flex-grow-1" id="in-categoria" maxlength="50" placeholder="Nueva categoría" required>
        <button class="btn btn-primary btn-sm flex-shrink-0 text-nowrap" type="submit"><i class="bi bi-plus-lg me-1"></i>Agregar</button>
      </form>
      <div class="table-responsive">
        <table class="table table-hover tabla-simple">
          <tbody>
            ${categorias.items.map(c => `
              <tr data-cid="${c.id}">
                <td>${esc(c.nombre)}</td>
                <td class="text-end text-nowrap" style="width:6rem">
                  <button class="btn btn-icon btn-renombrar" title="Renombrar" aria-label="Renombrar ${esc(c.nombre)}"><i class="bi bi-pencil"></i></button>
                  <button class="btn btn-icon danger btn-borrar" title="Eliminar" aria-label="Borrar ${esc(c.nombre)}"><i class="bi bi-trash"></i></button>
                </td>
              </tr>`).join("") || `<tr><td class="empty-state">Sin categorías</td></tr>`}
          </tbody>
        </table>
      </div>
      ${paginacionHtml(categorias, "categorias")}
    </div>`,
};

function rango(p) {
  const f = (iso) => new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
  return `${f(p.fechaInicio)} – ${f(p.fechaFin)}`;
}

function filaPeriodo(p) {
  return `
    <tr data-pid="${p.id}">
      <td>${esc(p.nombre)}${p.esActual ? ` <span class="chip chip-neutral">Actual</span>` : ""}</td>
      <td class="text-muted-app numeric" style="font-size:.8125rem">${rango(p)}</td>
      <td>${p.estado === "CERRADO"
        ? `<span class="chip chip-neutral"><i class="bi bi-lock me-1"></i>Cerrado</span>`
        : `<span class="chip chip-OK">Abierto</span>`}</td>
      <td class="text-end">
        <button class="btn btn-quiet btn-sm ${p.estado === "CERRADO" ? "btn-reabrir" : "btn-cerrar"}">
          ${p.estado === "CERRADO" ? "Reabrir" : "Cerrar"}
        </button>
      </td>
    </tr>`;
}

function bind(container) {
  alPaginar(container, (clave, dir) => { pagina[clave] += dir; render(container); });

  container.querySelector("#form-periodos")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.put("/periodos/config", {
        diaCorte: Number(container.querySelector("#in-corte").value),
        diasGracia: Number(container.querySelector("#in-gracia").value),
      });
      await render(container);
      toast("Configuración de periodos guardada.");
    } catch (err) { toast(err.message, "danger"); }
  });

  for (const tr of container.querySelectorAll("tr[data-pid]")) {
    const id = Number(tr.dataset.pid);
    tr.querySelector(".btn-reabrir")?.addEventListener("click", async () => {
      try {
        await api.post(`/periodos/${id}/reabrir`);
        await render(container);
        toast("Periodo reabierto. Ya puedes registrar movimientos en él.");
      } catch (err) { toast(err.message, "danger"); }
    });
    tr.querySelector(".btn-cerrar")?.addEventListener("click", async () => {
      if (!confirmar("¿Cerrar este periodo? Quedará como solo lectura hasta que lo reabras.")) return;
      try {
        await api.post(`/periodos/${id}/cerrar`);
        await render(container);
        toast("Periodo cerrado.");
      } catch (err) { toast(err.message, "danger"); }
    });
  }

  container.querySelector("#in-avatar")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await api.upload("/perfil/avatar", "archivo", file);
      await refrescarUsuario();
      await render(container);
      toast("Foto actualizada.");
    } catch (err) { toast(err.message, "danger"); }
  });

  container.querySelector("#btn-quitar-avatar")?.addEventListener("click", async () => {
    try {
      await api.del("/perfil/avatar");
      await refrescarUsuario();
      await render(container);
      toast("Foto eliminada.");
    } catch (err) { toast(err.message, "danger"); }
  });

  container.querySelector("#form-perfil")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.put("/perfil", { email: container.querySelector("#in-email").value });
      await refrescarUsuario();
      await render(container);
      toast("Perfil actualizado.");
    } catch (err) { toast(err.message, "danger"); }
  });

  container.querySelector("#form-password")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.put("/perfil/password", {
        actual: container.querySelector("#in-actual").value,
        nueva: container.querySelector("#in-nueva").value,
      });
      e.target.reset();
      toast("Contraseña cambiada.");
    } catch (err) { toast(err.message, "danger"); }
  });

  container.querySelector("#form-categoria")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.post("/categorias", { nombre: container.querySelector("#in-categoria").value });
      await render(container);
      toast("Categoría agregada.");
    } catch (err) { toast(err.message, "danger"); }
  });

  for (const tr of container.querySelectorAll("tr[data-cid]")) {
    const cat = categorias.items.find(c => c.id === Number(tr.dataset.cid));
    tr.querySelector(".btn-renombrar").onclick = () => renombrarCategoria(container, cat);
    tr.querySelector(".btn-borrar").onclick = () => borrarCategoria(container, cat);
  }

  container.querySelector("#btn-2fa-on")?.addEventListener("click", () => activar2fa(container));
  container.querySelector("#btn-2fa-off")?.addEventListener("click", () => desactivar2fa(container));
}

async function activar2fa(container) {
  let alta;
  try {
    alta = await api.post("/perfil/2fa/iniciar");
  } catch (err) { toast(err.message, "danger"); return; }

  const body = openModal("Activar verificación en dos pasos", `
    <ol class="ps-3 mb-3" style="font-size:.875rem">
      <li class="mb-2">Escanea este código con tu app de autenticación.</li>
      <li>Escribe el código de 6 dígitos que aparece en la app.</li>
    </ol>
    <div class="text-center mb-3">
      <div class="qr-box"><img src="${alta.qr}" alt="Código QR"></div>
    </div>
    <details class="mb-3">
      <summary class="text-muted-app" style="font-size:.8125rem;cursor:pointer">¿No puedes escanear?</summary>
      <div class="secret-text mt-2">${esc(alta.secret)}</div>
    </details>
    <input type="text" class="form-control codigo-input mb-3" id="f-codigo" inputmode="numeric" maxlength="6" placeholder="000000">
    <button class="btn btn-primary w-100" id="f-guardar">Activar</button>`);

  alGuardar(body, async () => {
    try {
      await api.post("/perfil/2fa/confirmar", { codigo: body.querySelector("#f-codigo").value });
      closeModal();
      await render(container);
      toast("Verificación en dos pasos activada.");
    } catch (err) { toast(err.message, "danger"); }
  });
}

function desactivar2fa(container) {
  const body = openModal("Desactivar verificación en dos pasos", `
    <p class="text-muted-app" style="font-size:.875rem">
      Tu cuenta quedará protegida solo por la contraseña. Confirma con tu contraseña y un código vigente.
    </p>
    <div class="mb-3">
      <label class="form-label" for="f-pass">Contraseña</label>
      <input type="password" class="form-control" id="f-pass" autocomplete="current-password">
    </div>
    <div class="mb-3">
      <label class="form-label" for="f-codigo">Código de la app</label>
      <input type="text" class="form-control codigo-input" id="f-codigo" inputmode="numeric" maxlength="6" placeholder="000000">
    </div>
    <button class="btn btn-primary w-100" id="f-guardar">Desactivar</button>`);

  alGuardar(body, async () => {
    if (!confirmar("¿Seguro que quieres desactivar la verificación en dos pasos?")) return;
    try {
      await api.post("/perfil/2fa/desactivar", {
        password: body.querySelector("#f-pass").value,
        codigo: body.querySelector("#f-codigo").value,
      });
      closeModal();
      await render(container);
      toast("Verificación en dos pasos desactivada.", "warning");
    } catch (err) { toast(err.message, "danger"); }
  });
}

function renombrarCategoria(container, cat) {
  const body = openModal("Renombrar categoría", `
    <label class="form-label" for="f-nombre">Nombre</label>
    <input type="text" class="form-control mb-3" id="f-nombre" maxlength="50" value="${esc(cat.nombre)}">
    <button class="btn btn-primary w-100" id="f-guardar">Guardar</button>`);

  alGuardar(body, async () => {
    try {
      await api.put(`/categorias/${cat.id}`, { nombre: body.querySelector("#f-nombre").value });
      closeModal();
      await render(container);
      toast("Categoría renombrada.");
    } catch (err) { toast(err.message, "danger"); }
  });
}

// Sin gastos se borra directo; con gastos hay que elegir a donde pasan, para no perderlos del reporte.
async function borrarCategoria(container, cat) {
  const borrar = async (moverA) => {
    await api.del(`/categorias/${cat.id}${moverA ? `?moverA=${moverA}` : ""}`);
    await render(container);
    toast("Categoría borrada.");
  };

  try {
    const { gastos } = await api.get(`/categorias/${cat.id}/uso`);
    const todas = gastos ? await api.get("/categorias") : [];
    if (!gastos) {
      if (confirmar(`¿Borrar la categoría "${cat.nombre}"?`)) await borrar(null);
      return;
    }

    const body = openModal(`Borrar "${esc(cat.nombre)}"`, `
      <p style="font-size:.875rem">Tiene <strong>${gastos}</strong> ${gastos === 1 ? "egreso" : "egresos"}. ¿A qué categoría los paso?</p>
      <label class="form-label" for="f-destino">Mover a</label>
      <select class="form-select mb-3" id="f-destino">
        <option value="">Sin categoría</option>
        ${todas.filter(c => c.id !== cat.id).map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join("")}
      </select>
      <button class="btn btn-primary w-100" id="f-guardar">Mover y borrar</button>`);

    alGuardar(body, async () => {
      try {
        await borrar(Number(body.querySelector("#f-destino").value) || null);
        closeModal();
      } catch (err) { toast(err.message, "danger"); }
    });
  } catch (err) { toast(err.message, "danger"); }
}
