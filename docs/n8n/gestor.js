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
const normal = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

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

  // "50 tacos #caprichos", "12.5 pasaje", "45 agua"
  const m = texto.match(/^(\d+(?:[.,]\d{1,2})?)\s+(.+)$/);
  if (!m) {
    await enviar('Esto entiendo:\n' +
      '• *50 tacos #caprichos* → anoto el gasto en ese sobre\n' +
      '• *saldo* → cuánto entró, gastaste y te queda\n' +
      '• *sobres* → cómo vas en cada sobre\n' +
      'Agrega el mes para ver otro periodo: *saldo noviembre*.');
    return 'ayuda';
  }
  const { sobres } = await sobresActuales();
  const monto = Number(m[1].replace(',', '.'));
  let descripcion = m[2].replace(/#\S+/g, '').trim();

  // El sobre sale del #tag o, si no hay, de alguna palabra que empiece igual que su titulo.
  const tag = (m[2].match(/#(\S+)/) || [])[1];
  const palabras = tag ? [normal(tag)] : normal(m[2]).split(/\s+/).filter(p => p.length >= 3);
  const candidatos = sobres.filter(s => palabras.some(p => normal(s.titulo).startsWith(p)));

  if (candidatos.length !== 1) {
    await enviar((candidatos.length ? '¿En cuál sobre?' : 'No sé a qué sobre va.') +
      ' Agrega el sobre con #:\n' +
      (candidatos.length ? candidatos : sobres).map(s => `• #${normal(s.titulo).split(' ')[0]} (${s.titulo})`).join('\n'));
    return 'sin sobre';
  }
  const sobre = candidatos[0];
  if (!descripcion) descripcion = sobre.titulo;

  try {
    const r = await api('POST', `/gastos/${sobre.gastoId}/consumos`,
      { monto, fecha: $now.toISODate(), descripcion });
    (memoria.avisados ??= []).push(r.consumo.id);   // el poller no lo vuelve a anunciar
    const s = await api('GET', `/gastos/${sobre.gastoId}/resumen`);
    await enviar(`✅ Anotado ${plata(monto)} en *${s.titulo}* (${descripcion}).\n${estado(s)}.` +
      (r.aviso ? `\n⚠️ ${r.aviso}` : ''));
    return 'registrado';
  } catch (e) {
    // 400 = la API lo bloqueo (se pasa del sobre, periodo cerrado...): su mensaje ya lo explica.
    if (e.status !== 400) throw e;
    await enviar(`🚫 Bro, no: ${e.message}`);
    return 'bloqueado';
  }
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
