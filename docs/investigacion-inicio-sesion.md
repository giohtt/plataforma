# Investigación: inicio de sesión que a veces tarda más de 5 segundos en las pruebas

Fecha: 7 dic 2026. Solo base local de pruebas con datos ficticios. **No cambia la plataforma, las pruebas ni sus tiempos de espera.**

## El síntoma

Algunas pruebas de navegador fallaron porque, después de tocar «Iniciar sesión», la pantalla no pasó al inicio en 5 segundos.

- Pasó en dos corridas locales completas del 5 dic: 1 falla en la primera y 2 en la segunda. En la segunda fallaron otras 2 pruebas de celular en acciones distintas al inicio de sesión. También pasó una vez en GitHub, en el PR #97.
- **Todas las fallas guardadas son del proyecto «celular».** Ninguna fue en escritorio.
- En las 3 fallas que guardaron la pantalla, el botón decía **«Entrando…» y estaba desactivado**. El clic sí llegó y la plataforma seguía esperando la respuesta del servidor; la contraseña no fue rechazada.
- En esas mismas corridas, otras acciones también se quedaron esperando: «Registrando…» y «Revisando…».

## Lo que se midió

| Posible causa | Resultado | Conclusión |
|---|---|---|
| Revisar la contraseña (scrypt) | 0.1 s sola; 0.6 s con 16 a la vez | No explica 5 s |
| Iniciar sesión hasta ver el inicio, con 190 sucursales ficticias en la base | 0.2–0.5 s según el perfil; la pantalla de inicio sola carga en menos de 0.2 s | No explica 5 s |
| Esperas por bloqueos en la base durante toda la suite | Ninguna registrada | Descartada |
| Consultas de más de 250 ms durante la suite completa (275 pruebas, sin reintentos) | 171 consultas. **162 son el resumen de permisos por sucursal** («Tus accesos vigentes» de una persona y la vista previa al dar o quitar permisos), con 124 s en total | Es la consulta pesada |
| La misma consulta, sola, con 190 sucursales | ~1 s (calcula cada permiso en cada sucursal: 10,830 combinaciones) | Crece con el número de sucursales |
| **Conexiones del servidor a la base** | El servidor usa **una sola conexión** (`max: 1` en `src/lib/db.ts`, desde la tarea 2). Con una conexión, una consulta mínima, como la de buscar la cuenta al iniciar sesión, **esperó 884 ms** detrás de la consulta pesada. Con 4 conexiones esperó **10 ms** | Confirmado: todo hace fila |

## Explicación más probable

1. El servidor atiende a todos con **una sola conexión a la base**, así que las consultas hacen fila.
2. Algunas pantallas de usuarios y permisos corren una consulta que tarda alrededor de 1 segundo cuando hay muchas sucursales. La vista previa la corre dos veces dentro de la misma operación, y durante ese tiempo nadie más puede usar la conexión.
3. Si al mismo tiempo otra prueba inicia sesión, su consulta espera en la fila. Con varias consultas pesadas seguidas y la máquina ocupada, la espera puede pasar de 5 segundos.
4. Por qué solo en «celular»: la suite corre primero todas las pruebas de escritorio (1 a 138) y después las de celular (139 a 276). Para entonces la base de pruebas ya acumuló muchas más sucursales ficticias: empieza con 6 y termina con 190. Por eso la consulta pesada tarda más justo cuando corren las pruebas de celular.

**Lo que no está confirmado:** las corridas anteriores no guardaron los tiempos de cada petición. Por eso no se puede probar que en cada falla hubo una consulta pesada en la fila. Las 275 pruebas de esta investigación pasaron sin reintentos, así que no hubo una falla nueva que observar. Es la causa más probable, con el mecanismo comprobado, pero **no se da por resuelta**.

## En la operación real

Con las 6 sucursales reales, la consulta pesada tarda poco y la fila casi no se nota. Sin embargo, el servidor también atiende a varias personas con una sola conexión, y la consulta crece con cada sucursal nueva.

## Opciones (Falta decidir; nada de esto está programado)

- **A. Más de una conexión por servidor** (por ejemplo, 3 o 5). Es el cambio más pequeño. Antes hay que confirmar con la documentación de Neon y Vercel cuántas conexiones admite el plan actual. **Debe hacerse sin costo.**
- **B. Hacer rápida la consulta del resumen de permisos**, con el mismo resultado: los mismos permisos, sucursales y límites, comprobado con las pruebas existentes. No cambia ninguna regla.
- **C. Ambas.**

En cualquiera: no se alargan los tiempos de espera de las pruebas, no se quitan comprobaciones y no se depende de reintentos.

## Cómo repetir la medición

Con la base local de pruebas y el servidor corriendo contra ella:

```
DATABASE_URL=postgres://postgres@127.0.0.1:5433/e2e BASE_URL=http://127.0.0.1:3100 node scripts/medir-inicio-sesion.mjs
```

El script solo acepta una base local. Crea sus propias cuentas ficticias e imprime, por perfil, cuánto tarda iniciar sesión hasta ver el inicio.

## Opción B aplicada (7 dic 2026, aprobada por Dirección a las 17:54)

Sin cambiar permisos ni reglas: `tiene_permiso` sigue siendo la regla. La función nueva `permisos_por_sucursal` (migración 0068) calcula de una sola vez los mismos pares que `tiene_permiso` daría para cada permiso de sucursal en cada sucursal. El resumen de permisos la usa en lugar de llamar a `tiene_permiso` unas 11,000 veces.

**Resultados iguales:**
- En la base de pruebas poblada (206 sucursales), para 135 cuentas de todo tipo, `tiene_permiso` y la función nueva dan los mismos 305,641 pares, con 0 diferencias. Las cuentas incluyen restricciones, facultades, alcance general, accesos vencidos o revocados y cuentas inactivas.
- La pantalla completa, antes y después, dio el mismo resultado para 133 cuentas: 0 diferencias.
- La prueba nueva `permisos-por-sucursal.test.ts` compara la regla y la función combinación por combinación, con escenarios armados a propósito. Si se quita de la función la regla de restricciones, la prueba falla (187 permisos de más).

**Tiempos (194 sucursales):**

| | Antes | Después |
|---|---|---|
| Resumen de permisos de una persona, promedio | 1,000 ms | 55 ms |
| Resumen de permisos de una persona, máximo | 1,274 ms | 96 ms |
| Consultas de más de 250 ms durante la suite completa | 162 de este tipo (124 s) | 0 de este tipo; 4 de otro tipo (1.1 s) |
| Duración de la suite de navegador local | ~10.5 min | 7.1 min |

**Hallazgo adicional: compilación JIT.** PostgreSQL compila una consulta (JIT) cuando estima que será costosa. La primera versión del cambio seguía tardando unos 450 ms, de los cuales 433 ms eran esa compilación y 4 ms el trabajo real. Se escribió la consulta de modo que la base estime bien su costo, y ya no se compila. **No se cambió ninguna configuración de la base.** Otras consultas con costo estimado alto podrían tener el mismo efecto. Queda anotado para revisarlo aparte.

**Lo que sigue sin confirmar:** que esta consulta explique todas las fallas por tiempo de espera. El servidor sigue usando una sola conexión (opción A, sin decidir). Si vuelve a aparecer una falla por tiempo de espera, se investiga con el registro de consultas lentas, sin alargar los tiempos de espera de las pruebas.
