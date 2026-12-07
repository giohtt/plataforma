// Diagnóstico (solo entorno de pruebas, datos ficticios): mide cuánto tarda iniciar sesión hasta ver la pantalla de
// inicio, con la base en el estado en que esté (por ejemplo, después de correr todas las pruebas). No cambia reglas,
// permisos ni pruebas: crea cuentas ficticias propias, inicia sesión varias veces y reporta los tiempos.
//
// Solo acepta una base local (127.0.0.1 o localhost): nunca la del sitio de pruebas ni la de producción.
// Uso (con el servidor ya corriendo contra la misma base):
//   DATABASE_URL=postgres://postgres@127.0.0.1:5433/e2e BASE_URL=http://127.0.0.1:3100 node scripts/medir-inicio-sesion.mjs
// Hallazgos y contexto: docs/investigacion-inicio-sesion.md.
import { randomBytes, randomUUID, scrypt } from "node:crypto";
import postgres from "postgres";
import { chromium } from "@playwright/test";

const url = process.env.DATABASE_URL;
const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
if (!url) throw new Error("Falta DATABASE_URL");
if ((process.env.APP_ENV ?? "pruebas") === "produccion") throw new Error("Solo para el entorno de pruebas");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("Solo con una base local de pruebas");
const REPETICIONES = Number(process.env.REPETICIONES ?? 5);
const CLAVE = "frase para medir el inicio de sesion 2026";
const sql = postgres(url, { max: 2, onnotice: () => {} });

const huella = (c) => new Promise((ok, mal) => {
  const sal = randomBytes(16);
  scrypt(c.normalize("NFKC"), sal, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) =>
    e ? mal(e) : ok(`scrypt$${2 ** 15}$8$1$${sal.toString("base64")}$${k.toString("base64")}`));
});

async function cuenta(etiqueta, asignaciones, general) {
  const correo = `medir-${randomUUID().slice(0, 8)}@prueba.fitnessland.invalid`;
  const [u] = await sql`insert into usuario (nombre, correo, es_prueba, hash_contrasena)
                        values (${"Medición " + etiqueta}, ${correo}, true, ${await huella(CLAVE)}) returning id`;
  for (const [rol, codigo] of asignaciones) {
    await sql`insert into asignacion (usuario_id, rol, sucursal_id, motivo)
              select ${u.id}, ${rol}, id, 'Medición de inicio de sesión' from sucursal where codigo = ${codigo}`;
  }
  if (general) await sql`insert into alcance_general (usuario_id, rol, motivo) values (${u.id}, ${general}, 'Medición de inicio de sesión')`;
  return { etiqueta, correo };
}

const mediana = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

async function main() {
  const [{ sucursales }] = await sql`select count(*)::int as sucursales from sucursal`;
  const cuentas = [
    await cuenta("Dirección general", [["direccion", "TEN"]], "direccion"),
    await cuenta("Encargado TEN", [["encargado", "TEN"]]),
    await cuenta("Recepción TEN", [["recepcion", "TEN"]]),
  ];
  const navegador = await chromium.launch();
  console.log(`Sucursales en la base: ${sucursales} · repeticiones: ${REPETICIONES}`);
  for (const c of cuentas) {
    const login = [], inicio = [];
    for (let r = 0; r < REPETICIONES; r++) {
      const ctx = await navegador.newContext({ baseURL: base });
      const p = await ctx.newPage();
      login.push(await entrar(p, c.correo));
      const t = Date.now();
      await ctx.request.get("/");
      inicio.push(Date.now() - t);
      await ctx.close();
    }
    console.log(`${c.etiqueta.padEnd(18)} iniciar sesión hasta ver el inicio: mediana ${mediana(login)} ms, máx ${Math.max(...login)} ms` +
      ` · solo cargar el inicio: mediana ${mediana(inicio)} ms, máx ${Math.max(...inicio)} ms`);
  }
  await navegador.close();
  await sql.end();
}

async function entrar(p, correo) {
  await p.goto("/iniciar-sesion");
  await p.getByLabel("Correo").fill(correo);
  await p.getByLabel("Contraseña").fill(CLAVE);
  const t = Date.now();
  await p.getByRole("button", { name: "Iniciar sesión" }).click();
  await p.waitForURL(/\/$/, { timeout: 60_000 });
  return Date.now() - t;
}

await main();
