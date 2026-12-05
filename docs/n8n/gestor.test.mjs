import fs from 'fs'; import assert from 'assert'; import { DateTime } from 'luxon';
const code = fs.readFileSync(process.argv[2], 'utf8');
const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
const fn = new AsyncFn('$getWorkflowStaticData','$now','DateTime','$','$input', code);

// API falsa: un periodo de 30 dias, hoy dia 10
const now = DateTime.fromISO('2026-12-10T09:00:00');
let sobres, consumos, nextId, enviados, egresos, ingresosMes, api409;
function reset() {
  sobres = [
    { gastoId: 1, titulo: 'Caprichos', categoriaNombre: 'Entretenimiento', limite: 200, gastado: 120 },
    { gastoId: 2, titulo: 'Agua', categoriaNombre: 'Servicios basicos', limite: 45, gastado: 0 },
    { gastoId: 3, titulo: 'Comida', categoriaNombre: 'Alimentacion', limite: 600, gastado: 100 },
  ];
  consumos = { 1: [{ id: 5, monto: 120, descripcion: 'juego' }], 2: [], 3: [{ id: 4, monto: 100, descripcion: 'mercado' }] };
  nextId = 6; enviados = []; ingresosMes = [{ monto: 1000 }]; api409 = null;
  egresos = [{ esSobre: false, esAbono: false, monto: 50, categoriaId: 2, categoriaNombre: 'Transporte', descripcion: 'bus' }];
}
const categorias = [[1, 'Alimentacion'], [2, 'Transporte'], [3, 'Recargas'], [4, 'Hogar'], [5, 'Servicios basicos'], [6, 'Salud']]
  .map(([id, nombre]) => ({ id, nombre }));
const res = s => ({ ...s, disponible: s.limite - s.gastado, porcentaje: s.gastado / s.limite * 100, porcentajeMostrado: Math.floor(s.gastado / s.limite * 100) });
const helpers = { async httpRequest(o) {
  assert(o.url.includes('/message/') || o.headers['X-Api-Key'] === 'PEGA_AQUI_N8N_API_KEY');
  const p = o.url.replace(/^http:\/\/[^/]+(\/api)?/, '');
  const ok = body => ({ statusCode: 200, body });
  if (p.startsWith('/message/sendText/')) { enviados.push(o.body.text); return {}; }
  if (p === '/periodos/actual') return ok({ id: 9, nombre: 'Diciembre 2026', fechaInicio: '2026-12-01T00:00:00', fechaFin: '2026-12-30T00:00:00' });
  if (p === '/periodos/9/sobres') return ok(sobres.map(res));
  if (p === '/categorias') return ok(categorias);
  if (p === '/periodos/7/gastos') return ok([{ esSobre: false, esAbono: false, monto: 4, categoriaId: 2, descripcion: 'Taxi' }]);
  const gastosMes = () => [...sobres.map(s => ({ esSobre: true, monto: s.limite, categoriaNombre: s.categoriaNombre })), ...egresos];
  if (p === '/periodos/9/resumen') return ok({
    totalIngresos: ingresosMes.reduce((t, i) => t + i.monto, 0), totalGastos: gastosMes().reduce((t, g) => t + g.monto, 0) });
  if (p === '/periodos/9/ingresos' && o.method === 'POST') { ingresosMes.push(o.body); return ok({}); }
  if (p === '/periodos/9/gastos' && o.method === 'POST') {
    if (api409) return { statusCode: 409, body: { error: api409 } };
    egresos.push({ ...o.body, esAbono: false, categoriaNombre: categorias.find(c => c.id === o.body.categoriaId).nombre });
    return ok({});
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
const memoria = {};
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
// sin sobre reconocible
assert.equal(await run('WhatsApp entrante', msg('10 cosas raras')), 'sin destino'); assert.match(enviados[0], /#caprichos/);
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
assert(enviados[0].includes('#servicios') && enviados[0].includes('#salud') && !enviados[0].includes('#hogar'), enviados[0]);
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
console.log('OK harness');
