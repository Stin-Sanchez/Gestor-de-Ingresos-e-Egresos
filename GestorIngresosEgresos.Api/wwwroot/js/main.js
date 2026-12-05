import { api, ApiError } from "./api.js";
import { initTema } from "./tema.js";
import { setUsuario } from "./sesion.js";
import * as dashboardView from "./dashboard.js";
import * as periodoView from "./periodo.js";
import * as presupuestosView from "./presupuestos.js";
import * as deudasView from "./deudas.js";
import * as ajustesView from "./ajustes.js";

const views = {
  dashboard: dashboardView,
  periodo: periodoView,
  presupuestos: presupuestosView,
  deudas: deudasView,
  ajustes: ajustesView,
};
let vistaActual = null;

async function boot() {
  // Todo se pinta con variables CSS, asi que cambiar de tema no necesita recargar la vista
  // (y recargarla perdia la busqueda, el filtro y la pagina).
  initTema();
  try {
    mostrarApp(await api.get("/auth/me"));
  } catch {
    mostrarAcceso();
  }
}

// ── Navegacion ──────────────────────────────────────────────────────────
function mostrarAcceso() {
  document.getElementById("login-view").classList.remove("d-none");
  document.getElementById("app-view").classList.add("d-none");
  paso2fa(false);
}

function mostrarApp(usuario) {
  setUsuario(usuario);
  document.getElementById("login-view").classList.add("d-none");
  document.getElementById("app-view").classList.remove("d-none");
  navigate(location.hash.slice(1) || "dashboard");
}

// La ruta admite una sub-seccion: "#ajustes/seguridad" -> vista "ajustes", seccion "seguridad".
async function navigate(ruta) {
  let [name, sub] = (ruta || "").split("/");
  if (!views[name]) { name = "dashboard"; sub = undefined; }
  const mismaVista = vistaActual === name;
  vistaActual = name;
  const hash = sub ? `${name}/${sub}` : name;
  if (location.hash.slice(1) !== hash) location.hash = hash;

  for (const link of document.querySelectorAll("[data-view]")) {
    link.classList.toggle("active", link.dataset.view === name);
    if (link.dataset.view === name) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  // Las vistas que no se ven se vacian: varias comparten ids (#btn-prev-mes...) y, ocultas
  // pero vivas, un getElementById encontraba el boton de otra vista. Cada vista se pinta
  // entera al entrar, asi que no se pierde nada.
  for (const section of document.querySelectorAll(".view")) {
    section.classList.add("d-none");
    if (section.id !== `view-${name}`) section.innerHTML = "";
  }

  bootstrap.Offcanvas.getInstance(document.getElementById("mobile-nav"))?.hide();

  const section = document.getElementById(`view-${name}`);
  // La vista existe en el JS pero no en el HTML: es una copia vieja de index.html que
  // quedo en cache. Una sola recarga la trae nueva; la marca evita un bucle si no basta.
  if (!section) {
    if (!sessionStorage.getItem("recargado")) { sessionStorage.setItem("recargado", "1"); location.reload(); return; }
    document.querySelector("main .p-3").insertAdjacentHTML("afterbegin",
      `<div class="surface empty-state"><i class="bi bi-arrow-clockwise d-block fs-4 mb-2"></i>
         La app se actualizó. Ciérrala y vuelve a abrirla para cargar la versión nueva.</div>`);
    return;
  }
  sessionStorage.removeItem("recargado");
  section.classList.remove("d-none");
  // Cambiar de sub-seccion no borra la vista: el menu lateral de Ajustes no parpadea.
  if (!mismaVista) section.innerHTML = `<div class="empty-state"><i class="bi bi-hourglass"></i> Cargando…</div>`;
  try {
    await views[name].render(section, sub);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { mostrarAcceso(); return; }
    section.innerHTML = `<div class="surface empty-state">
        <i class="bi bi-exclamation-triangle d-block fs-4 mb-2"></i>No se pudo cargar esta sección.
        <div class="mt-1" style="font-size:.8125rem">${err.message}</div>
      </div>`;
  }
}

// ── Acceso ──────────────────────────────────────────────────────────────
const error = document.getElementById("auth-error");

function mostrarError(msg) {
  error.textContent = msg;
  error.classList.remove("d-none");
}

function limpiarError() {
  error.classList.add("d-none");
}

function paso2fa(activo) {
  document.getElementById("auth-credenciales").classList.toggle("d-none", activo);
  document.getElementById("auth-2fa").classList.toggle("d-none", !activo);
  if (activo) document.getElementById("in-codigo").focus();
  else document.getElementById("in-codigo").value = "";
}

for (const btn of document.querySelectorAll(".seg-btn")) {
  btn.onclick = () => {
    limpiarError();
    for (const b of document.querySelectorAll(".seg-btn")) b.classList.toggle("active", b === btn);
    document.getElementById("form-entrar").classList.toggle("d-none", btn.dataset.modo !== "entrar");
    document.getElementById("form-registro").classList.toggle("d-none", btn.dataset.modo !== "registro");
  };
}

document.getElementById("form-entrar").onsubmit = async (e) => {
  e.preventDefault();
  limpiarError();
  try {
    const r = await api.post("/auth/login", {
      username: document.getElementById("in-usuario").value,
      password: document.getElementById("in-password").value,
    });
    if (r.requiere2fa) paso2fa(true);
    else mostrarApp(r);
  } catch (err) {
    mostrarError(err instanceof ApiError && err.status === 401
      ? "Usuario o contraseña incorrectos."
      : "No se pudo iniciar sesión.");
  }
};

document.getElementById("form-registro").onsubmit = async (e) => {
  e.preventDefault();
  limpiarError();
  try {
    mostrarApp(await api.post("/auth/registro", {
      username: document.getElementById("re-usuario").value,
      password: document.getElementById("re-password").value,
      email: document.getElementById("re-email").value || null,
    }));
  } catch (err) {
    mostrarError(err.message);
  }
};

document.getElementById("form-2fa").onsubmit = async (e) => {
  e.preventDefault();
  limpiarError();
  try {
    mostrarApp(await api.post("/auth/login/2fa", { codigo: document.getElementById("in-codigo").value }));
  } catch (err) {
    mostrarError(err.message || "Código incorrecto.");
  }
};

document.getElementById("btn-cancelar-2fa").onclick = async () => {
  // La sesion a medias sigue viva hasta que caduca; cerrarla evita dejarla colgando.
  try { await api.post("/auth/logout"); } catch { /* la cookie pudo haber caducado sola */ }
  limpiarError();
  paso2fa(false);
};

for (const btn of document.querySelectorAll("[data-toggle-pass]")) {
  btn.onclick = () => {
    const input = document.getElementById(btn.dataset.togglePass);
    const visible = input.type === "text";
    input.type = visible ? "password" : "text";
    btn.querySelector("i").className = visible ? "bi bi-eye" : "bi bi-eye-slash";
  };
}

async function logout() {
  await api.post("/auth/logout");
  mostrarAcceso();
}
document.getElementById("btn-logout").onclick = logout;
document.getElementById("btn-logout-mobile").onclick = logout;

for (const link of document.querySelectorAll("[data-view]"))
  link.addEventListener("click", (e) => { e.preventDefault(); navigate(link.getAttribute("href").slice(1)); });

// Sidebar colapsable (solo escritorio): se recuerda entre visitas.
const sidebar = document.querySelector(".sidebar");
const btnColapsar = document.getElementById("btn-colapsar");
function colapsar(si) {
  sidebar.classList.toggle("collapsed", si);
  btnColapsar.setAttribute("aria-expanded", String(!si));
  btnColapsar.title = si ? "Expandir menú" : "Contraer menú";
  localStorage.setItem("sidebar", si ? "min" : "max");
}
colapsar(localStorage.getItem("sidebar") === "min");
btnColapsar.onclick = () => colapsar(!sidebar.classList.contains("collapsed"));

window.addEventListener("hashchange", () => navigate(location.hash.slice(1)));

boot();
