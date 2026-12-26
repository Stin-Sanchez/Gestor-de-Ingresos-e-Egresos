// Codigo del nodo "Gestor" del workflow docs/n8n/gestor-whatsapp.json.
// Se mantiene aqui para leerlo, probarlo (node gestor.test.mjs gestor.js, requiere luxon)
// y versionarlo; el comando del README lo mete en gestor-whatsapp.json.
// Un solo nodo atiende los tres disparadores para compartir config y memoria.

// ── Configuracion ─────────────────────────────────────────────────────────
const API = 'http://gestor-api:8080/api';
const API_KEY = 'PEGA_AQUI_N8N_API_KEY';          // el mismo valor que N8N_API_KEY del .env
const EVO = 'http://gestor-evolution:8080';
const EVO_KEY = 'PEGA_AQUI_EVOLUTION_API_KEY';    // EVOLUTION_API_KEY del .env
const INSTANCIA = 'gestor';                       // nombre de la instancia creada en el manager
const MI_NUMERO = '51999999999';                  // tu numero, con codigo de pais, sin +
const GROQ_API_KEY = 'PEGA_AQUI_GROQ_API_KEY';    // opcional: API key de Groq (gsk_...); si falta, usa reglas
const GROQ_MODEL = 'openai/gpt-oss-20b';
const MARGEN_RITMO = 15;        // puntos de % por encima del avance del mes antes de regañar
const CATEGORIA_SERVICIOS = 'Servicios basicos';
const DIA_AVISO_SERVICIOS = 5;  // desde este dia del periodo avisa servicios aun en 0
const PENDIENTE_TTL_MS = 30 * 60 * 1000;

// ── Utilidades ────────────────────────────────────────────────────────────
const helpers = this.helpers;
const memoria = $getWorkflowStaticData('global');
const plata = n => '$' + Number(n).toFixed(2);
const normal = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const groqHabilitado = () => Boolean(GROQ_API_KEY && !GROQ_API_KEY.startsWith('PEGA_AQUI'));
const STOPWORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'por', 'para', 'mes',
  'gasto', 'gaste', 'total', 'pago', 'una', 'uno', 'unos',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]);
const palabrasClave = s => normal(s).split(/[\s/().]+/).filter(w => w.length >= 3 && !STOPWORDS.has(w));
const textoAyuda = () =>
  'Esto entiendo:\n' +
  '• *+500 sueldo* → anoto lo que te entró\n' +
  '• *4 taxi*, *20 mano de obra #hogar* o *infraestructura 10.15$* → anoto el egreso\n' +
  '• *saldo* → cuánto entró, gastaste y te queda\n' +
  '• *sobres* → cómo vas en cada sobre\n' +
  '• *borrar* o *cambiar a Hogar* → corrige lo último anotado\n' +
  'Agrega el mes para ver otro periodo: *saldo noviembre*.';

async function api(method, path, body) {
  const r = await helpers.httpRequest({
    method, url: API + path, body, json: true,
    headers: { 'X-Api-Key': API_KEY },
    returnFullResponse: true, ignoreHttpStatusErrors: true,
  });
  if (r.statusCode >= 400) {
    const err = new Error(r.body?.error || `La API respondio ${r.statusCode} en ${path}`);
    err.status = r.statusCode;
    throw err;
  }
  return r.body;
}

async function enviar(text) {
  await helpers.httpRequest({
    method: 'POST', url: `${EVO}/message/sendText/${INSTANCIA}`, json: true,
    headers: { apikey: EVO_KEY }, body: { number: MI_NUMERO, text },
  });
}

async function sobresActuales() {
  const periodo = await api('GET', '/periodos/actual');
  return { periodo, sobres: await api('GET', `/periodos/${periodo.id}/sobres`) };
}

const estado = s => `${s.porcentajeMostrado}% usado, te quedan ${plata(s.disponible)}`;
const suma = (lista, f) => lista.reduce((t, x) => t + f(x), 0);

// '' = el periodo vigente; si no, el mas reciente cuyo nombre empiece asi ("noviembre").
async function periodoPedido(texto) {
  if (!texto) return api('GET', '/periodos/actual');
  return (await api('GET', '/periodos'))
    .sort((a, b) => b.fechaInicio.localeCompare(a.fechaInicio))
    .find(p => normal(p.nombre).startsWith(normal(texto)));
}

async function textoSobres(periodo) {
  const sobres = await api('GET', `/periodos/${periodo.id}/sobres`);
  return sobres.length
    ? `📊 *Sobres — ${periodo.nombre}*\n` + sobres.map(s => `• ${s.titulo}: ${estado(s)}`).join('\n')
    : `${periodo.nombre} no tiene sobres. Reparte el sueldo desde la app.`;
}

// Mismo saldo que la web (inicial + ingresos - egresos; un sobre cuenta entero al crearlo),
// pero separando lo gastado de verdad de lo que sigue guardado en sobres.
async function textoSaldo(periodo) {
  const [ingresos, gastos, sobres] = await Promise.all([
    api('GET', `/periodos/${periodo.id}/ingresos`),
    api('GET', `/periodos/${periodo.id}/gastos`),
    api('GET', `/periodos/${periodo.id}/sobres`),
  ]);
  const entro = suma(ingresos, i => i.monto);
  const inicial = periodo.saldoInicial ?? 0;
  const sinRepartir = inicial + entro - suma(gastos, g => g.monto);
  const enSobres = suma(sobres, s => Math.max(s.disponible, 0));

  const porCategoria = {};
  const anotar = (cat, monto) => { if (monto > 0) porCategoria[cat || 'Sin categoría'] = (porCategoria[cat || 'Sin categoría'] ?? 0) + monto; };
  gastos.filter(g => !g.esSobre).forEach(g => anotar(g.categoriaNombre, g.monto));
  sobres.forEach(s => anotar(s.categoriaNombre, s.gastado));
  const gastado = suma(Object.values(porCategoria), m => m);

  const desglose = Object.entries(porCategoria).sort((a, b) => b[1] - a[1])
    .map(([cat, m]) => `• ${cat}: ${plata(m)} (${Math.round(m / gastado * 100)}%)`).join('\n');

  return `💰 *${periodo.nombre}*${periodo.estado === 'CERRADO' ? ' (cerrado)' : ''}\n` +
    (inicial ? `Saldo inicial: ${plata(inicial)}\n` : '') +
    `Entró: ${plata(entro)}\n` +
    `Gastado de verdad: ${plata(gastado)}\n` +
    `Guardado en sobres sin usar: ${plata(enSobres)}\n` +
    `Sin repartir: ${plata(sinRepartir)}\n` +
    `👉 *Te queda: ${plata(enSobres + sinRepartir)}*` +
    (desglose ? `\n\n*¿En qué se fue?*\n${desglose}` : '');
}

// ── Opciones, memoria pendiente y correcciones ────────────────────────────
const opSobre = s => ({ clase: 'sobre', id: s.gastoId, nombre: s.titulo, label: `Sobre ${s.titulo}`, sobre: s });
const opCat = c => ({ clase: 'categoria', id: c.id, nombre: c.nombre, label: c.nombre, cat: c });

function deduplicarOpciones(lista) {
  const vistas = new Set();
  return lista.filter(o => {
    const k = `${o.clase}:${o.id}`;
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
}

function pendientesVigentes() {
  const ahora = $now.toMillis();
  memoria.pendientes = (memoria.pendientes ?? []).filter(p => p.expira > ahora).slice(0, 10);
  return memoria.pendientes;
}

function formatoPendiente(p) {
  const lines = p.opciones.map((o, i) => `${i + 1}. ${o.label}${i === 0 && p.recomendado ? ' *(recomendado)*' : ''}`);
  return `🤔 ¿Dónde meto *${plata(p.monto)} (${p.descripcion})*?\n` +
    lines.join('\n') +
    `\nResponde *sí* (para 1), el número (*2*), *no*, o dime otro nombre (ej. *#hogar*).`;
}

async function pedirConfirmacion(monto, descripcion, opciones, recomendado = false) {
  const limpias = deduplicarOpciones(opciones).slice(0, 4);
  const item = { monto, descripcion, opciones: limpias, recomendado, expira: $now.toMillis() + PENDIENTE_TTL_MS };
  const cola = pendientesVigentes();
  cola.push(item);
  memoria.pendientes = cola;
  // Si ya habia uno esperando en cola, avisamos breve para no mezclar hilos; si es el primero, preguntamos directo.
  if (cola.length === 1) await enviar(formatoPendiente(item));
  else await enviar(`⏳ Guardado en cola: *${plata(monto)} (${descripcion})*. Responde primero al anterior:\n\n` + formatoPendiente(cola[0]));
  return 'sin destino';
}

function extraerMonto(texto) {
  // Monto al inicio ("50 tacos", "$12.5 pasaje") o al final ("Gasto total de infraestructura 10.15$")
  let m = texto.match(/^(?:\$|usd)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\$|usd)?\s+(.+)$/i);
  if (m) return { monto: Number(m[1].replace(',', '.')), resto: m[2].trim() };
  m = texto.match(/^(.+?)\s+(?:\$|usd)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\$|usd)?$/i);
  if (m && /[a-zA-ZÀ-ÿ#]/.test(m[1])) return { monto: Number(m[2].replace(',', '.')), resto: m[1].trim() };
  return null;
}

function buscarCoincidencias(texto, sobres, categorias, incluirContains = false) {
  const q = normal(texto).replace(/^sobre\s+/, '').replace(/^#/, '');
  if (!q) return [];
  const exactos = [
    ...sobres.filter(s => normal(s.titulo) === q).map(opSobre),
    ...categorias.filter(c => normal(c.nombre) === q).map(opCat),
  ];
  if (exactos.length) return deduplicarOpciones(exactos);
  const prefijos = [
    ...sobres.filter(s => normal(s.titulo).split(/[\s/]+/).some(w => w.startsWith(q)) || normal(s.titulo).startsWith(q)).map(opSobre),
    ...categorias.filter(c => normal(c.nombre).startsWith(q)).map(opCat),
  ];
  if (prefijos.length || !incluirContains) return deduplicarOpciones(prefijos);
  return deduplicarOpciones([
    ...sobres.filter(s => normal(s.titulo).includes(q)).map(opSobre),
    ...categorias.filter(c => normal(c.nombre).includes(q)).map(opCat),
  ]);
}

// Coincidencia segura para texto libre (sin #tag):
// - Un sobre solo entra automatico si es de 1 palabra clave ("agua"), si coinciden >=2 palabras
//   del titulo ("comida rufo"), o si coincide una palabra distintiva que no es el primer vocablo generico.
// - Evita que "5 comida china" caiga en el sobre "Comida de Rufo mes de diciembre".
function sobreCoincideSinTag(sobre, palabrasDesc) {
  const palabrasSobre = palabrasClave(sobre.titulo);
  if (!palabrasSobre.length || !palabrasDesc.length) return false;
  const hitIndices = palabrasSobre
    .map((w, idx) => (palabrasDesc.some(d => w.startsWith(d) || d.startsWith(w)) ? idx : -1))
    .filter(idx => idx !== -1);
  if (palabrasSobre.length === 1) return hitIndices.length === 1;
  return hitIndices.length >= 2 || hitIndices.some(idx => idx > 0 && palabrasSobre[idx].length >= 4);
}

function resolverNombreExacto(nombre, sobres, categorias) {
  const m = buscarCoincidencias(nombre || '', sobres, categorias, false);
  return m.length === 1 ? m[0] : null;
}

function construirOpcionesFallback(sobres, categorias, preferidas = []) {
  const base = [...preferidas, ...categorias.map(opCat), ...sobres.map(opSobre)];
  return deduplicarOpciones(base).slice(0, 3);
}

async function registrarOpcion(periodo, op, monto, descripcion, original, conTip = false) {
  const resTexto = op.clase === 'sobre'
    ? await consumo(op.sobre, monto, descripcion || op.nombre)
    : await egreso(periodo, op.cat, monto, descripcion || op.nombre, original);
  if (!conTip) return resTexto;
  const alternativa = op.clase === 'sobre' ? 'Alimentación' : 'Hogar';
  return `${resTexto}\n💡 Si era otro lado: *cambiar a ${alternativa}* o *borrar*.`;
}

async function borrarUltimo() {
  const u = memoria.ultimo;
  if (!u) {
    await enviar('No tengo ningún movimiento reciente para borrar.');
    return 'sin destino';
  }
  const ruta = u.clase === 'consumo' ? `/consumos/${u.id}`
    : u.clase === 'ingreso' ? `/ingresos/${u.id}`
    : `/gastos/${u.id}`;
  await api('DELETE', ruta);
  memoria.ultimo = null;
  await enviar(`🗑️ Borrado: *${plata(u.monto)}* (${u.descripcion}${u.destinoNombre ? ` — ${u.destinoNombre}` : ''}).`);
  return 'borrado';
}

async function cambiarUltimo(destinoTexto, periodo, sobres, categorias) {
  const u = memoria.ultimo;
  if (!u) {
    await enviar('No tengo ningún movimiento reciente para cambiar.');
    return 'sin destino';
  }
  if (u.clase === 'ingreso') {
    await enviar('Los ingresos no tienen categoría; si te equivocaste usa *borrar* y vuelve a anotarlo.');
    return 'sin destino';
  }
  const matches = buscarCoincidencias(destinoTexto, sobres, categorias, true);
  if (matches.length !== 1) {
    const sugeridas = matches.length ? matches : construirOpcionesFallback(sobres, categorias);
    await enviar(`No quedó claro a qué destino cambiarlo. Prueba con *cambiar a <nombre>*:\n` +
      sugeridas.slice(0, 4).map(o => `• ${o.label}`).join('\n'));
    return 'sin destino';
  }
  const rutaBorrar = u.clase === 'consumo' ? `/consumos/${u.id}` : `/gastos/${u.id}`;
  await api('DELETE', rutaBorrar);
  memoria.ultimo = null;
  return registrar(() => registrarOpcion(periodo, matches[0], u.monto, u.descripcion, `${u.monto} ${u.descripcion}`, false));
}

async function resolverPendiente(texto, periodo, sobres, categorias) {
  const cola = pendientesVigentes();
  if (!cola.length) return null;
  const norm = normal(texto).replace(/[¡!¿?.]/g, '');
  const actual = cola[0];

  if (/^(no|cancelar|omitir|saltar)$/.test(norm)) {
    cola.shift();
    memoria.pendientes = cola;
    await enviar(cola.length ? `Cancelado.\n\n${formatoPendiente(cola[0])}` : 'Cancelado.');
    return 'cancelado';
  }

  let elegida = null;
  if (/^(si|ok|dale|va|confirmo|claro)$/.test(norm)) {
    elegida = actual.opciones[0];
  } else if (/^\d+$/.test(norm)) {
    const idx = Number(norm) - 1;
    if (idx >= 0 && idx < actual.opciones.length) elegida = actual.opciones[idx];
  } else if (!extraerMonto(texto) && !/^(saldo|resumen|como voy|sobres|borrar|deshacer)\b/.test(norm)) {
    // Permite responder directamente con "#hogar" o "hogar" al pendiente actual.
    const tagMatch = norm.match(/^#?([a-z0-9]+)/);
    if (tagMatch) {
      const m = buscarCoincidencias(tagMatch[1], sobres, categorias, false);
      if (m.length === 1) elegida = m[0];
    }
  }

  if (!elegida) return null;

  cola.shift();
  memoria.pendientes = cola;
  const estadoReg = await registrar(() => registrarOpcion(periodo, elegida, actual.monto, actual.descripcion, `${actual.monto} ${actual.descripcion}`, false));
  if (cola.length) await enviar(formatoPendiente(cola[0]));
  return estadoReg;
}

// ── Clasificacion con Groq (opcional) y fallback por reglas ───────────────
async function historialReciente(sobres, categorias) {
  const ejemplos = [];
  const vistos = new Set();
  const recientes = (await api('GET', '/periodos'))
    .sort((a, b) => b.fechaInicio.localeCompare(a.fechaInicio)).slice(0, 2);
  for (const p of recientes) {
    for (const g of await api('GET', `/periodos/${p.id}/gastos`)) {
      if (g.esSobre || g.esAbono || !g.categoriaId || !g.descripcion) continue;
      const cat = categorias.find(c => c.id === g.categoriaId)?.nombre;
      const k = normal(g.descripcion);
      if (cat && !vistos.has(k)) { vistos.add(k); ejemplos.push(`${g.descripcion} -> ${cat}`); }
      if (ejemplos.length >= 12) return ejemplos;
    }
  }
  sobres.forEach(s => ejemplos.push(`(sobre) ${s.titulo} [${s.categoriaNombre}]`));
  return ejemplos.slice(0, 15);
}

async function clasificarConGroq(texto, sobres, categorias, ejemplos) {
  if (!groqHabilitado()) return null;
  const prompt =
    'Eres el clasificador de un gestor financiero personal en WhatsApp.\n' +
    'Analiza el mensaje del usuario y devuelve SOLO JSON valido con este formato:\n' +
    '{"tipo":"egreso|consumo|ingreso|consulta|desconocido","monto":0,"descripcion":"","destino":"","confianza":"alta|media|baja","alternativas":[]}\n\n' +
    'Reglas:\n' +
    '- Categorias validas: ' + categorias.map(c => c.nombre).join(', ') + '\n' +
    '- Sobres activos (presupuestos especificos): ' + (sobres.length ? sobres.map(s => `${s.titulo} (cat ${s.categoriaNombre}, disp $${s.disponible})`).join('; ') : 'ninguno') + '\n' +
    (ejemplos.length ? '- Costumbres recientes del usuario: ' + ejemplos.join(' | ') + '\n' : '') +
    '- Usa "consumo" SOLO si el gasto pertenece claramente a un sobre especifico (ej. comida de mascota en sobre de mascota, pasajes en sobre de transporte). Si no, usa "egreso" con la categoria mas logica.\n' +
    '- "destino" y "alternativas" deben usar nombres EXACTOS de las listas de arriba.\n' +
    '- Pon "confianza":"alta" cuando el destino sea claro (ej. "53 Escritorio"->Hogar, "10.15$ infraestructura"->Infraestructura, "20 Ventilador"->Hogar). Pon "media" o "baja" si hay ambiguedad real y da 2-3 "alternativas".\n' +
    '- Si el texto es un numero suelto sin concepto (ej. "9171") o no se entiende si es gasto/ingreso/consulta, devuelve "tipo":"desconocido".';

  try {
    const r = await helpers.httpRequest({
      method: 'POST',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      json: true,
      timeout: 8000,
      returnFullResponse: true,
      ignoreHttpStatusErrors: true,
      headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: {
        model: GROQ_MODEL,
        temperature: 0,
        ...(GROQ_MODEL.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: prompt }, { role: 'user', content: texto }],
      },
    });
    if (r.statusCode >= 400) return null;
    const raw = r.body?.choices?.[0]?.message?.content;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// ── 1. Mensaje entrante: registrar un gasto o responder una consulta ───────
async function mensajeEntrante(body) {
  const d = body?.data;
  if (body?.event !== 'messages.upsert' || !d || d.key?.fromMe) return 'ignorado';

  // WhatsApp a veces manda el remitente como @lid y el numero real en otro campo.
  const jid = [d.key.remoteJid, d.key.remoteJidAlt, d.key.senderPn]
    .find(j => j?.endsWith('@s.whatsapp.net'));
  if (jid?.split('@')[0] !== MI_NUMERO) return 'ignorado';   // solo yo le hablo al bot

  const texto = (d.message?.conversation || d.message?.extendedTextMessage?.text || '').trim();
  if (!texto) return 'ignorado';

  const norm = normal(texto).replace(/[?¿!.]/g, '').trim();

  // Consultas rapidas: "saldo", "sobres", "cuanto me queda", con mes opcional ("saldo noviembre").
  const consulta = norm.match(/^(saldo|resumen|como voy|sobres)\s*(.*)$/);
  const consultaNatural = !consulta && norm.match(/^(?:cuanto|como|que)\s+(?:plata\s+|dinero\s+)?(?:me\s+)?(?:queda|tengo|llevo|gaste|disponible|saldo|hay)(?:\s+(?:este\s+mes|hoy|actual))?(?:\s+(?:en|de)\s+(.+))?$/);
  if (consulta || consultaNatural) {
    const mesPedido = (consulta ? consulta[2] : consultaNatural[1]) ?? '';
    const periodo = await periodoPedido(mesPedido.trim());
    if (!periodo) {
      await enviar(`No encuentro el periodo "${mesPedido.trim()}". Prueba con el mes, ej: *saldo noviembre*.`);
      return 'sin periodo';
    }
    const esSobres = consulta?.[1] === 'sobres';
    await enviar(esSobres ? await textoSobres(periodo) : await textoSaldo(periodo));
    return esSobres ? 'sobres' : 'saldo';
  }

  // "+500 sueldo", "+$80,50 extra": registrar lo que entro, sin salir del chat.
  const ing = texto.match(/^\+\s*(?:\$|usd)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\$|usd)?\s*(.*)$/i);
  if (ing) return registrar(() => ingreso(Number(ing[1].replace(',', '.')), ing[2].trim()));

  const periodo = await api('GET', '/periodos/actual');
  const [sobres, categorias] = await Promise.all([
    api('GET', `/periodos/${periodo.id}/sobres`), api('GET', '/categorias')]);

  // Correcciones sobre el ultimo movimiento ("borrar", "cambiar a Hogar").
  if (/^(borrar|deshacer|anular|eliminar)$/.test(norm)) return borrarUltimo();
  const cambio = texto.match(/^(?:cambiar|mover|era|no[,\s]+(?:va\s+)?en)\s+(?:a\s+|en\s+)?(.+)$/i);
  if (cambio) return cambiarUltimo(cambio[1].trim(), periodo, sobres, categorias);

  // Respuesta a una pregunta pendiente ("si", "2", "no", "#hogar").
  const respPend = await resolverPendiente(texto, periodo, sobres, categorias);
  if (respPend) return respPend;

  const extraido = extraerMonto(texto);
  const tag = extraido ? normal((extraido.resto.match(/#(\S+)/) || [])[1] || '') : '';
  const descripcion = extraido ? extraido.resto.replace(/#\S+/g, '').trim() : texto;

  // Si trae #tag explicito, respeta el #tag sin gastar llamada a IA.
  if (extraido && tag) {
    const porTag = buscarCoincidencias(tag, sobres, categorias, false);
    if (porTag.length === 1)
      return registrar(() => registrarOpcion(periodo, porTag[0], extraido.monto, descripcion || porTag[0].nombre, texto, false));
    const opciones = porTag.length ? porTag : construirOpcionesFallback(sobres, categorias);
    return pedirConfirmacion(extraido.monto, descripcion || tag, opciones, false);
  }

  // Modo hibrido con Groq (si hay API key).
  if (groqHabilitado()) {
    const ejemplos = await historialReciente(sobres, categorias);
    const ia = await clasificarConGroq(texto, sobres, categorias, ejemplos);
    if (ia) {
      if (ia.tipo === 'consulta') {
        await enviar(await textoSaldo(periodo));
        return 'saldo';
      }
      if (ia.tipo === 'desconocido' || !ia.monto || Number(ia.monto) <= 0) {
        await enviar(`No entendí *"${texto}"*. Mándame monto y concepto (ej: *20 ventilador* o *+500 sueldo*).`);
        return 'ayuda';
      }
      const montoIa = Number(ia.monto);
      const descIa = (ia.descripcion || descripcion || '').trim() || 'Gasto';
      if (ia.tipo === 'ingreso') return registrar(() => ingreso(montoIa, descIa));
      const principal = resolverNombreExacto(ia.destino, sobres, categorias);
      const alts = (ia.alternativas ?? []).map(a => resolverNombreExacto(a, sobres, categorias)).filter(Boolean);
      if (principal && ia.confianza === 'alta') {
        return registrar(() => registrarOpcion(periodo, principal, montoIa, descIa, texto, true));
      }
      const opciones = construirOpcionesFallback(sobres, categorias, [principal, ...alts].filter(Boolean));
      return pedirConfirmacion(montoIa, descIa, opciones, Boolean(principal));
    }
  }

  // Reglas deterministicas (tambien sirven de fallback si Groq falla o no esta configurado).
  if (!extraido) {
    if (/^\d+(?:[.,]\d{1,2})?$/.test(texto)) {
      await enviar(`Me mandaste solo el número *"${texto}"*. Dime qué fue (ej: *${texto} ventilador* o *+500 sueldo*).`);
    } else {
      await enviar(textoAyuda());
    }
    return 'ayuda';
  }

  const monto = extraido.monto;
  const palabras = palabrasClave(descripcion);
  const enSobre = sobres.filter(s => sobreCoincideSinTag(s, palabras));
  if (enSobre.length === 1)
    return registrar(() => registrarOpcion(periodo, opSobre(enSobre[0]), monto, descripcion || enSobre[0].titulo, texto, false));

  let cats = enSobre.length ? [] : categorias.filter(c => palabras.some(p => normal(c.nombre).startsWith(p)));
  if (!cats.length && !enSobre.length) {
    const aprendida = await categoriaAprendida(descripcion, categorias);
    if (aprendida) cats = [aprendida];
  }
  if (cats.length === 1)
    return registrar(() => registrarOpcion(periodo, opCat(cats[0]), monto, descripcion || cats[0].nombre, texto, false));

  const sugerencias = [
    ...(enSobre.length ? enSobre.map(opSobre) : []),
    ...(cats.length ? cats.map(opCat) : []),
  ];
  return pedirConfirmacion(monto, descripcion, construirOpcionesFallback(sobres, categorias, sugerencias), false);
}

// Busca en los ultimos 3 periodos un egreso con una palabra en comun y copia su categoria.
async function categoriaAprendida(descripcion, categorias) {
  const palabras = normal(descripcion).split(/\s+/).filter(p => p.length >= 4 && !STOPWORDS.has(p));
  if (!palabras.length) return null;
  const recientes = (await api('GET', '/periodos'))
    .sort((a, b) => b.fechaInicio.localeCompare(a.fechaInicio)).slice(0, 3);
  for (const p of recientes) {
    for (const g of await api('GET', `/periodos/${p.id}/gastos`)) {
      if (g.esSobre || g.esAbono || !g.categoriaId) continue;
      if (normal(g.descripcion).split(/\s+/).some(w => palabras.includes(w)))
        return categorias.find(c => c.id === g.categoriaId) ?? null;
    }
  }
  return null;
}

// 400/409 = la API lo bloqueo (se pasa del sobre, no hay saldo, periodo cerrado...):
// su mensaje ya lo explica. Antes solo se atrapaba el 400 y un 409 tumbaba el workflow.
async function registrar(accion) {
  try {
    await enviar(await accion());
    return 'registrado';
  } catch (e) {
    if (![400, 409].includes(e.status)) throw e;
    await enviar(e.texto ?? `🙈 Uy, no pude anotarlo: ${e.message}`);
    return 'bloqueado';
  }
}

async function consumo(sobre, monto, descripcion) {
  const r = await api('POST', `/gastos/${sobre.gastoId}/consumos`,
    { monto, fecha: $now.toISODate(), descripcion });
  (memoria.avisados ??= []).push(r.consumo.id);   // el poller no lo vuelve a anunciar
  memoria.ultimo = { clase: 'consumo', id: r.consumo.id, monto, descripcion, destinoNombre: sobre.titulo };
  const s = await api('GET', `/gastos/${sobre.gastoId}/resumen`);
  return `✅ Anotado ${plata(monto)} en el sobre *${s.titulo}* (${descripcion}).\n${estado(s)}.` +
    (r.aviso ? `\n⚠️ ${r.aviso}` : '');
}

// Misma regla que la API y la web: no se gasta lo que no ha entrado. Se revisa antes de
// mandar el egreso para responder con el dato util (cuanto te queda); si dos mensajes
// llegaran a la vez, la API igual tiene la ultima palabra.
// (Los consumos de un sobre no pasan por aqui: el sobre ya se desconto entero al crearlo.)
async function disponibleDe(periodo) {
  const r = await api('GET', `/periodos/${periodo.id}/resumen`);
  return (periodo.saldoInicial ?? 0) + r.totalIngresos - r.totalGastos;
}

// Que paso, cuanto hay y el siguiente paso, sin salir del chat.
function sinFondos(monto, disponible, original) {
  const e = new Error('Sin saldo disponible.');
  e.status = 409;
  e.texto = disponible <= 0
    ? `🙈 Uy, todavía no te ha entrado nada este mes, así que no tengo de dónde sacar *${plata(monto)}*.\n\n` +
      `👉 Primero dime cuánto te entró, por ejemplo:\n*+500 sueldo*\n\n` +
      `Y luego me vuelves a mandar *${original}* 😉`
    : `🙈 Uy, *${plata(monto)}* es más de lo que te queda.\n` +
      `Te quedan *${plata(disponible)}* sin repartir este mes (te faltan ${plata(monto - disponible)}).\n\n` +
      `👉 Puedes:\n• Anotar lo que te entró: *+${Math.ceil(monto - disponible)} extra*\n• O mandarme un monto menor`;
  return e;
}

async function ingreso(monto, descripcion) {
  const periodo = await api('GET', '/periodos/actual');
  const d = normal(descripcion);
  const tipo = /sueldo|quincena|salario|pago/.test(d) ? 'SUELDO' : /extra|bono/.test(d) ? 'EXTRA' : 'OTRO';
  const creado = await api('POST', `/periodos/${periodo.id}/ingresos`,
    { monto, fecha: $now.toISODate(), descripcion: descripcion || 'Ingreso', tipo });
  if (creado?.id) memoria.ultimo = { clase: 'ingreso', id: creado.id, periodoId: periodo.id, monto, descripcion: descripcion || 'Ingreso', destinoNombre: tipo };
  return `💰 Anotado: te entraron *${plata(monto)}*${descripcion ? ` (${descripcion})` : ''}.\n` +
    `Ahora tienes *${plata(await disponibleDe(periodo))}* sin repartir este mes.`;
}

async function egreso(periodo, cat, monto, descripcion, original) {
  const disponible = await disponibleDe(periodo);
  if (monto > disponible) throw sinFondos(monto, disponible, original);
  const creado = await api('POST', `/periodos/${periodo.id}/gastos`,
    { monto, fecha: $now.toISODate(), descripcion, categoriaId: cat.id, esSobre: false });
  if (creado?.id) memoria.ultimo = { clase: 'egreso', id: creado.id, periodoId: periodo.id, monto, descripcion, destinoNombre: cat.nombre };
  const gastos = await api('GET', `/periodos/${periodo.id}/gastos`);
  const llevas = suma(gastos.filter(g => !g.esSobre && g.categoriaId === cat.id), g => g.monto);
  return `✅ Anotado ${plata(monto)} en *${cat.nombre}* (${descripcion}).\nEste mes llevas ${plata(llevas)} en ${cat.nombre}. ` +
    `Te quedan ${plata(disponible - monto)} sin repartir.`;
}

// ── 2. Cada 5 minutos: avisar consumos registrados desde la web ────────────
async function avisarConsumosNuevos() {
  const { sobres } = await sobresActuales();
  const nuevos = [];
  let maxId = memoria.ultimoConsumo ?? 0;
  for (const s of sobres) {
    for (const c of await api('GET', `/gastos/${s.gastoId}/consumos`)) {
      if (c.id > maxId) maxId = c.id;
      if (c.id > (memoria.ultimoConsumo ?? Infinity) && !(memoria.avisados ?? []).includes(c.id))
        nuevos.push({ c, s });
    }
  }
  // Primera corrida: solo aprende hasta donde va, no anuncia el historial entero.
  memoria.ultimoConsumo = maxId;
  memoria.avisados = (memoria.avisados ?? []).filter(id => id > maxId);

  for (const { c, s } of nuevos)
    await enviar(`💸 Gastaste ${plata(c.monto)} en *${s.titulo}* (${c.descripcion}).\n${estado(s)}.` +
      (s.porcentajeMostrado >= 80 ? '\n⚠️ Ojo, ya casi lo vacías.' : ''));
  return `${nuevos.length} avisos`;
}

// ── 3. Diario: ritmo de gasto y servicios sin pagar ────────────────────────
async function resumenDiario() {
  const { periodo, sobres } = await sobresActuales();
  const inicio = DateTime.fromISO(periodo.fechaInicio).startOf('day');
  const fin = DateTime.fromISO(periodo.fechaFin).startOf('day');
  const hoy = $now.startOf('day');
  const diasTotales = fin.diff(inicio, 'days').days + 1;
  const diaDelPeriodo = hoy.diff(inicio, 'days').days + 1;
  const diasRestantes = diasTotales - diaDelPeriodo;
  const avance = Math.round(diaDelPeriodo / diasTotales * 100);

  const avisos = [];
  for (const s of sobres) {
    if (s.limite <= 0) continue;
    if (s.categoriaNombre === CATEGORIA_SERVICIOS) {
      if (s.gastado === 0 && diaDelPeriodo >= DIA_AVISO_SERVICIOS)
        avisos.push(`💧 Bro, aún no has pagado *${s.titulo}* (${plata(s.limite)}).`);
    } else if (s.disponible > 0 && s.porcentaje > avance + MARGEN_RITMO) {
      avisos.push(`🔥 Bro, en *${s.titulo}* llevas ${s.porcentajeMostrado}% y apenas va el ${avance}% del mes. ` +
        `Te quedan ${plata(s.disponible)} para ${diasRestantes} días.`);
    }
  }
  if (avisos.length) await enviar(`☀️ *Cómo vas — ${periodo.nombre}*\n\n` + avisos.join('\n\n'));
  return `${avisos.length} avisos`;
}

// ── Despacho ──────────────────────────────────────────────────────────────
let resultado;
if ($('WhatsApp entrante').isExecuted) resultado = await mensajeEntrante($input.first().json.body);
else if ($('Diario 9am').isExecuted) resultado = await resumenDiario();
else resultado = await avisarConsumosNuevos();
return [{ json: { resultado } }];
