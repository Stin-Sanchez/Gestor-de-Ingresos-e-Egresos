import fs from 'fs'; import assert from 'assert'; import { DateTime } from 'luxon';
const code = fs.readFileSync(process.argv[2], 'utf8');
const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
const fn = new AsyncFn('$getWorkflowStaticData','$now','DateTime','$','$input', code);

// API falsa: un periodo de 30 dias, hoy dia 10
const now = DateTime.fromISO('2026-12-10T09:00:00');
let sobres, consumos, nextId, nextGastoId, nextIngresoId, enviados, egresos, ingresosMes, api409, groqHandler;
const memoria = {};
function reset() {
  sobres = [
    { gastoId: 1, titulo: 'Caprichos', categoriaNombre: 'Entretenimiento', limite: 200, gastado: 120 },
    { gastoId: 2, titulo: 'Agua', categoriaNombre: 'Servicios basicos', limite: 45, gastado: 0 },
    { gastoId: 3, titulo: 'Comida', categoriaNombre: 'Alimentacion', limite: 600, gastado: 100 },
  ];
  consumos = { 1: [{ id: 5, monto: 120, descripcion: 'juego' }], 2: [], 3: [{ id: 4, monto: 100, descripcion: 'mercado' }] };
  nextId = 6; nextGastoId = 100; nextIngresoId = 200;
  enviados = []; ingresosMes = [{ id: 199, monto: 1000 }]; api409 = null; groqHandler = null;
  memoria.pendientes = []; memoria.ultimo = null;
  egresos = [{ id: 99, esSobre: false, esAbono: false, monto: 50, categoriaId: 2, categoriaNombre: 'Transporte', descripcion: 'bus' }];
}
const categorias = [[1, 'Alimentacion'], [2, 'Transporte'], [3, 'Recargas'], [4, 'Hogar'], [5, 'Servicios basicos'], [6, 'Salud'], [7, 'Infraestructura'], [8, 'Entretenimiento']]
  .map(([id, nombre]) => ({ id, nombre }));
const res = s => ({ ...s, disponible: s.limite - s.gastado, porcentaje: s.gastado / s.limite * 100, porcentajeMostrado: Math.floor(s.gastado / s.limite * 100) });
const helpers = { async httpRequest(o) {
  if (o.url.startsWith('https://api.groq.com/')) {
    assert.equal(o.returnFullResponse, true, 'Groq debe incluir returnFullResponse: true');
    assert.equal(o.body.model, 'openai/gpt-oss-20b');
    assert.equal(o.body.reasoning_effort, 'low');
    if (!groqHandler) throw new Error('groqHandler no configurado');
    return groqHandler(o);
  }
  assert(o.url.includes('/message/') || o.headers['X-Api-Key'] === 'PEGA_AQUI_N8N_API_KEY');
  const p = o.url.replace(/^http:\/\/[^/]+(\/api)?/, '');
  const ok = body => ({ statusCode: 200, body });
  if (p.startsWith('/message/sendText/')) { enviados.push(o.body.text); return {}; }
  if (p === '/periodos/actual') return ok({ id: 9, nombre: 'Diciembre 2026', fechaInicio: '2026-12-01T00:00:00', fechaFin: '2026-12-30T00:00:00' });
  if (p === '/periodos/9/sobres') return ok(sobres.map(res));
  if (p === '/categorias') return ok(categorias);
  if (p === '/periodos/7/gastos') return ok([{ id: 70, esSobre: false, esAbono: false, monto: 4, categoriaId: 2, descripcion: 'Taxi' }]);
  const gastosMes = () => [...sobres.map(s => ({ id: s.gastoId, esSobre: true, monto: s.limite, categoriaNombre: s.categoriaNombre })), ...egresos];
  if (p === '/periodos/9/resumen') return ok({
    totalIngresos: ingresosMes.reduce((t, i) => t + i.monto, 0), totalGastos: gastosMes().reduce((t, g) => t + g.monto, 0) });
  if (p === '/periodos/9/ingresos' && o.method === 'POST') {
    const ing = { id: nextIngresoId++, ...o.body };
    ingresosMes.push(ing);
    return ok(ing);
  }
  if (p === '/periodos/9/gastos' && o.method === 'POST') {
    if (api409) return { statusCode: 409, body: { error: api409 } };
    const cat = categorias.find(c => c.id === o.body.categoriaId);
    const g = { id: nextGastoId++, ...o.body, esAbono: false, categoriaNombre: cat.nombre };
    egresos.push(g);
    return ok(g);
  }
  if (p === '/periodos') return ok([
    { id: 9, nombre: 'Diciembre 2026', fechaInicio: '2026-12-01T00:00:00', saldoInicial: 0, estado: 'ABIERTO' },
    { id: 7, nombre: 'Noviembre 2025', fechaInicio: '2025-11-01T00:00:00', saldoInicial: 0, estado: 'CERRADO' },
    { id: 8, nombre: 'Noviembre 2026', fechaInicio: '2026-11-01T00:00:00', saldoInicial: 100, estado: 'CERRADO' }]);
  if (p === '/periodos/9/ingresos') return ok(ingresosMes);
  if (p === '/periodos/9/gastos') return ok(gastosMes());
  if (p === '/periodos/8/ingresos') return ok([{ monto: 900 }]);
  if (p === '/periodos/8/gastos') return ok([{ esSobre: false, monto: 300, categoriaNombre: 'Ropa' }]);
  if (p === '/periodos/8/sobres') return ok([]);
  let m;
  if ((m = p.match(/^\/gastos\/(\d+)$/)) && o.method === 'DELETE') {
    const idx = egresos.findIndex(g => g.id == m[1]);
    if (idx === -1) return { statusCode: 404, body: { error: 'No existe' } };
    egresos.splice(idx, 1);
    return { statusCode: 204, body: null };
  }
  if ((m = p.match(/^\/consumos\/(\d+)$/)) && o.method === 'DELETE') {
    for (const s of sobres) {
      const idx = consumos[s.gastoId].findIndex(c => c.id == m[1]);
      if (idx !== -1) { s.gastado -= consumos[s.gastoId][idx].monto; consumos[s.gastoId].splice(idx, 1); return { statusCode: 204, body: null }; }
    }
    return { statusCode: 404, body: { error: 'No existe' } };
  }
  if ((m = p.match(/^\/ingresos\/(\d+)$/)) && o.method === 'DELETE') {
    const idx = ingresosMes.findIndex(i => i.id == m[1]);
    if (idx === -1) return { statusCode: 404, body: { error: 'No existe' } };
    ingresosMes.splice(idx, 1);
    return { statusCode: 204, body: null };
  }
  if ((m = p.match(/^\/gastos\/(\d+)\/resumen$/))) return ok(res(sobres.find(s => s.gastoId == m[1])));
  if ((m = p.match(/^\/gastos\/(\d+)\/consumos$/))) {
    if (o.method === 'GET') return ok(consumos[m[1]]);
    const s = sobres.find(s => s.gastoId == m[1]);
    if (o.body.monto > s.limite - s.gastado) return { statusCode: 400, body: { error: 'Este consumo supera lo que queda.' } };
    s.gastado += o.body.monto; const c = { id: nextId++, ...o.body }; consumos[m[1]].push(c);
    return ok({ consumo: c, aviso: null });
  }
  throw new Error('ruta no simulada ' + p);
}};
async function run(trigger, body) {
  enviados = [];
  const $ = n => ({ isExecuted: n === trigger });
  const out = await fn.call({ helpers }, () => memoria, now, DateTime, $, { first: () => ({ json: { body } }) });
  return out[0].json.resultado;
}
const msg = (text, extra = {}) => ({ event: 'messages.upsert', data: { key: { remoteJid: '51999999999@s.whatsapp.net', fromMe: false, ...extra }, message: { conversation: text } } });

reset();
// poller primera vez: aprende, no anuncia historial
assert.equal(await run('Cada 5 min'), '0 avisos'); assert.equal(enviados.length, 0);
// registro por whatsapp con palabra
assert.equal(await run('WhatsApp entrante', msg('30 tacos #capri')), 'registrado');
assert(enviados[0].includes('Anotado $30.00 en el sobre *Caprichos* (tacos)'), enviados[0]);
// el poller no lo repite
assert.equal(await run('Cada 5 min'), '0 avisos');
// consumo desde la web: el poller avisa
consumos[3].push({ id: nextId++, monto: 20, descripcion: 'pan' }); sobres[2].gastado += 20;
assert.equal(await run('Cada 5 min'), '1 avisos'); assert.match(enviados[0], /Gastaste \$20\.00 en \*Comida\*/);
// sin tag, por palabra; con coma decimal
assert.equal(await run('WhatsApp entrante', msg('45,00 agua')), 'registrado');
// se pasa del sobre: bloqueado
assert.equal(await run('WhatsApp entrante', msg('500 #caprichos')), 'bloqueado'); assert.match(enviados[0], /^🙈 Uy, no pude anotarlo: Este consumo supera/);
// sin sobre reconocible -> guarda pendiente y pregunta con opciones numeradas
assert.equal(await run('WhatsApp entrante', msg('10 cosas raras')), 'sin destino'); assert.match(enviados[0], /1\./);
// otro numero / mensaje propio / @lid con numero alterno
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { remoteJid: '51000000000@s.whatsapp.net' })), 'ignorado');
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { fromMe: true })), 'ignorado');
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { remoteJid: 'x@lid', remoteJidAlt: '51999999999@s.whatsapp.net' })), 'registrado');
assert.equal(await run('WhatsApp entrante', msg('sobres')), 'sobres');
assert.equal(await run('WhatsApp entrante', msg('hola')), 'ayuda');
// diario: caprichos 150/200=75% con avance 33% -> regaño; agua ya pagada -> no
assert.equal(await run('Diario 9am'), '1 avisos'); assert.match(enviados[0], /Caprichos\* llevas 75%/);
reset(); assert.equal(await run('Diario 9am'), '2 avisos'); assert.match(enviados[0], /no has pagado \*Agua\*/);
reset();
// saldo actual: 1000 - (200+45+600+50) = 105 sin repartir; sobres sin usar 80+45+500 = 625; gastado 120+100+50
assert.equal(await run('WhatsApp entrante', msg('¿Saldo?')), 'saldo');
assert(enviados[0].includes('Entró: $1000.00'), 'Entró: $1000.00'); assert(enviados[0].includes('Gastado de verdad: $270.00'), 'Gastado de verdad: $270.00');
assert(enviados[0].includes('sobres sin usar: $625.00'), 'sobres sin usar: $625.00'); assert(enviados[0].includes('Sin repartir: $105.00'), 'Sin repartir: $105.00');
assert(enviados[0].includes('Te queda: $730.00'), 'Te queda: $730.00'); assert(enviados[0].includes('Entretenimiento: $120.00 (44%)'), 'Entretenimiento: $120.00 (44%)');
// periodo anterior: el noviembre mas reciente
assert.equal(await run('WhatsApp entrante', msg('saldo noviembre')), 'saldo');
assert(enviados[0].includes('Noviembre 2026* (cerrado)'), 'Noviembre 2026* (cerrado)'); assert(enviados[0].includes('Saldo inicial: $100.00'), 'Saldo inicial: $100.00');
assert(enviados[0].includes('Te queda: $700.00'), 'Te queda: $700.00');
assert.equal(await run('WhatsApp entrante', msg('sobres noviembre')), 'sobres'); assert.match(enviados[0], /no tiene sobres/);
assert.equal(await run('WhatsApp entrante', msg('saldo marzo')), 'sin periodo');
reset();
// egreso directo: categoria aprendida del historial ("Taxi" -> Transporte)
assert.equal(await run('WhatsApp entrante', msg('4 taxi')), 'registrado');
assert(enviados[0].includes('Anotado $4.00 en *Transporte* (taxi)') && enviados[0].includes('llevas $54.00 en Transporte'), enviados[0]);
// por nombre de categoria, sin tag
assert.equal(await run('WhatsApp entrante', msg('3 recarga')), 'registrado');
assert(enviados[0].includes('*Recargas*'), enviados[0]);
// con tag
assert.equal(await run('WhatsApp entrante', msg('20 mano de obra #hogar')), 'registrado');
assert(enviados[0].includes('$20.00 en *Hogar* (mano de obra)'), enviados[0]);
assert.equal(egresos.at(-1).esSobre, false); assert.equal(egresos.at(-1).categoriaId, 4);
// tag ambiguo: pregunta solo entre las que empiezan igual
assert.equal(await run('WhatsApp entrante', msg('5 algo #s')), 'sin destino');
assert(enviados[0].includes('Servicios basicos') && enviados[0].includes('Salud') && !enviados[0].includes('Hogar'), enviados[0]);
// el egreso dice cuanto queda: 1000 - (845 + 50) - 10 = 95
reset();
assert.equal(await run('WhatsApp entrante', msg('10 #hogar')), 'registrado');
assert(enviados[0].includes('Te quedan $95.00 sin repartir'), enviados[0]);
// sin ingresos: no se registra y explica que hacer
reset(); ingresosMes = [];
const antes = egresos.length;
assert.equal(await run('WhatsApp entrante', msg('4 taxi')), 'bloqueado');
assert(enviados[0].includes('no te ha entrado nada') && enviados[0].includes('*+500 sueldo*') && enviados[0].includes('*4 taxi*'), enviados[0]);
assert.equal(egresos.length, antes, 'no debe llegar a la API');
// se pasa de lo disponible (105): dice cuanto queda
reset();
assert.equal(await run('WhatsApp entrante', msg('200 #hogar')), 'bloqueado');
assert(enviados[0].includes('Te quedan *$105.00*') && enviados[0].includes('te faltan $95.00') && enviados[0].includes('*+95 extra*'), enviados[0]);
// exactamente lo disponible si se permite
assert.equal(await run('WhatsApp entrante', msg('105 #hogar')), 'registrado');
// la API rechaza con 409 (p. ej. otro egreso entro antes): se avisa, no se cae el workflow
reset(); api409 = 'Este egreso es de $10.00 y solo tienes $5.00 disponibles.';
assert.equal(await run('WhatsApp entrante', msg('10 #hogar')), 'bloqueado');
assert(enviados[0].includes(api409), enviados[0]);
// ingreso por WhatsApp; despues el egreso que antes no alcanzaba ya entra
reset(); ingresosMes = [];
assert.equal(await run('WhatsApp entrante', msg('+500 sueldo')), 'registrado');
assert.equal(ingresosMes.at(-1).tipo, 'SUELDO'); assert.equal(ingresosMes.at(-1).monto, 500);
assert(enviados[0].includes('te entraron *$500.00* (sueldo)'), enviados[0]);
assert.equal(await run('WhatsApp entrante', msg('+80,50 bono')), 'registrado'); assert.equal(ingresosMes.at(-1).tipo, 'EXTRA');
assert.equal(ingresosMes.at(-1).monto, 80.5);
assert.equal(await run('WhatsApp entrante', msg('hola')), 'ayuda'); assert(enviados[0].includes('*+500 sueldo*'), enviados[0]);

// ── Nuevos comportamientos ───────────────────────────────────────────────
// 1. Monto al final y con $: "Gasto total de infraestructura 10.15$"
reset();
assert.equal(await run('WhatsApp entrante', msg('Gasto total de infraestructura 10.15$')), 'registrado');
assert.equal(egresos.at(-1).monto, 10.15);
assert.equal(egresos.at(-1).categoriaNombre, 'Infraestructura');

// 2. Sobre multi-palabra ("Comida de Rufo mes de diciembre"): "comida rufo" entra al sobre,
// pero "comida china" NO debe secuestrarse al sobre del perro.
reset();
sobres[2] = { gastoId: 3, titulo: 'Comida de Rufo mes de diciembre', categoriaNombre: 'Alimentacion', limite: 100, gastado: 0 };
assert.equal(await run('WhatsApp entrante', msg('0.50 comida rufo')), 'registrado');
assert.equal(consumos[3].at(-1).monto, 0.5);
const consumosRufoAntes = consumos[3].length;
assert.equal(await run('WhatsApp entrante', msg('5 comida china')), 'sin destino');
assert.equal(consumos[3].length, consumosRufoAntes, 'comida china no debe caer en Comida de Rufo');

// 3. Numero suelto ("9171") no registra ni suelta 20 #tags
reset();
const egresosAntes = egresos.length;
assert.equal(await run('WhatsApp entrante', msg('9171')), 'ayuda');
assert.equal(egresos.length, egresosAntes);
assert(!enviados[0].includes('#infraestructura'), enviados[0]);

// 4. Confirmacion interactiva de gasto pendiente (1, 2, si, no) y cola de pendientes
reset();
const memPend = {};
const runMem = async (trigger, body, src = code) => {
  enviados = [];
  const customFn = new AsyncFn('$getWorkflowStaticData', '$now', 'DateTime', '$', '$input', src);
  const $ = n => ({ isExecuted: n === trigger });
  const out = await customFn.call({ helpers }, () => memPend, now, DateTime, $, { first: () => ({ json: { body } }) });
  return out[0].json.resultado;
};
assert.equal(await runMem('WhatsApp entrante', msg('90 comoda')), 'sin destino');
assert.match(enviados[0], /1\./);
assert.equal(await runMem('WhatsApp entrante', msg('53 escritorio')), 'sin destino');
// Responde "2" al primero y pasa automaticamente al segundo pendiente
assert.equal(await runMem('WhatsApp entrante', msg('2')), 'registrado');
assert.equal(egresos.at(-1).monto, 90);
assert.match(enviados.at(-1), /53/);
assert.equal(await runMem('WhatsApp entrante', msg('no')), 'cancelado');
assert.equal(memPend.pendientes?.length ?? 0, 0);

// 5. Correccion rapida del ultimo movimiento ("borrar" y "cambiar a ...")
reset();
assert.equal(await runMem('WhatsApp entrante', msg('15 algo #hogar')), 'registrado');
const idCreado = egresos.at(-1).id;
assert.equal(await runMem('WhatsApp entrante', msg('cambiar a Infraestructura')), 'registrado');
assert(!egresos.some(g => g.id === idCreado), 'el gasto viejo debe haberse borrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Infraestructura');
assert.equal(egresos.at(-1).monto, 15);
assert.equal(await runMem('WhatsApp entrante', msg('borrar')), 'borrado');
assert(!egresos.some(g => g.monto === 15), 'el gasto corregido debe haberse borrado');

// 6. Clasificacion hibrida con Groq: alta confianza directa, media pide confirmacion y fallback si falla
reset();
const codeGroq = code.replace("const GROQ_API_KEY = 'PEGA_AQUI_GROQ_API_KEY';", "const GROQ_API_KEY = 'gsk_test_123';");
groqHandler = async () => ({
  statusCode: 200,
  body: {
    choices: [{
      message: {
        content: JSON.stringify({
          tipo: 'egreso', monto: 53, descripcion: 'Escritorio',
          destino: 'Hogar', confianza: 'alta', alternativas: ['Hogar', 'Infraestructura']
        })
      }
    }]
  }
});
assert.equal(await runMem('WhatsApp entrante', msg('53 Escritorio'), codeGroq), 'registrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Hogar');
assert.match(enviados[0], /cambiar|borrar/i);

// Confianza media -> pregunta y espera "si"
groqHandler = async () => ({
  statusCode: 200,
  body: {
    choices: [{
      message: {
        content: JSON.stringify({
          tipo: 'egreso', monto: 5, descripcion: 'micheladas',
          destino: 'Entretenimiento', confianza: 'media', alternativas: ['Entretenimiento', 'Alimentacion']
        })
      }
    }]
  }
});
assert.equal(await runMem('WhatsApp entrante', msg('5 micheladas'), codeGroq), 'sin destino');
assert.match(enviados[0], /Entretenimiento/);
assert.equal(await runMem('WhatsApp entrante', msg('si'), codeGroq), 'registrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Entretenimiento');
assert.equal(egresos.at(-1).monto, 5);

// Si Groq falla (500), hace fallback a reglas sin caerse
groqHandler = async () => ({ statusCode: 500, body: { error: 'Groq caido' } });
assert.equal(await runMem('WhatsApp entrante', msg('Gasto total de infraestructura 10.15$'), codeGroq), 'registrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Infraestructura');

// 7. Desambiguacion cuando un sobre y una categoria comparten la primera palabra
reset();
ingresosMes[0].monto = 1500;
sobres.push({ gastoId: 4, titulo: 'Alimentacion en el trabajo', categoriaNombre: 'Alimentacion', limite: 150, gastado: 0 });
sobres.push({ gastoId: 5, titulo: 'TRANSPORTE TRABAJO-UNIVERSIDAD', categoriaNombre: 'Transporte', limite: 50, gastado: 0 });
consumos[4] = []; consumos[5] = [];
// "#alimentacion" coincide exacto con la categoria Alimentacion (no queda secuestrado por el sobre)
assert.equal(await runMem('WhatsApp entrante', msg('8 almuerzo #alimentacion')), 'registrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Alimentacion');
// "cambiar a Transporte" coincide exacto con la categoria Transporte (no choca con el sobre)
assert.equal(await runMem('WhatsApp entrante', msg('cambiar a Transporte')), 'registrado');
assert.equal(egresos.at(-1).categoriaNombre, 'Transporte');

// 8. Consultas naturales de saldo sin depender de Groq
reset();
assert.equal(await run('WhatsApp entrante', msg('¿ Cuánto me queda este mes ?')), 'saldo');
assert(enviados[0].includes('Te queda:'), enviados[0]);
assert.equal(await run('WhatsApp entrante', msg('¿Cuánto me queda?')), 'saldo');
assert.equal(await run('WhatsApp entrante', msg('cuanto tengo')), 'saldo');
assert.equal(await run('WhatsApp entrante', msg('cuanto gaste en noviembre')), 'saldo');
assert(enviados[0].includes('Noviembre 2026'), enviados[0]);

console.log('OK harness');
