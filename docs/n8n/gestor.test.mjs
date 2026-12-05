import fs from 'fs'; import assert from 'assert'; import { DateTime } from 'luxon';
const code = fs.readFileSync(process.argv[2], 'utf8');
const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
const fn = new AsyncFn('$getWorkflowStaticData','$now','DateTime','$','$input', code);

// API falsa: un periodo de 30 dias, hoy dia 10
const now = DateTime.fromISO('2026-12-10T09:00:00');
let sobres, consumos, nextId, enviados;
function reset() {
  sobres = [
    { gastoId: 1, titulo: 'Caprichos', categoriaNombre: 'Entretenimiento', limite: 200, gastado: 120 },
    { gastoId: 2, titulo: 'Agua', categoriaNombre: 'Servicios basicos', limite: 45, gastado: 0 },
    { gastoId: 3, titulo: 'Comida', categoriaNombre: 'Alimentacion', limite: 600, gastado: 100 },
  ];
  consumos = { 1: [{ id: 5, monto: 120, descripcion: 'juego' }], 2: [], 3: [{ id: 4, monto: 100, descripcion: 'mercado' }] };
  nextId = 6; enviados = [];
}
const res = s => ({ ...s, disponible: s.limite - s.gastado, porcentaje: s.gastado / s.limite * 100, porcentajeMostrado: Math.floor(s.gastado / s.limite * 100) });
const helpers = { async httpRequest(o) {
  assert(o.url.includes('/message/') || o.headers['X-Api-Key'] === 'PEGA_AQUI_N8N_API_KEY');
  const p = o.url.replace(/^http:\/\/[^/]+(\/api)?/, '');
  const ok = body => ({ statusCode: 200, body });
  if (p.startsWith('/message/sendText/')) { enviados.push(o.body.text); return {}; }
  if (p === '/periodos/actual') return ok({ id: 9, nombre: 'Diciembre 2026', fechaInicio: '2026-12-01T00:00:00', fechaFin: '2026-12-30T00:00:00' });
  if (p === '/periodos/9/sobres') return ok(sobres.map(res));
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
assert.match(enviados[0], /Anotado \$30\.00 en \*Caprichos\* \(tacos\)/);
// el poller no lo repite
assert.equal(await run('Cada 5 min'), '0 avisos');
// consumo desde la web: el poller avisa
consumos[3].push({ id: nextId++, monto: 20, descripcion: 'pan' }); sobres[2].gastado += 20;
assert.equal(await run('Cada 5 min'), '1 avisos'); assert.match(enviados[0], /Gastaste \$20\.00 en \*Comida\*/);
// sin tag, por palabra; con coma decimal
assert.equal(await run('WhatsApp entrante', msg('45,00 agua')), 'registrado');
// se pasa del sobre: bloqueado
assert.equal(await run('WhatsApp entrante', msg('500 #caprichos')), 'bloqueado'); assert.match(enviados[0], /^🚫/);
// sin sobre reconocible
assert.equal(await run('WhatsApp entrante', msg('10 cosas raras')), 'sin sobre'); assert.match(enviados[0], /#caprichos/);
// otro numero / mensaje propio / @lid con numero alterno
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { remoteJid: '51000000000@s.whatsapp.net' })), 'ignorado');
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { fromMe: true })), 'ignorado');
assert.equal(await run('WhatsApp entrante', msg('10 #comida', { remoteJid: 'x@lid', remoteJidAlt: '51999999999@s.whatsapp.net' })), 'registrado');
assert.equal(await run('WhatsApp entrante', msg('sobres')), 'resumen');
assert.equal(await run('WhatsApp entrante', msg('hola')), 'ayuda');
// diario: caprichos 150/200=75% con avance 33% -> regaño; agua ya pagada -> no
assert.equal(await run('Diario 9am'), '1 avisos'); assert.match(enviados[0], /Caprichos\* llevas 75%/);
reset(); assert.equal(await run('Diario 9am'), '2 avisos'); assert.match(enviados[0], /no has pagado \*Agua\*/);
console.log('OK harness');
