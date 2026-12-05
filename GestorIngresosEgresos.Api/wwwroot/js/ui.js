// Helpers de UI compartidos entre vistas: formateo, escape y toasts.
export function money(n) {
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "USD" }).format(n ?? 0);
}

// Fecha local, no UTC: toISOString() en Ecuador (UTC-5) despues de las 19:00 ya da mañana.
// Las fechas de la API llegan sin zona ("2026-11-28T00:00:00") y JS las lee como locales.
export function dateInputValue(d) {
  const date = d ? new Date(d) : new Date();
  const dos = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${dos(date.getMonth() + 1)}-${dos(date.getDate())}`;
}

export function fechaCorta(iso) {
  return new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

// Las descripciones las escribe el usuario y se inyectan con innerHTML: escapar
// evita que un "<img onerror=...>" en una descripcion se ejecute al renderizar.
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function toast(message, variant = "success") {
  const icon = { success: "bi-check-circle", danger: "bi-exclamation-circle", warning: "bi-exclamation-triangle" }[variant];
  const color = { success: "var(--app-pos)", danger: "var(--app-neg)", warning: "#d9a406" }[variant];

  const el = document.createElement("div");
  el.className = "toast align-items-center border-0 surface";
  el.setAttribute("role", "alert");
  el.innerHTML = `<div class="d-flex align-items-center">
      <div class="toast-body d-flex align-items-center gap-2" style="font-size:.8125rem">
        <i class="bi ${icon}" style="color:${color}"></i><span>${esc(message)}</span>
      </div>
      <button type="button" class="btn-close btn-close-sm me-2 m-auto" data-bs-dismiss="toast"></button>
    </div>`;
  document.getElementById("toast-container").appendChild(el);

  const t = new bootstrap.Toast(el, { delay: 4000 });
  t.show();
  el.addEventListener("hidden.bs.toast", () => el.remove());
}

export function confirmar(mensaje) {
  return window.confirm(mensaje);
}

export const ESTADO_LABEL = { OK: "En curso", ALERTA: "Mitad", CRITICO: "Por agotarse", EXCEDIDO: "Agotado" };

// Pie de paginacion para una respuesta paginada del servidor: { items, total, numero, tamano, paginas }.
// "clave" distingue varias tablas paginadas en la misma vista.
export function paginacionHtml(p, clave) {
  if (!p || p.total <= p.tamano) return "";
  const desde = (p.numero - 1) * p.tamano;
  return `
    <div class="d-flex justify-content-between align-items-center gap-2 p-3 flex-wrap" style="border-top:1px solid var(--app-border)">
      <span class="text-muted-app numeric" style="font-size:.8125rem">${desde + 1}–${desde + p.items.length} de ${p.total}</span>
      <div class="d-flex align-items-center gap-1">
        <button class="btn btn-icon" data-pag="${clave}" data-dir="-1" ${p.numero <= 1 ? "disabled" : ""} title="Anterior" aria-label="Página anterior"><i class="bi bi-chevron-left"></i></button>
        <span class="numeric px-2" style="font-size:.8125rem">${p.numero} / ${p.paginas}</span>
        <button class="btn btn-icon" data-pag="${clave}" data-dir="1" ${p.numero >= p.paginas ? "disabled" : ""} title="Siguiente" aria-label="Página siguiente"><i class="bi bi-chevron-right"></i></button>
      </div>
    </div>`;
}

export function alPaginar(root, fn) {
  for (const b of root.querySelectorAll("[data-pag]"))
    b.onclick = () => fn(b.dataset.pag, Number(b.dataset.dir));
}
