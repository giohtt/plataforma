# Catálogo operativo de egresos (decisión 9 del bloque 6)

Estado: **Propuesta**, revisada por Dirección el 7 dic 2026 (11:46 y 11:50). Dirección aprobó como base la estructura y los ajustes del 7 dic. Las reglas marcadas **Acordado** ya no requieren otra aprobación. **No se ha programado ni cargado nada.** Mientras tanto siguen las cinco categorías «(de prueba)».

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
  - 20.03 Permisos, licencias y derechos: 20.03.01 Trámites y renovaciones [P]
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

**Propuesta: una solicitud pendiente cuya subcuenta se desactiva.** Se comporta como hoy con las categorías:
- La solicitud conserva su subcuenta tal como se registró y puede autorizarse, rechazarse, pagarse y comprobarse sin cambios.
- Quien autoriza ve el aviso «Subcuenta desactivada después de la solicitud».
- Si alguien la **corrige** (versión nueva), debe elegir una subcuenta activa.
- Lo ya registrado nunca se reclasifica solo.

## 4. Acceso restringido: remuneraciones

**Propuesta**
- Las cuentas marcadas como **restringidas** (12.01 Sueldos y remuneraciones) solo las ven **Dirección** y las personas a quienes Dirección autorice expresamente, con un permiso propio («Consultar egresos restringidos»), por sucursal, con motivo e historial. Consultar los gastos de la sucursal **no basta**.
- Solo quien tiene ese permiso puede **solicitar, autorizar, pagar o comprobar** en una cuenta restringida. Sin él, esas subcuentas no aparecen para elegir.
- **No se mezclan.** Una solicitud con una partida restringida solo puede llevar partidas restringidas: la plataforma rechaza la mezcla. Si se permitiera mezclar, el total menos las partidas visibles revelaría el importe restringido. Ejemplo: «Uniformes $400 + Sueldos $3,000» se rechaza con el mensaje «Las remuneraciones van en una solicitud aparte».
- **Un gasto restringido queda oculto completo** para quien no tiene el permiso: listas, búsquedas, bandejas, «Nuevo para ti», avisos, comprobantes y fotos, historiales, alerta de compra dividida, reporte de gastos, Excel y PDF. Tampoco se ve por enlace directo: la respuesta es «No encontrada», como cualquier sucursal ajena.
- **Totales:** quien no tiene el permiso ve sus reportes de gastos sin los movimientos restringidos, con la leyenda fija «No incluye egresos de acceso restringido». La leyenda aparece siempre, haya o no movimientos restringidos, para no revelar que existen.
- Las pruebas comprobarán cada una de esas salidas con una cuenta sin el permiso.

## 5. Periodo que cubre

**Acordado:** el periodo se captura con **fecha inicial y fecha final** (puede ser una quincena, un mes o un año). Es un dato separado de la fecha del pago y de la de registro. No cambia por sí solo cómo se calcula el reporte actual.

**Propuesta:**
- Se captura por partida, porque un solo pago puede cubrir periodos distintos.
- Es obligatorio en las subcuentas marcadas [P] y opcional en las demás. Al crear una subcuenta, Dirección indica si lo pide.
- La fecha inicial no puede ser posterior a la final.

## 6. Partidas y pagos

**Acordado:**
- Una compra puede desglosarse en varias subcuentas.
- Sigue siendo **una sola compra**, con una autorización, un pago y, si aplica, un anticipo y un reembolso.
- **Lo solicitado** se desglosa al solicitar, y las partidas suman exactamente el importe solicitado.
- **Lo realmente pagado** se desglosa al pagar, o al comprobar un anticipo, y sus partidas suman exactamente lo pagado o lo comprobado. Nunca se reparte en forma proporcional supuesta.
- El reporte de un gasto pagado distribuye lo **pagado** según ese desglose real.
- Ejemplo: se solicitan $800 (Limpieza $500, Papelería $300) y se pagan $750 con un ticket de Limpieza $480 y Papelería $270. El reporte muestra **$480 y $270 = $750**.

**Propuesta:**
- Si se paga exactamente lo solicitado, el formulario propone el mismo desglose y quien paga lo **confirma** contra el comprobante. Si el importe es distinto, captura el desglose real y la plataforma no lo propone.
- Con una sola partida, lo pagado va completo a esa subcuenta.
- Al pagar solo se distribuye entre las subcuentas solicitadas. Un concepto distinto se corrige con reclasificación de Dirección.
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

1. **Remuneraciones pagadas en efectivo** (bolsa o cajón). La caja necesita el importe para cuadrar, y quien paga lo ve. Opciones:
   - **A.** No permitir efectivo para cuentas restringidas: solo transferencia o tarjeta.
   - **B.** Permitirlo. La caja muestra «Salida restringida · $X», con la clave y sin concepto, subcuenta ni persona. Solo puede pagarla una responsable que tenga el permiso de acceso restringido.
2. **Otras cuentas restringidas:** si, además de 12.01, Dirección puede marcar otras como restringidas (por ejemplo, 17.01.02 Asesoría legal).
3. **Subcuentas que piden periodo:** revisar las marcadas [P].
4. **Desglose al pagar el mismo importe:** confirmar contra el comprobante el desglose propuesto, o capturarlo siempre desde cero.
5. **Concepto distinto al pagar:** distribuir solo entre las subcuentas solicitadas y corregir con reclasificación, o permitir agregar otra subcuenta al pagar.
6. **Nombres y códigos finales** de la lista, en especial 60.01 (productos que realmente se venden) y 70.01 (cómo identificar cada impuesto).

## 11. Orden de PR (cada uno abierto hasta su revisión; después de #96, #97 y #98)

1. **Plan:** este documento (en #95).
2. **Estructura:**
   - Grupos, cuentas, subcuentas, tipos de egreso, códigos automáticos sin reutilizar, historial de nombres y marcas de restringida y de periodo.
   - Las cinco categorías de prueba pasan al grupo 00, utilizables.
   - Sin cargar el catálogo real.
3. **Pantalla «Catálogo de egresos»** para Dirección general: crear, renombrar y desactivar con vista previa, motivo e historial.
4. **Acceso restringido**: permiso propio, prohibición de mezclar y ocultamiento en todas las salidas, con pruebas por cada salida. Va antes de que exista cualquier partida restringida.
5. **Partidas en la solicitud**, con código, nombre y ruta conservados y el periodo que cubre. Los gastos existentes quedan como una partida.
6. **Desglose real** al pagar y al comprobar anticipos.
7. **Reporte jerárquico** por tipo, grupo, cuenta y subcuenta, con sucursal, periodo y corte, en pantalla, Excel y PDF, más la vista aparte «Con la clasificación de hoy».
8. **Reclasificación** y bandeja «Por clasificar».
9. **Carga del catálogo real**, solo después de presentar a Dirección los puntos pendientes y recibir su revisión.
