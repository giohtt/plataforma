import type postgres from "postgres";

/**
 * Plazos de anticipos de prueba (5 dic 2026): sin plazos configurados no se entregan anticipos, así que las pruebas
 * que entregan anticipos configuran los de su sucursal ficticia, con una cuenta de Dirección. Horas ficticias.
 */
export async function plazosDePrueba(sql: postgres.Sql, sucursalId: string, horas = { comprobar: 48, cambio: 24 }) {
  let [d] = await sql<{ id: string }[]>`select usuario_id as id from alcance_general where rol = 'direccion' and revocado_en is null limit 1`;
  if (!d) {
    [d] = await sql<{ id: string }[]>`
      insert into usuario (nombre, correo, es_prueba) values ('Dirección de plazos (prueba)', ${`plazos-${sucursalId.slice(0, 8)}@prueba.fitnessland.invalid`}, true) returning id`;
    await sql`insert into alcance_general (usuario_id, rol, motivo) values (${d.id}, 'direccion', 'Prueba de plazos')`;
  }
  await sql`insert into plazo_anticipo_sucursal (sucursal_id, horas_comprobar, horas_cambio, motivo, por)
            values (${sucursalId}, ${horas.comprobar}, ${horas.cambio}, 'Plazos ficticios de prueba', ${d.id})`;
}
