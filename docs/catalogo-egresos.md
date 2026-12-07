# Catálogo operativo de egresos (decisión 9 del bloque 6)

Estado: **Propuesta**, revisada por Dirección el 7 dic 2026 (11:46, 11:50 y 12:20). Dirección aprobó como base la estructura y los ajustes del 7 dic. Las reglas marcadas **Acordado** ya no requieren otra aprobación. **No se ha programado ni cargado nada.** Mientras tanto siguen las cinco categorías «(de prueba)».

Este es el **catálogo operativo de egresos**: clasifica las salidas de dinero para operar y comparar sucursales. **No es contabilidad.** No genera asientos, cargos ni abonos, no calcula utilidad y no decide cómo se contabiliza nada. Más adelante se vinculará con el catálogo contable completo; esa correspondencia se diseña aparte.

## 1. Estructura

- Tres niveles: **grupo → cuenta principal → subcuenta**, con código `GG.CC.SS`. Solo se registra en subcuentas; los niveles superiores agrupan.
- **Catálogo común** a todas las sucursales. La sucursal es un dato aparte: «Electricidad» es la misma subcuenta en Tenango y en Santiago, y la sucursal permite comparar sus importes.
- **Tipo de egreso (naturaleza operativa).** Cada grupo pertenece a uno de estos tipos, que se mantienen separados:

| Bloque de códigos | Tipo de egreso |
|---|---|
| 10–49 | Gastos operativos |
| 50–59 | Compras de equipo y obras |
| 60–69 | Mercancía para venta |
| 70–79 | Impuestos y contribuciones |
| 80–89 | Depósitos recuperables y otros movimientos patrimoniales |
| 99 | Por clasificar |
| 00 | Categorías de prueba (solo entorno de pruebas) |

  **Acordado:** el tipo de egreso organiza y separa los movimientos, pero **no determina automáticamente su tratamiento contable** ni sirve para calcular utilidad. Por ejemplo, que una compra esté clasificada como equipo no basta para decidir cómo se contabiliza.

## 2. Jerarquía propuesta

Las subcuentas marcadas con **[P]** piden el periodo que cubren (sección 5). Las marcadas con **[R]** son de acceso restringido (sección 4).

**Gastos operativos**
- **10 Operación del gimnasio**
  - 10.01 Limpieza e higiene: 10.01.01 Productos de limpieza · 10.01.02 Consumibles sanitarios · 10.01.03 Utensilios de limpieza
  - 10.02 Agua potable y consumibles de atención (no mercancía para venta): 10.02.01 Agua en garrafón · 10.02.02 Vasos y desechables · 10.02.03 Otros consumibles de atención interna
- **11 Administración**
  - 11.01 Papelería e insumos de oficina: 11.01.01 Papelería · 11.01.02 Tóner y tinta · 11.01.03 Otros consumibles administrativos
- **12 Personal**
  - 12.01 Sueldos y remuneraciones **[R]**: 12.01.01 Sueldos [P] · 12.01.02 Bonos [P] · 12.01.03 Comisiones laborales [P] · 12.01.04 Otras remuneraciones [P]
  - 12.02 Uniformes y artículos de trabajo: 12.02.01 Uniformes · 12.02.02 Gafetes e identificaciones · 12.02.03 Artículos de trabajo
- **13 Instalaciones**
  - 13.01 Renta del inmueble: 13.01.01 Renta del local [P] (el depósito en garantía va en 80)
- **14 Servicios del local**
  - 14.01 Servicios básicos y comunicaciones: 14.01.01 Electricidad [P] · 14.01.02 Agua y drenaje [P] · 14.01.03 Gas [P] · 14.01.04 Internet [P] · 14.01.05 Telefonía [P]
- **15 Mantenimiento** (reparar y conservar; comprar nuevo va en 50)
  - 15.01 Mantenimiento y reparación del inmueble: 15.01.01 Plomería · 15.01.02 Instalaciones eléctricas · 15.01.03 Pintura de conservación · 15.01.04 Cerrajería · 15.01.05 Vidrios y cancelería · 15.01.06 Otras reparaciones del inmueble
  - 15.02 Mantenimiento y reparación de aparatos: 15.02.01 Mantenimiento preventivo · 15.02.02 Servicio correctivo · 15.02.03 Refacciones · 15.02.04 Cables y bandas · 15.02.05 Lubricación · 15.02.06 Tapizado
  - 15.03 Mantenimiento y reparación de equipo tecnológico: 15.03.01 Computadoras e impresoras · 15.03.02 Cámaras · 15.03.03 Lectores y control de acceso
- **16 Tecnología**
  - 16.01 Software y servicios digitales: 16.01.01 Open Desk [P] · 16.01.02 Alojamiento de la plataforma [P] · 16.01.03 Almacenamiento [P] · 16.01.04 Dominios [P] · 16.01.05 Otras suscripciones [P]
- **17 Servicios externos** (las reparaciones van en 15 aunque las haga un proveedor externo)
  - 17.01 Honorarios y servicios profesionales: 17.01.01 Contabilidad · 17.01.02 Asesoría legal · 17.01.03 Otros servicios especializados
- **18 Comercial**
  - 18.01 Publicidad, marketing y eventos: 18.01.01 Publicidad digital · 18.01.02 Material impreso · 18.01.03 Diseño y fotografía · 18.01.04 Promociones · 18.01.05 Eventos
- **19 Logística**
  - 19.01 Transporte, combustible y envíos: 19.01.01 Traslados del negocio · 19.01.02 Combustible (nota obligatoria con su uso) · 19.01.03 Paquetería y fletes
- **20 Protección y cumplimiento**
  - 20.01 Seguridad, salud y protección civil: 20.01.01 Botiquín · 20.01.02 Extintores · 20.01.03 Señalización · 20.01.04 Vigilancia
  - 20.02 Seguros: 20.02.01 Seguro del inmueble [P] · 20.02.02 Seguro de equipo [P] · 20.02.03 Otras coberturas [P]
  - 20.03 Permisos, licencias y derechos: 20.03.01 Trámites y renovaciones
- **21 Financiero**
  - 21.01 Comisiones y servicios bancarios: 21.01.01 Comisiones de terminal · 21.01.02 Comisiones por transferencias · 21.01.03 Manejo de cuenta · 21.01.04 Otros cargos bancarios

**Compras de equipo y obras**
- **50 Equipo e inversiones**
  - 50.01 Compra de aparatos y accesorios deportivos: 50.01.01 Máquinas y caminadoras · 50.01.02 Mancuernas, discos y barras · 50.01.03 Bancos · 50.01.04 Accesorios
  - 50.02 Mobiliario y equipo de instalaciones: 50.02.01 Lockers · 50.02.02 Escritorios y sillas · 50.02.03 Ventiladores y otros equipos del local
  - 50.03 Equipo tecnológico y control de acceso: 50.03.01 Computadoras e impresoras · 50.03.02 Cámaras · 50.03.03 Torniquetes y lectores · 50.03.04 Instalación
  - 50.04 Obras, adecuaciones y ampliaciones: 50.04.01 Construcción · 50.04.02 Remodelaciones · 50.04.03 Ampliaciones · 50.04.04 Trabajos de apertura

**Mercancía para venta**
- **60 Productos para venta**
  - 60.01 Compra de mercancía para venta: 60.01.01 Suplementos · 60.01.02 Bebidas · 60.01.03 Ropa · 60.01.04 Otros productos

**Impuestos y contribuciones**
- **70 Fiscal** (por concepto y periodo, sin volver a sumar impuestos ya incluidos en una compra)
  - 70.01 Impuestos y contribuciones: 70.01.01 Impuestos federales [P] · 70.01.02 Impuestos estatales [P] · 70.01.03 Impuestos y derechos municipales [P] · 70.01.04 Cuotas de seguridad social [P]

**Depósitos recuperables**
- **80 Otros movimientos patrimoniales**
  - 80.01 Depósitos en garantía (separados de la renta y de los gastos operativos): 80.01.01 Depósito de arrendamiento · 80.01.02 Otros depósitos recuperables

**Por clasificar**
- **99 Excepciones**
  - 99.01 Otros · por clasificar: 99.01.01 Otros · por clasificar (explicación obligatoria y revisión de Dirección)

**Pruebas (solo entorno de pruebas)**
- **00 Categorías de prueba**: las cinco actuales («Limpieza (de prueba)», «Agua (de prueba)», «Mantenimiento (de prueba)», «Papelería (de prueba)», «Otros (de prueba)»).

Renta, remuneraciones, impuestos y comisiones bancarias se incluyen para **registrar sus movimientos**. Eso no implementa nómina, cálculo fiscal ni contabilidad. Cuando lleguen esos módulos, se ligarán a los movimientos ya registrados por su clave, sin volver a crearlos.

Anticipos, cambio devuelto, reembolsos, retiros, depósitos bancarios y transferencias entre cajas **conservan sus propios movimientos**. No son categorías de egreso y no vuelven a sumar el gasto original.

## 3. Administración del catálogo y su historia

**Acordado (7 dic 2026, 11:50):**
- Solo **Dirección con alcance general** administra el catálogo: crea grupos, cuentas principales y subcuentas desde la plataforma cuando surge un concepto nuevo, y también renombra y desactiva. Cada cambio lleva vista previa, motivo e historial.
- **Los códigos los asigna la plataforma**: son únicos y **nunca se reutilizan**, ni siquiera los de cuentas desactivadas. Un grupo nuevo toma el siguiente código libre del bloque de su tipo de egreso.
- **Cada partida conserva el código, el nombre y la ruta con que se registró.** Renombrar no reescribe operaciones anteriores. Consultar con la clasificación actual sería una vista distinta y claramente identificada («Con la clasificación de hoy»).
- **Las subcuentas no se mueven:** se crea una nueva en el lugar correcto y se desactiva la anterior.
- **Desactivar** un grupo o una cuenta impide nuevas selecciones en todo lo que tiene debajo, sin borrar registros.

**Acordado (12:20): una solicitud pendiente cuya subcuenta se desactiva.** Se comporta como hoy con las categorías:
- La solicitud conserva su subcuenta tal como se registró y puede autorizarse, rechazarse, pagarse y comprobarse sin cambios.
- Quien autoriza ve el aviso «Subcuenta desactivada después de la solicitud».
- Si alguien la **corrige** (versión nueva), debe elegir una subcuenta activa.
- Lo ya registrado nunca se reclasifica solo.

## 4. Acceso restringido (remuneraciones y otras cuentas marcadas)

**Acordado (7 dic 2026, 12:20):**
- **Las remuneraciones no se mezclan con otras compras.** Una solicitud con una partida restringida solo puede llevar partidas restringidas; la plataforma rechaza la mezcla con el mensaje «Las remuneraciones van en una solicitud aparte».
- **Dirección general puede marcar otras cuentas como restringidas**, con vista previa, motivo e historial. **Quitar la restricción** también exige confirmación expresa en la vista previa, porque desde ese momento lo registrado ahí queda visible para quien consulta los gastos.
- **Se permiten remuneraciones en efectivo**, pero solo las paga la **responsable vigente del lugar** (bolsa o cajón) que además tenga el **permiso expreso**. Ese permiso **nunca se da automáticamente**. Antes de programarlo, se presenta a Dirección cómo cuadra la caja (abajo).

**Propuesta: permiso «Consultar egresos restringidos».**
- **Quién lo otorga y lo quita:** solo **Dirección general**, la misma que administra el catálogo y marca las cuentas restringidas. Lleva vista previa, motivo e historial que no se edita. Tener el permiso de asignar roles no basta, y nadie se lo otorga a sí mismo.
- **No viene en ningún perfil**, salvo Dirección:
  - Dirección general ve lo restringido de todas las sucursales.
  - Dirección de una sucursal ve lo restringido de esa sucursal.
  - Recepción, Encargado, Administración y Gestión administrativa solo lo tienen si Dirección general se lo otorga a esa persona.
- **Alcance de cada otorgamiento:** sucursales (una, varias o todas), cuentas restringidas que cubre (todas o algunas, por ejemplo solo 12.01) y vigencia con inicio y fin opcional. Se revoca en cualquier momento y el efecto es inmediato. Lo que alguien ya descargó antes no se puede recuperar, así que la vista previa lo advierte.
- **Qué permite:** ver los egresos restringidos dentro de su alcance, en pantalla, búsquedas, bandejas, comprobantes, historiales, Excel y PDF.
- **Qué no permite por sí solo:** solicitar, autorizar, pagar ni comprobar. Para eso hace falta además el permiso o la facultad normal de esa acción, y para pagar en efectivo, ser la responsable vigente del lugar.
- **Quién tiene el permiso** se ve en la ficha de la persona y en «Tus accesos vigentes». Que alguien lo tenga no es información restringida; lo restringido son los movimientos.
- Si nadie con el permiso tiene facultad para autorizar en esa sucursal, la solicitud queda pendiente y llega a Dirección.

**Propuesta: cómo cuadra la caja sin revelar beneficiarios ni detalles salariales.**
- El efectivo se mueve igual que cualquier gasto pagado de la bolsa: **la salida baja el esperado una sola vez**. En el cajón se registra, y su esperado sigue sin calcularse mientras falten los datos de Open Desk.
- **Quien no tiene el permiso** ve en el turno, en el cierre, en el reporte de caja, en Excel y en PDF **un solo renglón agregado**: «Salidas restringidas · $X». No ve cuántas son, ni claves, concepto, subcuenta, periodo, persona, proveedor, nota ni comprobantes. Así puede cuadrar sin conocer ningún pago individual.
- **Quien tiene el permiso** ve el detalle de cada salida.
- El conteo a ciegas, las diferencias y el cierre no cambian. Si una diferencia se relaciona con una salida restringida, quien no tiene el permiso ve «Relacionada con una salida restringida».
- Límite que hay que conocer: si en un turno hubo **una sola** salida restringida, el renglón agregado muestra su importe, aunque no a quién se le pagó ni por qué. Es inevitable si la caja tiene que cuadrar en efectivo; la alternativa es pagarla por transferencia.
- Ejemplo ficticio. Turno de Tenango: contado al abrir $0, cobros en efectivo $3,000, gasto de limpieza $200 y un pago restringido de $1,500.
  - Sin el permiso se ve: Entradas $3,000 · Gastos pagados $200 · **Salidas restringidas $1,500** · Esperado **$1,300**.
  - Con el permiso, además, el detalle: «12.01.01 Sueldos · 16–30 nov · $1,500», con su clave y su comprobante.
- **Clave aparte** para egresos restringidos (por ejemplo, `TEN-R1`), para que los huecos en la numeración de los gastos visibles (TEN-G…) no delaten que existe un pago restringido. Cambia la regla de la clave (TEN-G1) solo para lo restringido, así que necesita aprobación de Dirección.
- Los egresos restringidos **no se pagan con anticipo**: se pagan directamente. Así se evita que el aviso de anticipo vencido o «Fuera de caja» revele algo.
- Pruebas: cada salida (turno, cierre, reporte de caja, Excel, PDF, búsqueda, bandeja, historial, enlace directo) se comprobará con una cuenta sin el permiso y con otra que sí lo tenga.

## 5. Periodo que cubre

**Acordado:**
- El periodo se captura con **fecha inicial y fecha final** (puede ser una quincena, un mes o un año).
- Es un dato separado de la fecha del pago y de la de registro, y no cambia por sí solo cómo se calcula el reporte actual.
- **Es obligatorio** en renta (13.01), servicios (14.01), remuneraciones (12.01), seguros (20.02), suscripciones (16.01) e impuestos (70.01), las subcuentas marcadas [P]. En las demás es opcional (12:20).

**Propuesta:**
- Se captura por partida, porque un solo pago puede cubrir periodos distintos.
- La fecha inicial no puede ser posterior a la final.
- Al crear una subcuenta, Dirección general indica si pide periodo.

## 6. Partidas y pagos

**Acordado:**
- Una compra puede desglosarse en varias subcuentas.
- Sigue siendo **una sola compra**, con una autorización, un pago y, si aplica, un anticipo y un reembolso.
- **Lo solicitado** se desglosa al solicitar, y las partidas suman exactamente el importe solicitado.
- **Lo realmente pagado** se desglosa al pagar, o al comprobar un anticipo, y sus partidas suman exactamente lo pagado o lo comprobado. Nunca se reparte en forma proporcional supuesta.
- El reporte de un gasto pagado distribuye lo **pagado** según ese desglose real.
- Ejemplo: se solicitan $800 (Limpieza $500, Papelería $300) y se pagan $750 con un ticket de Limpieza $480 y Papelería $270. El reporte muestra **$480 y $270 = $750**.

**Acordado (12:20):**
- Si se paga **el mismo importe**, el formulario propone el desglose existente y quien paga **debe confirmarlo** contra el comprobante, sin capturarlo de nuevo.
- **Al pagar no se agregan subcuentas nuevas sin revisar el cambio.** Hay que distinguir:
  - **Corrección de clasificación:** se compró lo mismo, pero quedó en la subcuenta equivocada. Se corrige con reclasificación de Dirección (sección 7), sin nueva autorización.
  - **Cambio en lo que se compró:** se compró algo distinto o adicional. Puede requerir nueva autorización.

**Propuesta:**
- Con un importe distinto, quien paga captura el desglose real del comprobante, sin que la plataforma proponga uno.
- Con una sola partida, lo pagado va completo a esa subcuenta.
- **Cambio en lo comprado, antes de pagar:** quien solicitó corrige la solicitud (versión nueva) y esa versión se autoriza como cualquier otra.
- **Cambio en lo comprado, al pagar o al comprobar un anticipo:**
  - Se registra lo realmente comprado, marcado «Cambio en lo comprado · por autorizar».
  - Lo resuelve, con motivo, quien tenga facultad suficiente para el gasto, nunca quien pagó o recibió el anticipo (salvo Dirección con lo propio). Puede aprobar el cambio, o bien reclasificarlo si solo fue clasificación (esto, Dirección).
  - Mientras no se resuelva, el gasto aparece «Por revisar» y se reporta con lo realmente pagado, marcado.
  - Si se pagó más, sigue su regla actual: el excedente se autoriza aparte.
- Nunca se agrega una partida restringida a un gasto que no lo era: se rechaza y se pide una solicitud aparte.
- El excedente sigue su regla actual: otra solicitud de la misma compra.
- Los límites, el acumulado diario y la compra dividida siguen usando el total, como hoy.
- Los gastos ya registrados quedan como una sola partida, con su categoría y su clasificación original.
- Mientras un gasto no se paga, el reporte usa el desglose solicitado e indica su estado.

## 7. Reclasificación

**Acordado:**
- Solo Dirección reclasifica, con motivo.
- El historial conserva la clasificación anterior y la nueva.
- No cambia importes, pagos, autorizaciones ni estados.
- Un reporte con corte anterior a la reclasificación conserva lo que se sabía entonces.

**Propuesta:**
- Se reclasifica por partida.
- «Otros · por clasificar» pide explicación al registrar y aparece en una bandeja de Dirección («Por clasificar») hasta que se reclasifica o se confirma.
- Si se reclasifica hacia una cuenta restringida, el gasto queda restringido desde ese momento. Hacia afuera de una cuenta restringida, solo con confirmación expresa en la vista previa.

## 8. Categorías de prueba

**Acordado:** las cinco categorías de prueba y sus registros se conservan y **siguen pudiendo usarse** mientras se prueba, claramente identificadas como «(de prueba)» en el grupo 00. No se convierten en reales ni se reclasifican los ejemplos automáticamente. En producción no se cargan.

## 9. Vínculo futuro con el catálogo contable (se diseña aparte)

Más adelante, cada subcuenta podría vincularse a una o varias cuentas del catálogo contable, con fecha de vigencia. Ese vínculo lo definirá quien lleve la contabilidad. El tipo de egreso solo sirve como referencia para organizar esa revisión y no decide nada automáticamente.

## 10. Falta decidir antes de cargar el catálogo real

Resueltos el 7 dic a las 12:20: remuneraciones en efectivo, otras cuentas restringidas, subcuentas con periodo, desglose al pagar el mismo importe, cambios al pagar, y conservar por ahora los nombres de mercancía (60.01) e impuestos (70.01), sin cálculos contables ni fiscales.

Siguen pendientes de revisión de Dirección (sección 4 y 6):
1. El alcance del permiso «Consultar egresos restringidos» y que solo lo otorgue Dirección general.
2. Cómo cuadra la caja con el renglón agregado «Salidas restringidas».
3. La clave aparte para lo restringido (`TEN-R1`).
4. Que lo restringido no se pague con anticipo.
5. Cómo se resuelve un «Cambio en lo comprado».

## 11. Orden de PR (cada uno abierto hasta su revisión; después de #96, #97 y #98)

1. **Plan:** este documento (en #95).
2. **Estructura:**
   - Grupos, cuentas, subcuentas, tipos de egreso, códigos automáticos sin reutilizar, historial de nombres y marcas de restringida y de periodo.
   - Las cinco categorías de prueba pasan al grupo 00, utilizables.
   - Sin cargar el catálogo real.
3. **Pantalla «Catálogo de egresos»** para Dirección general: crear, renombrar y desactivar con vista previa, motivo e historial.
4. **Acceso restringido**: el permiso que otorga Dirección general, las cuentas marcadas, la prohibición de mezclar y el ocultamiento en todas las salidas, con pruebas por cada salida. Va antes de que exista cualquier partida restringida. El pago en efectivo con el renglón agregado en caja va en su propio PR, después del desglose al pagar (6), y solo después de que Dirección revise la propuesta de cuadre.
5. **Partidas en la solicitud**, con código, nombre y ruta conservados y el periodo que cubre. Los gastos existentes quedan como una partida.
6. **Desglose real** al pagar y al comprobar anticipos.
7. **Reporte jerárquico** por tipo, grupo, cuenta y subcuenta, con sucursal, periodo y corte, en pantalla, Excel y PDF, más la vista aparte «Con la clasificación de hoy».
8. **Reclasificación** y bandeja «Por clasificar».
9. **Carga del catálogo real**, solo después de presentar a Dirección los puntos pendientes y recibir su revisión.
