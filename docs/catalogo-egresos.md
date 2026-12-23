# Catálogo operativo de egresos (decisión 9 del bloque 6)

Estado: **Propuesta**, revisada por Dirección el 7 dic 2026 (11:46, 11:50, 12:20, 12:41, 13:49 y 14:39). Dirección aprobó como base la estructura y los ajustes del 7 dic. Las reglas marcadas **Acordado** ya no requieren otra aprobación. **No se ha programado ni cargado nada.** Mientras tanto siguen las cinco categorías «(de prueba)».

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
- **Reactivar (acordado el 7 dic 2026, 14:39):** solo Dirección general reactiva grupos, cuentas principales y subcuentas, con vista previa, motivo e historial. Se conserva el código y no cambia ningún registro anterior. Una subcuenta solo queda disponible si su cuenta y su grupo también están activos. Reactivar un grupo o una cuenta no reactiva lo que se desactivó aparte debajo.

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

**Acordado (12:41): permiso «Consultar egresos restringidos».**
- **Ningún perfil lo recibe automáticamente, tampoco Dirección.** Dirección general lo concede **expresamente**, por cuentas restringidas (todas o algunas), sucursales (una, varias o todas) y vigencia (inicio y fin opcional). Lleva vista previa, motivo e historial que no se edita. Tener el permiso de asignar roles no basta.
- **Dirección general puede otorgárselo a sí misma** con el mismo otorgamiento expreso. Así **Dirección general tiene acceso a todo**: todas las cuentas, todas las sucursales y sin fecha de fin, con registro de cuándo y por qué. La plataforma siempre permite a Dirección general hacer ese otorgamiento propio, de modo que nunca queda fuera.
- Al marcar una cuenta como restringida, la vista previa avisa si quien la marca todavía no tiene acceso a ella.
- **Consultar no permite por sí solo autorizar, pagar ni descargar.** Para eso se necesitan también la facultad o el permiso de esa acción. Excel y PDF siguen pidiendo su **permiso de descarga independiente**.
- Se revoca en cualquier momento con efecto inmediato. Lo que alguien descargó antes no se puede recuperar, y la vista previa lo advierte.
- Quién tiene el permiso se ve en la ficha de la persona y en «Tus accesos vigentes»; lo restringido son los movimientos, no el permiso.

**Acordado (12:41): cuadre de caja.**
- Quien no tiene el permiso ve **un solo renglón agregado, «Salidas restringidas · $X»**, sin beneficiarios, claves ni detalles, en el turno, el cierre, el reporte de caja, Excel y PDF. Quien sí lo tiene ve el detalle.
- Dirección entiende que, si en un turno hubo una sola salida restringida, su importe puede deducirse.
- En la **bolsa**, la salida baja el esperado una sola vez. En el **cajón** se registra sin inventar un esperado mientras falten los datos de Open Desk.
- El conteo a ciegas, las diferencias y el cierre no cambian. Una diferencia relacionada se muestra como «Relacionada con una salida restringida».
- **Se conservan las claves existentes** (TEN-G…). Una clave aparte para lo restringido **no está aprobada**.

**Acordado (13:49): un gasto que se vuelve restringido después de registrado** (por reclasificación o porque Dirección general marca su cuenta):
- **No se crea otro gasto ni otro pago.** Conserva su clave, sus versiones, su autorización, su pago y sus comprobantes, tal como están.
- La vista previa muestra cuántos gastos y partidas quedan restringidos, de qué sucursales, y qué personas dejan de verlos. También advierte que lo descargado antes no se puede recuperar.
- **Desde ese momento**, para quien no tiene el permiso:
  - El gasto desaparece de listas, búsquedas, bandejas, avisos y enlaces directos («No encontrada»).
  - En su historial y en el de la caja aparece solo como restringido, sin concepto, subcuenta ni importe individual.
  - En la caja, su salida pasa al renglón agregado «Salidas restringidas», y el cuadre del turno no cambia.
  - Los archivos nuevos (Excel y PDF), **aunque el corte sea anterior**, ya no lo detallan; llevan la leyenda «No incluye egresos de acceso restringido».
  - El acceso se evalúa al consultar; la clasificación, al corte.
- Quien tiene el permiso sigue viendo todo, incluido el historial de cuándo y por qué quedó restringido. **Ocultar no es borrar:** el historial completo se conserva.
- **Los permisos vigentes protegen también las consultas y descargas con corte anterior**: lo que hoy está restringido no se detalla a quien no tiene el permiso, aunque el corte sea de antes de la restricción.
- **Hacia afuera** (quitar la restricción o reclasificar fuera de ella) exige confirmación expresa y muestra lo que quedará visible.
- Como las claves se conservan, puede notarse un hueco en la numeración TEN-G; no revela el concepto ni el importe.

**Acordado (13:49): acceso de Dirección general.** La cuenta Dirección (prueba) tiene Dirección en todas las sucursales (registrado el 19 nov 2026). No se crea otra cuenta ni se cambian sus perfiles. Cuando exista el permiso, Dirección general se lo otorga expresamente a sí misma con la guía paso a paso.

**Programado (8 dic 2026, 16:48; PR #112, abierto para revisión):** la pantalla del catálogo permite a Dirección general marcar y desmarcar cuentas principales. La vista previa muestra:
- cuántos gastos quedan afectados y de qué sucursales;
- quiénes dejan de verlos (o vuelven a verlos) y quiénes tienen acceso;
- las obligaciones en curso;
- un aviso si quien marca todavía no tiene acceso;
- la advertencia de que lo descargado antes no se recupera.

Marcar y desmarcar piden motivo y quedan en el historial; desmarcar exige además una confirmación expresa. La base lo exige aunque se salte la pantalla. Las categorías de prueba no se marcan.

**Falta decidir:** si un egreso restringido puede pagarse con **anticipo**. No está aprobado prohibirlo. Si se permite, habría que mostrar «Fuera de caja» y el aviso de anticipo vencido sin revelar el detalle.

**Pruebas:** cada salida (turno, cierre, reporte de caja, Excel, PDF, búsqueda, bandeja, historial y enlace directo) se comprobará con una cuenta sin el permiso y con otra que sí lo tenga.

## 5. Periodo que cubre

**Acordado:**
- El periodo se captura con **fecha inicial y fecha final** (puede ser una quincena, un mes o un año).
- Es un dato separado de la fecha del pago y de la de registro, y no cambia por sí solo cómo se calcula el reporte actual.
- **Es obligatorio** en renta (13.01), servicios (14.01), remuneraciones (12.01), seguros (20.02), suscripciones (16.01) e impuestos (70.01), las subcuentas marcadas [P]. En las demás es opcional (12:20).

**Acordado (17 dic 2026, 14:14):**
- El periodo se captura **por partida**.
- La fecha inicial es igual o anterior a la final. Puede cubrir fechas futuras, por ejemplo una renta anticipada.
- Dirección general indica «Requiere periodo» al crear una subcuenta y puede cambiarlo después desde el catálogo, con vista previa, motivo e historial. Se mantienen como obligatorias las subcuentas acordadas el 7 dic.
- Activar «Requiere periodo» no modifica ni invalida solicitudes anteriores. Al corregirlas se aplican las reglas vigentes y se conserva la versión anterior.
- El periodo capturado no calcula por sí solo el gasto contable de cada mes.

**Programado (PR 5, abierto para revisión):** periodo por partida; la marca «Requiere periodo» en el catálogo; código, nombre y ruta históricos en cada partida; los gastos existentes quedan con una partida por su importe, sin periodo. **Varias partidas siguen bloqueadas** en la base hasta que el pago y la comprobación de anticipos conserven el desglose real (PR 6).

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

**Acordado (21 dic 2026, 09:30) — importe distinto:**
- Quien paga captura el desglose real del comprobante. No hay reparto proporcional automático.
- Con una sola partida, todo lo pagado va a esa subcuenta.
- Las partidas suman exactamente lo pagado.
- Una reducción de precio por comprar lo mismo no implica por sí sola «Cambio en lo comprado».
- Si cuesta más de lo autorizado, se conserva el circuito del excedente.

**Acordado (12:41):**
- **Cambio real que aún no se paga:** requiere **nueva autorización antes de entregar dinero**. Quien solicitó corrige la solicitud (versión nueva) y esa versión se autoriza como cualquier otra.
- **Cambio real ya pagado** (al pagar o al comprobar un anticipo): se registra lo que ocurrió y queda **«Cambio en lo comprado · por revisar»** para revisión posterior. **No se presenta como autorización previa** ni vuelve a descontar el dinero.

**Acordado (17 dic 2026, 14:14):**
- Cada partida guarda su código, su nombre y su ruta históricos, además del periodo capturado.
- Los gastos existentes quedan con una partida por su importe, sin inventar periodos.
- Las partidas suman exactamente el total. Los límites y la compra dividida siguen revisando la compra completa.
- No se mezclan partidas restringidas con no restringidas. Si hay varias cuentas restringidas, consultar la solicitud completa exige acceso a todas ellas y a ambas sucursales; no se muestra un desglose parcial que permita deducir información oculta.
- **Remuneraciones va en una solicitud aparte:** no se mezcla con limpieza, asesoría legal ni otras compras, aunque también sean restringidas.

**Acordado (20 dic 2026, 21:41):** la marca de la cuenta principal **«Va en solicitud aparte»**.
- Solo Dirección general la indica o la quita, con vista previa, motivo e historial. Todas sus subcuentas la heredan.
- Una solicitud puede tener varias partidas de esa misma cuenta, pero ninguna de otra cuenta, aunque también sea restringida.
- Es independiente de la restricción: una cuenta puede ser restringida, ir aparte, ambas o ninguna.
- Remuneraciones la llevará cuando se cargue el catálogo real.
- Cambiarla después no reescribe lo registrado; las correcciones aplican la regla vigente y conservan la versión anterior.
- Programada en el PR 6 (migración 0075). Varias partidas siguen bloqueadas hasta completar y verificar el desglose real al pagar y al comprobar anticipos.

**Acordado (21 dic 2026, 09:30):**
- **Revisión posterior** de un «Cambio en lo comprado»:
  - La hace, con motivo, quien tenga acceso completo y facultad suficiente para la compra completa en todas las sucursales involucradas.
  - Nunca la hace quien pagó o recibió el anticipo, salvo Dirección con lo propio.
  - La reclasificación sigue siendo exclusiva de Dirección.
  - Revisar algo ya pagado nunca lo convierte en autorización previa.
- **Mientras se revisa:** el reporte incluye lo realmente pagado una sola vez, con su marca pendiente. Resolver la revisión no vuelve a sumar ni mueve dinero.
- **Partida restringida:** no se agrega a un gasto que no era restringido. Si el pago ya ocurrió, se registra con el circuito de gasto ya pagado restringido, con acceso y revisión, sin duplicar la salida.
- **Sin pagar:** el desglose solicitado aparece únicamente en «Aparte», con su estado; no entra en el total gastado.
- Estas comprobaciones se verifican en pantalla, Excel y PDF, respetando el corte.

**Programado (PR 6, parte 2, abierto para revisión; migración 0076):**
- Cada pago (directo, al comprobar un anticipo o de un gasto ya pagado) guarda su desglose real, con código, nombre, ruta y periodo, y cómo se obtuvo: una sola partida, propuesto y confirmado, o capturado.
- «Cambio en lo comprado · por revisar» cuando una línea es de una subcuenta que no estaba en lo solicitado; revisión posterior con motivo, en el detalle del gasto.
- Reporte en pantalla, Excel y PDF: la clasificación de cada fila muestra el desglose real, la vista por subcuenta reparte lo pagado según ese desglose (el total no cambia) y «Aparte» muestra el desglose solicitado. Todo respeta el corte.
- Varias partidas siguen bloqueadas. Falta la solicitud con varias partidas (solicitar, corregir y gasto ya pagado), que va en la parte 3 junto con el desbloqueo.

**Acordado (21 dic 2026, 10:31):**
1. **Excedente con varias partidas.**
   - Quien registra captura el desglose real de la compra completa y señala qué parte de cada línea es excedente. La plataforma comprueba que esa parte sume exactamente la diferencia, sin reparto proporcional.
   - El desglose completo se conserva para consultar la compra. Cada importe se suma una sola vez entre el gasto original y el excedente; no se copian las partidas completas en ambos.
   - Si el excedente se pide antes de pagar, requiere autorización antes de entregar más dinero. Si ya se pagó, conserva la fecha real y la marca correspondiente; autorizar después no cambia esa secuencia.
2. **Varias partidas desde «Mis obligaciones».**
   - Quien recibió el anticipo registra lo que compró, sus importes, la fecha y los comprobantes o el motivo de su falta, sin ver el catálogo restringido, y confirma lo que puso de su bolsillo.
   - Una persona con acceso completo y permiso para clasificar asigna las subcuentas. No modifica lo declarado; las discrepancias quedan para aclaración, con historial.
   - Mientras falte clasificar, lo pagado sí entra en el total como «Desglose por clasificar». No se usa el desglose solicitado como si fuera el real ni se duplica al completarse. Clasificar no autoriza el excedente ni su reembolso.
3. **Una partida supera lo solicitado sin superar el total.** Los importes por partida son una estimación; el límite autorizado sigue siendo el total. Si se compró lo mismo y solo cambiaron los precios, se registra el desglose real y se muestra la variación, sin pedir otra autorización. Si cambió lo comprado, aplica la revisión acordada; si fue un error de clasificación, la reclasificación es de Dirección. Siguen las reglas de remuneraciones aparte y de acceso restringido.

**Programado (PR 6, parte 3, abierto para revisión; migración 0077):**
- Desglose de la compra completa al comprobar un anticipo (`linea_comprobada`) y al pedir un excedente antes de pagar (`linea_excedente_previo`), con la parte del excedente por línea.
- Lo declarado sin acceso queda con pago «por clasificar» y sin líneas; al clasificar (`clasificacion_linea`) toman su parte el pago del gasto y, si ya se registró, el del excedente. Aclaraciones en `aclaracion_desglose`; quien lo declaró solo ve que hay una aclaración pendiente, no la nota.
- **Acordado (21 dic 2026, 11:24):** clasifica Dirección con acceso completo y alcance vigente en ambas sucursales; no se crea otro permiso por ahora. Clasificar y reclasificar quedan como acciones distintas en el historial («Clasificó lo declarado…»; la reclasificación de Dirección, en su PR, será otra acción).
- **Aclaraciones (acordado el 21 dic 2026, 11:24):**
  - **Pregunta** a quien declaró, concreta y sobre su propia declaración (puede señalar una línea), por ejemplo «¿Los $200 corresponden a dos garrafones o incluyen otro artículo?». La ve en «Mis obligaciones» junto con su línea y la responde; mientras no responda, la obligación sigue a la vista. La plataforma rechaza la pregunta si menciona una subcuenta, cuenta o grupo restringido o una clave de egreso. **Ese filtro es solo una ayuda** (21 dic 2026, 14:54): revisa nombres y claves exactos, pero no garantiza por sí solo que un texto libre no revele información sensible (por ejemplo, un monto, una descripción o un sinónimo). La responsabilidad sigue siendo de quien pregunta, y el formulario le avisa de forma destacada que ese texto lo recibirá tal cual la persona que declaró.
  - **Nota interna**, separada: solo para quien tiene acceso; quien declaró no la ve.
  - La respuesta queda registrada, una sola vez, y no reemplaza lo declarado. Pregunta, respuesta, nota y clasificación quedan en el historial.
- **Cambio en lo comprado sin subcuentas nuevas (acordado el 21 dic 2026, 11:24):** al pagar o comprobar un anticipo se puede marcar «Se compró algo distinto o adicional»; queda por revisar con la revisión acordada, aunque el total no aumente. Si solo cambiaron los precios de lo mismo, se registra la variación sin otra autorización.
- Reporte en pantalla, Excel y PDF, respetando el corte: «Desglose por clasificar» como pendiente y en la vista por subcuenta; la parte del excedente en su fila; la variación de cada partida frente a lo solicitado.
- Varias partidas siguen bloqueadas: falta la solicitud con varias partidas (solicitar, corregir y gasto ya pagado) y el desbloqueo, en la parte 4.

**Programado (PR 6, parte 4, abierto para revisión):**
- Solicitar, corregir y registrar un gasto ya pagado con varias partidas: subcuenta, importe y periodo por línea; el importe es la suma y la subcuenta de la solicitud, la de la primera partida. Sin repetir subcuenta y periodo; restricción y «Va en solicitud aparte» como en el resto del circuito.
- Una corrección conserva las partidas de cada versión anterior; «sin cambio» compara también las partidas. Los límites, el acumulado diario y la compra dividida revisan la compra completa.
- En un gasto ya pagado, el desglose del pago es igual a lo registrado.
- La pantalla ofrece «Dividir en varias subcuentas» solo cuando la plataforma habilita varias partidas; mientras exista el bloqueo, la base las rechaza con un aviso.
- Prueba del circuito completo (solicitud, corrección, autorización, pago, anticipo con excedente, gasto ya pagado y reportes), con acceso restringido e importes únicos; el desbloqueo va en su propio PR, al final.

**Unido (PR 6, desbloqueo, #118; migración 0078):** habilita varias partidas por solicitud, una vez comprobado el circuito completo. Las partidas de una versión registrada no se agregan, modifican ni borran: solo se registran junto con su versión (0078), y desde 0074 no se modifican ni se borran. Una corrección crea otra versión con sus partidas y conserva la anterior. Comprobado con una prueba (agregar a la versión vigente y a una anterior, modificar importe o subcuenta, borrar y vaciar la tabla: todo rechazado). Prueba de navegador del circuito desde las pantallas.

**Se conserva como hoy:**
- Si se pagó más, el excedente sigue su regla actual: otra solicitud de la misma compra, autorizada aparte.
- Los límites, el acumulado diario y la compra dividida siguen usando el total.
- Los gastos ya registrados quedan como una sola partida, con su categoría y su clasificación original.

## 7. Reclasificación

**Acordado:**
- Solo Dirección reclasifica, con motivo.
- El historial conserva la clasificación anterior y la nueva.
- No cambia importes, pagos, autorizaciones ni estados.
- Un reporte con corte anterior a la reclasificación conserva lo que se sabía entonces.

**Propuesta:**
- Se reclasifica por partida.
- «Otros · por clasificar» pide explicación al registrar y aparece en una bandeja de Dirección («Por clasificar») hasta que se reclasifica o se confirma.

**Acordado (12:41):** una reclasificación que cambie el acceso a la información exige revisar también esa restricción en la misma vista previa. No debe dejar datos expuestos en historiales ni en archivos nuevos (sección 4, «Un gasto que se vuelve restringido»).

## 8. Categorías de prueba

**Acordado:** las cinco categorías de prueba y sus registros se conservan y **siguen pudiendo usarse** mientras se prueba, claramente identificadas como «(de prueba)» en el grupo 00. No se convierten en reales ni se reclasifican los ejemplos automáticamente. En producción no se cargan.

## 9. Vínculo futuro con el catálogo contable (se diseña aparte)

Más adelante, cada subcuenta podría vincularse a una o varias cuentas del catálogo contable, con fecha de vigencia. Ese vínculo lo definirá quien lleve la contabilidad. El tipo de egreso solo sirve como referencia para organizar esa revisión y no decide nada automáticamente.

## Revisión en el sitio de pruebas (8 dic 2026, 10:00–10:05)

**Revisado por Dirección desde su cuenta** (Dirección (prueba), con fotos). No se guardó nada:

| Qué | Resultado |
|---|---|
| Acceso: «Dirección en todas las sucursales, incluidas las que se creen después» en «Tus accesos vigentes» | Correcto |
| La pantalla muestra solo el grupo 00 con las cinco categorías de prueba («Se puede usar») y el aviso de que el catálogo real no se ha cargado | Correcto |
| Vista previa de un grupo («Gastos operativos»): código 10 asignado por la plataforma, ubicación y aclaración de que el tipo de egreso no decide cómo se contabiliza; nada se guarda sin «Confirmar y guardar» | Correcto |
| Sin motivo no hay vista previa ni botón de confirmar; lo elegido y escrito se conserva | Correcto |
| Sin grupos reales: «Primero crea un grupo» y «Primero crea una cuenta principal»; historial «Todavía no hay cambios» y «El historial no se edita ni se borra»; sin secciones de renombrar, desactivar o reactivar | Correcto |

**Comprobado solo con pruebas automáticas** (datos ficticios, todavía no revisado en pantalla). No se probó en el sitio porque guardar ocuparía un código para siempre; se revisará al cargar el catálogo real:
- Guardar grupos, cuentas y subcuentas, y que el historial registre cada cambio con su motivo.
- Renombrar sin reescribir lo registrado, desactivar y reactivar.
- Un cambio entre la vista previa y la confirmación no se guarda.
- **Quién no puede usarlo:**
  - Encargado y Dirección de una sola sucursal **no ven el botón** y, al entrar directamente, reciben «No encontrada» (prueba de navegador). Para Recepción y Administración con alcance general, el servidor no entrega la pantalla (prueba de integración).
  - Recepción, Encargado, Dirección de una sola sucursal y Administración con alcance general **no pueden modificarlo**: el servidor rechaza la vista previa y la confirmación directa, y la base rechaza el registro aunque se salte la pantalla.

**Pendiente menor:** en la fila del grupo 00 se repite «Categorías de prueba · Categorías de prueba» (nombre y tipo). Se corrige junto con el próximo cambio de esa pantalla.

## Revisión guiada de varias partidas en el sitio de pruebas (21 dic 2026, 16:27–17:49) — comprobada

Desde «Dirección (prueba)», en Tenango y solo con categorías de prueba; sin cambiar permisos ni cargar el catálogo real.

1. **Solicitud TEN-G6** «Insumos ficticios de limpieza y papelería», con «Dividir en varias subcuentas»: Limpieza (de prueba) $500 y Papelería (de prueba) $300; importe $800.00 (suma), con código y ruta de cada partida. Una línea vacía de más no se guardó.
2. **Autorización** por Dirección (prueba), con lo propio en ambas sucursales; su cuenta ya tenía la facultad.
3. **Pago** por transferencia de $750, importe distinto: sin propuesta ni confirmación; desglose capturado Limpieza $450 (solicitado $500; −$50) y Papelería $300; sin «Cambio en lo comprado».
4. **Reporte** al corte 21 dic 2026, 5:36 p.m.: pantalla, Excel y PDF con 1 gasto y $750.00 una sola vez; por categoría Limpieza $450 y Papelería $300; TEN-G6 fuera de «Aparte»; historial con solicitud ($800), autorización y pago ($750).
5. «Autorización previa no comprobada · por revisar» en TEN-G6 sale de la regla ya acordada para transferencias del mismo día sin hora declarada; no de las partidas.

**Ajustes aprobados en esa revisión (21 dic 2026, 17:55; PR abierto para revisión):**
- Con varias partidas, la fila «Categoría» del detalle dice «Varias partidas (ver desglose: …)»; el desglose separa «lo que se pidió» de «lo que se pagó».
- Al pagar: botón «Agregar una subcuenta que no estaba en lo solicitado» (queda por revisar sin marcar nada más) y casilla «Cambió lo comprado dentro de las subcuentas solicitadas». Una diferencia de precio por comprar lo mismo conserva la variación sin otra autorización.
- Nota «Un gasto con varias partidas aparece en cada subcuenta; el total lo cuenta una vez.» en la vista por categoría de pantalla, Excel y PDF.
- El evento «Pago registrado» del historial incluye el desglose real (código, nombre histórico e importe de cada línea) cuando hay varias partidas o una subcuenta agregada, tal como estaba al corte y solo para quien tiene acceso. Los pagos de una sola partida se ven como antes; no se reescribe nada guardado.

## Capacidad de códigos (límite del esquema actual)

La capacidad depende del esquema de códigos de 2 dígitos por nivel (`GG.CC.SS`), con un bloque por tipo de egreso y sin reutilizar códigos, ni siquiera los desactivados. **No es un límite de la base de datos.** Ampliarlo sería una decisión aparte: usar los códigos libres 01–09 y 90–98 o pasar a más dígitos.

Comprobado con una prueba automática que carga, en una base temporal vacía, la forma del catálogo aprobado (26 cuentas y 91 subcuentas):

| Tipo de egreso | Bloque | Grupos del catálogo aprobado | Quedan libres |
|---|---|---|---|
| Operativo | 10–49 (40) | 12 | 28 |
| Equipo y obras | 50–59 (10) | 1 | 9 |
| Mercancía | 60–69 (10) | 1 | 9 |
| Impuestos | 70–79 (10) | 1 | 9 |
| Depósitos | 80–89 (10) | 1 | 9 |
| Por clasificar | 99 (1) | 1 | 0 |

- Hasta 99 cuentas principales por grupo y 99 subcuentas por cuenta (01–99). Lo mayor del catálogo aprobado es 3 cuentas en un grupo y 6 subcuentas en una cuenta.
- Al agotarse un bloque, la plataforma rechaza crear otro grupo de ese tipo («sin códigos»); no toma códigos de otro bloque.
- **Sitio de pruebas:** las migraciones solo crean el grupo 00 de categorías de prueba. La revisión del 8 dic se hizo sin guardar, precisamente para no ocupar códigos; su constancia está arriba («No se guardó nada»). Las pruebas automáticas usan bases propias, locales y de GitHub, que se crean y se borran en cada corrida; nunca escriben en la base del sitio.
- La carga del catálogo real y la preparación de la base de producción siguen pendientes de revisión.

## Reporte por tipo, grupo, cuenta y subcuenta (PR 7; reglas acordadas el 21 dic 2026, 18:23)

Pantalla «Gastos por tipo, grupo, cuenta y subcuenta» (`/reportes/gastos/catalogo`, enlazada desde el reporte de gastos). Usa las mismas filas, periodo (fecha del pago al proveedor), corte y acceso que el reporte de gastos; lo no pagado sigue en «Aparte».

- **Sin movimiento (acordado):** por omisión solo aparece lo que tuvo gasto. La opción «Mostrar también cuentas sin movimiento» agrega, en ceros, las subcuentas que existían al corte, respetando sucursales consultadas y acceso restringido (sin acceso tampoco aparecen en ceros). Excel y PDF conservan la opción.
- **Comparación entre sucursales (acordado):** una, varias o todas; una columna por sucursal más el total. El PDF va en bloques de 5 sucursales identificados («sucursales 1 a 5 de N: …»); el total y el número de gastos solo en el último bloque. Las descargas incluyen solo sucursales con «Descargar el reporte de gastos» y anotan las excluidas; si ninguna lo tiene, no se descarga.
- **Renombres (acordado):** se agrupa por código. La vista por omisión, «Clasificación con que se registró (histórica)», muestra los nombres con que se registraron los importes incluidos y marca «cambió de nombre» si son varios; el detalle por partida conserva el nombre y la ruta de cada una. Un renombre posterior al corte no cambia esa vista ni sus archivos. Los nombres actuales solo aparecen en «Con la clasificación de hoy», vista identificada como distinta.
- **Subtotales (acordado):** cada nivel agrupa lo de abajo y no se suma con otros; el total general sale una sola vez de las partidas y coincide con el reporte de gastos. Un gasto con varias partidas aparece en cada subcuenta y cuenta una vez en cada nivel superior y en el total. Lo declarado sin catálogo va en su propio renglón «Por clasificar».
- **Descargas:** quedan registradas (contenido `catalogo_historica` o `catalogo_hoy`, migración 0079). Bloqueadas en producción.
- **Pruebas:** `tests/integracion/reporte-catalogo.test.ts` (niveles y total, acceso restringido, sin movimiento con corte, renombre antes y después del corte en pantalla, Excel y PDF, sucursales con y sin permiso de descarga, bloques del PDF) y `tests/e2e/reporte-catalogo.spec.ts`. Solo datos ficticios.

### Revisión del reporte en el sitio de pruebas (22 dic 2026, 9:35–9:44) — comprobada

Desde «Dirección (prueba)», con TEN-G6 (periodo 21 dic 2026, corte 22 dic 2026, 9:34 a.m.):
- Solo Tenango: Limpieza (de prueba) 00.01.01 $450.00 + Papelería (de prueba) 00.01.04 $300.00; tipo, grupo y cuenta $750.00 con 1 gasto; total $750.00 una vez, igual que el reporte de gastos con el mismo corte.
- Todas las que consulta (7): Atlacomulco, Rayón, San Andrés, San Cristóbal, Santa Ana y Santiago sin movimiento en el periodo ($0.00); Tenango $750.00; total $750.00. No se crearon operaciones.
- Excel: las 7 columnas, total y gastos; detalle con las dos partidas, su código y su ruta; hoja de notas con vista, corte y «Solo lo que tuvo movimiento».
- PDF: bloque «sucursales 1 a 5 de 7: ATL, RAY, SAD, SCR, SAA · el total va en el último bloque» y bloque «sucursales 6 a 7 de 7: STG, TEN · con el total»; total $750.00 una sola vez; detalle por partida. (En el PDF el separador de ruta «›» sale como «>» por las fuentes estándar.)
- Ajuste: los botones de descarga flotaban sobre la tabla (estilo de un menú desplegable de otro reporte); ahora van en su lugar, con prueba de navegador.

## 10. Falta decidir antes de cargar el catálogo real

Resueltos el 7 dic a las 12:20: remuneraciones en efectivo, otras cuentas restringidas, subcuentas con periodo, desglose al pagar el mismo importe, cambios al pagar, y conservar por ahora los nombres de mercancía (60.01) e impuestos (70.01), sin cálculos contables ni fiscales.

Resueltos el 7 dic a las 12:41: el alcance del permiso (sin otorgamiento automático; Dirección general lo concede, incluso a sí misma), el cuadre de caja con el renglón agregado y los cambios en lo comprado.

Siguen pendientes:
1. Si un egreso restringido puede pagarse con anticipo.
2. ~~Quién hace la revisión posterior de un «Cambio en lo comprado» ya pagado~~: acordado el 21 dic 2026, 09:30 (sección 6).
3. La clave aparte para lo restringido: no aprobada; se conservan las claves TEN-G.
4. ~~Reactivar~~: acordado el 7 dic 2026, 14:39 (sección 3).

## Reclasificación por Dirección y «Pendientes de clasificación y revisión» (PR 8; acordado el 21 dic 2026, 11:24 y el 22 dic, 10:20)

- **Qué es:** corrige la subcuenta de lo realmente comprado (el desglose real de un pago ya registrado). No cambia importes, fechas de pago, proveedor, autorizaciones ni movimientos de dinero: el mismo importe pasa de una subcuenta a otra, sin sumarse otra vez.
- **Quién:** Dirección con acceso completo al egreso y alcance vigente en las dos sucursales (la que se carga y la que paga), sin otro permiso.
- **Cómo:** desde el gasto, «Reclasificar lo comprado»: nueva subcuenta por línea, motivo obligatorio, vista previa (antes → después, total sin cambio, quién gana o pierde acceso) y confirmación. Si lo confirmado no coincide con la vista previa, no se guarda.
- **Registro:** `reclasificacion_partida` (migración 0080), solo inserciones; el registro anterior se conserva. El historial dice «Reclasificó lo comprado: antes → después · mismo importe · «motivo»», distinto de «Clasificó lo declarado». El evento «Pago registrado» conserva lo que se registró.
- **Cortes:** cada consulta (pantalla, Excel y PDF) usa la clasificación vigente a su corte; con corte posterior, la línea aparece «reclasificada». La descarga de un reporte no cierra el periodo; el cierre de periodos queda pendiente de diseño (no hay bloqueo).
- **Vistas del reporte por catálogo (22 dic 2026, 11:02):** la histórica conserva la clasificación y los nombres de su corte. «Movimientos al corte, presentados con la clasificación actual»: el corte decide qué pagos e importes entran; se agrupan con la clasificación más reciente (aunque sea posterior al corte) y los nombres actuales; no incorpora pagos posteriores ni cambia el total. El detalle anota «Al corte: …» cuando difiere. Pantalla, Excel y PDF indican la vista elegida.
- **Reglas de la nueva subcuenta:** activa; con su periodo si lo requiere; no se mezclan cuentas restringidas con otras ni cuentas de «solicitud aparte» (remuneraciones) con otras; quien reclasifica necesita acceso a todas las partidas en ambas sucursales.
- **Acceso (22 dic 2026, 11:02 y 11:42):** lo determinan las restricciones vigentes de la clasificación vigente, sin acumular las anteriores. Antes del pago, la versión vigente de la solicitud (y lo declarado ya clasificado); después, el desglose real vigente; un excedente declarado cuyo pago no se registra, la clasificación vigente de sus partes. Las clasificaciones anteriores quedan en el historial. Si reclasificar cambia quién puede verlo (gana o pierde), la vista previa lo muestra y exige confirmación expresa; no se retira una restricción en silencio y se puede volver a poner.
- **Quien gana acceso** ve el gasto completo con su historial, incluidos los datos anteriores. La vista previa lo advierte expresamente: «Estas personas podrán consultar también el historial y las clasificaciones anteriormente restringidas», y la confirmación lo incluye. Lo mismo al corregir una solicitud (23 dic 2026, 15:36): si alguien gana o pierde acceso, se muestra y se exige confirmación expresa; la advertencia del historial, cuando alguien lo gana; si nadie cambia de acceso, no hay casilla adicional.
- **Pasar todo el gasto a una cuenta restringida:** solo para corregir una clasificación equivocada de lo realmente comprado (si siempre fue una remuneración y se registró mal); si de verdad se compró otra cosa, no corresponde. Respeta la separación, el periodo obligatorio y la confirmación del cambio de acceso.
- **Separación:** todas las líneas del pago quedan restringidas o ninguna; las cuentas de «solicitud aparte» (remuneraciones) no se mezclan con otra cuenta.
- **Subcuenta distinta de la solicitada:** reclasificar un error de categoría no abre «Cambio en lo comprado»; si de verdad se compró algo distinto, su revisión es independiente y reclasificar nunca la cierra.
- **Lo declarado:** se clasifica primero y se reclasifica después, aunque su excedente siga por autorizar o por registrar. Clasificar indica qué importes afecta (la parte del anticipo y, si la hay, la del excedente). Reclasificar identifica exactamente qué importe cambia: la parte del anticipo (en el pago del gasto), la del excedente mientras su pago no se registra (`reclasificacion_excedente`) o ambas; nada más cambia. Al registrar después el pago del excedente se conserva la clasificación vigente de ese importe, con su historial, sin recuperar la original ni duplicarlo; los cortes anteriores muestran lo que correspondía entonces. Una vez registrado su pago, se reclasifica en el desglose real de ese pago. Mientras no tiene su pago registrado, su acceso lo determina la clasificación vigente de esa parte (confirmado el 23 dic 2026, 15:36); registrar el pago conserva esa clasificación, sin cambiar accesos ni duplicar importes.
- **No resuelve** la revisión de un «Cambio en lo comprado» ni autoriza un excedente o reembolso.
- **«Pendientes de clasificación y revisión»** (enlace en el inicio, solo con pendientes): «Por clasificar» reúne lo declarado sin clasificación y lo registrado en una subcuenta del grupo 99 («Otros · por clasificar»); «Por revisar», los cambios en lo comprado sin revisión. Solo los egresos que esa persona de Dirección puede consultar y clasificar. Aparte, «Lo revisa otra persona»: cambios en lo comprado de gastos a los que tiene acceso pero que no puede revisar (sin poder resolverlos). «Mis obligaciones» sigue para anticipos, cambio y reembolsos a cargo de cada quien.
- **Pruebas:** `tests/integracion/reclasificacion.test.ts` (mismo importe redistribuido; cortes antes y después; historial; Excel y PDF; reglas; quién pierde acceso con confirmación; cortes anteriores protegidos; bandeja), comprobaciones en `desglose-compra.test.ts` (lo declarado en la bandeja) y `tests/e2e/reclasificacion.spec.ts`. Solo datos ficticios.

## 11. Orden de PR (cada uno abierto hasta su revisión; después de #96, #97 y #98)

1. **Plan:** este documento (en #95).
2. **Estructura:**
   - Grupos, cuentas principales y subcuentas (las categorías actuales), con códigos únicos que no cambian ni se borran, tipo de egreso por bloque de códigos y subcuentas que no se mueven.
   - Las cinco categorías de prueba pasan al grupo 00, utilizables.
   - Sin cargar el catálogo real.
   - Sin la marca de restringida ni la de periodo: cada una llega con el PR que la hace cumplir (4 y 5), para que no exista una marca que todavía no proteja nada.
3. **Pantalla «Catálogo de egresos»** para Dirección general: crear, renombrar y desactivar con vista previa, motivo e historial (unido en el PR #102; la estructura, en el #101). **Reactivar**, en su propio PR.
4. **Acceso restringido**: el permiso que otorga Dirección general, las cuentas marcadas, la prohibición de mezclar y el ocultamiento en todas las salidas, con pruebas por cada salida. Va antes de que exista cualquier partida restringida. El pago en efectivo con el renglón agregado en caja va en su propio PR, después del desglose al pagar (6), y solo después de que Dirección revise la propuesta de cuadre.
5. **Partidas en la solicitud**, con código, nombre y ruta conservados y el periodo que cubre. Los gastos existentes quedan como una partida.
6. **Desglose real** al pagar y al comprobar anticipos.
7. **Reporte jerárquico** por tipo, grupo, cuenta y subcuenta, con sucursal, periodo y corte, en pantalla, Excel y PDF, más la vista aparte «Con la clasificación de hoy».
8. **Reclasificación** y bandeja «Por clasificar».
9. **Carga del catálogo real**, solo después de presentar a Dirección los puntos pendientes y recibir su revisión.
