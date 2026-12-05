// Un solo modal Bootstrap reutilizado por todas las vistas para formularios de alta/edicion.
let instance = null;

export function openModal(title, bodyHtml) {
  document.getElementById("app-modal-title").textContent = title;
  document.getElementById("app-modal-body").innerHTML = bodyHtml;
  instance ??= new bootstrap.Modal(document.getElementById("app-modal"));
  instance.show();
  return document.getElementById("app-modal-body");
}

export function closeModal() {
  instance?.hide();
}

// Conecta el boton #f-guardar del modal. Se bloquea mientras guarda (un doble toque en
// el movil registraba el mismo egreso dos veces) y Enter en un campo tambien guarda.
export function alGuardar(body, accion) {
  const btn = body.querySelector("#f-guardar");
  const correr = async (e) => {
    e?.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    try { await accion(); } finally {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
    }
  };
  btn.onclick = correr;
  body.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.matches("input:not([type=checkbox]):not([type=file])")) correr(e);
  };
}
