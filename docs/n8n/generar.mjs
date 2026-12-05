// Mete gestor.js en el nodo "Gestor" de gestor-whatsapp.json. Uso: node generar.mjs
// El JSON se escribe en ASCII puro (lo no ASCII va como \uXXXX): si alguna herramienta lo
// lee como Windows-1252 en vez de UTF-8, las tildes, los emojis y el rango de diacriticos
// de normal() llegaban rotos y n8n fallaba con "Range out of order in character class".
import fs from 'fs';

const BARRA = String.fromCharCode(92);
const codigo = fs.readFileSync('gestor.js', 'utf8');
const w = JSON.parse(fs.readFileSync('gestor-whatsapp.json', 'utf8'));
w.nodes.find(n => n.name === 'Gestor').parameters.jsCode = codigo;

const ascii = JSON.stringify(w, null, 2)
  .replace(/[^\x00-\x7e]/g, c => BARRA + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
fs.writeFileSync('gestor-whatsapp.json', ascii + '\n');

// Leido como Windows-1252 tiene que dar exactamente el mismo codigo.
const leido = JSON.parse(new TextDecoder('windows-1252').decode(fs.readFileSync('gestor-whatsapp.json')));
if (leido.nodes.find(n => n.name === 'Gestor').parameters.jsCode !== codigo)
  throw new Error('El JSON generado no sobrevive a una lectura Windows-1252.');
console.log('gestor-whatsapp.json actualizado (ASCII).');
