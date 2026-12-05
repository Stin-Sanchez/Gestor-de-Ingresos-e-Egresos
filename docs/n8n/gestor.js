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
const MARGEN_RITMO = 15;        // puntos de % por encima del avance del mes antes de regañar
const CATEGORIA_SERVICIOS = 'Servicios basicos';
const DIA_AVISO_SERVICIOS = 5;  // desde este dia del periodo avisa servicios aun en 0

// ── Utilidades ────────────────────────────────────────────────────────────
const helpers = this.helpers;
const memoria = $getWorkflowStaticData('global');
const plata = n => '$' + Number(n).toFixed(2);
const normal = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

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
  // Consultas: "saldo", "sobres", con un periodo opcional detras ("saldo noviembre").
  const consulta = normal(texto).replace(/[?¿!.]/g, '').match(/^(saldo|resumen|como voy|sobres)\s*(.*)$/);
  if (consulta) {
    const periodo = await periodoPedido(consulta[2]);
    if (!periodo) {
      await enviar(`No encuentro el periodo "${consulta[2]}". Prueba con el mes, ej: *saldo noviembre*.`);
      return 'sin periodo';
    }
    await enviar(consulta[1] === 'sobres' ? await textoSobres(periodo) : await textoSaldo(periodo));
    return consulta[1] === 'sobres' ? 'sobres' : 'saldo';
  }

  // "+500 sueldo", "+80 extra": registrar lo que entro, sin salir del chat.
  const ing = texto.match(/^\+\s*(\d+(?:[.,]\d{1,2})?)\s*(.*)$/);
  if (ing) return registrar(() => ingreso(Number(ing[1].replace(',', '.')), ing[2].trim()));

  // "50 tacos #caprichos", "12.5 pasaje", "45 agua"
  const m = texto.match(/^(\d+(?:[.,]\d{1,2})?)\s+(.+)$/);
  if (!m) {
    await enviar('Esto entiendo:\n' +
      '• *+500 sueldo* → anoto lo que te entró\n' +
      '• *4 taxi* o *20 mano de obra #hogar* → anoto el egreso (si nombras un sobre, sale de ahí)\n' +
      '• *saldo* → cuánto entró, gastaste y te queda\n' +
      '• *sobres* → cómo vas en cada sobre\n' +
      'Agrega el mes para ver otro periodo: *saldo noviembre*.');
    return 'ayuda';
  }
  const monto = Number(m[1].replace(',', '.'));
  const tag = normal((m[2].match(/#(\S+)/) || [])[1] || '');
  const descripcion = m[2].replace(/#\S+/g, '').trim();
  // Con #tag manda el tag; sin tag, cualquier palabra que empiece igual que el nombre.
  const palabras = tag ? [tag] : normal(descripcion).split(/\s+/).filter(p => p.length >= 3);
  const coincide = nombre => palabras.some(p => normal(nombre).startsWith(p));

  const periodo = await api('GET', '/periodos/actual');
  const [sobres, categorias] = await Promise.all([
    api('GET', `/periodos/${periodo.id}/sobres`), api('GET', '/categorias')]);

  // 1. Si nombra un sobre, se descuenta del sobre.
  const enSobre = sobres.filter(s => coincide(s.titulo));
  if (enSobre.length === 1) return registrar(() => consumo(enSobre[0], monto, descripcion || enSobre[0].titulo));

  // 2. Si no, egreso directo: categoria por nombre ("#hogar", "3 recarga")...
  let cats = enSobre.length ? [] : categorias.filter(c => coincide(c.nombre));
  // 3. ...o la que usaste la ultima vez para algo parecido ("4 taxi" -> Transporte).
  if (!cats.length && !enSobre.length && !tag) {
    const aprendida = await categoriaAprendida(descripcion, categorias);
    if (aprendida) cats = [aprendida];
  }
  if (cats.length === 1)
    return registrar(() => egreso(periodo, cats[0], monto, descripcion || cats[0].nombre, texto));

  const opciones = [
    ...(enSobre.length ? enSobre : cats.length ? [] : sobres).map(s => `• #${etiqueta(s.titulo)} (sobre ${s.titulo})`),
    ...(enSobre.length ? [] : cats.length ? cats : categorias).map(c => `• #${etiqueta(c.nombre)}`)];
  await enviar((enSobre.length || cats.length ? '¿En cuál va?' : 'No sé dónde va.') +
    ` Repite con el #:\n*${m[1]} ${descripcion} #...*\n\n` + opciones.join('\n'));
  return 'sin destino';
}

const etiqueta = nombre => normal(nombre).split(/[\s/]+/)[0];

// Busca en los ultimos 3 periodos un egreso con una palabra en comun y copia su categoria.
async function categoriaAprendida(descripcion, categorias) {
  const palabras = normal(descripcion).split(/\s+/).filter(p => p.length >= 4);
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
  await api('POST', `/periodos/${periodo.id}/ingresos`,
    { monto, fecha: $now.toISODate(), descripcion: descripcion || 'Ingreso', tipo });
  return `💰 Anotado: te entraron *${plata(monto)}*${descripcion ? ` (${descripcion})` : ''}.\n` +
    `Ahora tienes *${plata(await disponibleDe(periodo))}* sin repartir este mes.`;
}

async function egreso(periodo, cat, monto, descripcion, original) {
  const disponible = await disponibleDe(periodo);
  if (monto > disponible) throw sinFondos(monto, disponible, original);
  await api('POST', `/periodos/${periodo.id}/gastos`,
    { monto, fecha: $now.toISODate(), descripcion, categoriaId: cat.id, esSobre: false });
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
