# XML de facturas (decisión 10 del bloque 6)

Revisado por Dirección el 8 dic 2026 (11:05, 11:15, 11:24 y 11:30). **No se ha programado nada ni se ha activado almacenamiento.** En pruebas solo se usarán XML ficticios; nunca facturas reales.

Contexto: el XML es el documento fiscal oficial (CFDI 4.0); el PDF es solo su representación visual.

## 1. Cuándo se pide (Acordado, 11:05)
- Se pide el XML **siempre que se registre una factura**, sin monto mínimo. No se exige para tickets ni notas.
- Si todavía no lo tienen, se registra lo ocurrido y el comprobante queda **«Factura · XML pendiente»**:
  - no aparece como factura validada;
  - no impide registrar un pago ya realizado.
- Mientras no haya almacenamiento, toda factura queda en «XML pendiente».

## 2. Relación entre factura, gastos y pagos (Acordado como base, 11:15)
1. **Factura y pagos son registros distintos.** La factura se vincula al gasto o a la compra.
   - Lo pagado al proveedor es el pago directo, lo comprobado de un anticipo o lo pagado con dinero propio.
   - El **reembolso** (completo y único, como está acordado) y el **cambio** de un anticipo no aumentan lo pagado al proveedor ni lo que cubre la factura.
   - Esta decisión **no aprueba reembolsos parciales**.
2. **Cada vínculo indica cuánto de la factura corresponde a cada gasto.** Una factura puede cubrir solo parte de un gasto.
3. **Compra dividida y gasto duplicado son controles distintos.** Relacionar solicitudes no demuestra por sí solo que la factura esté bien usada. Usar el mismo folio fiscal en una compra relacionada no basta para descartar errores: se revisan siempre los importes asignados.
   - El mismo folio en gastos no relacionados se registra y queda **«Factura usada en otro gasto · por revisar»** para Dirección. La plataforma nunca une, rechaza ni marca un gasto como duplicado por sí sola.
4. **Vínculo por error:** se anula únicamente ese vínculo, con motivo e historial. El estado del gasto se recalcula con los comprobantes válidos que conserve. No vuelve automáticamente a «XML pendiente» si tiene otra factura correcta.
5. **Se puede vincular al registrar el pago o después**, siempre con historial y respetando el corte.
6. **Factura de un gasto restringido:** sus vínculos no revelan otros gastos a quien no tiene acceso.
   - *Propuesta:* la factura queda restringida completa. Un intento de usar el mismo folio sin acceso queda «por revisar» para Dirección, sin revelar nada.
7. **El flujo actual de pagos no cambia por esta decisión.**

**Ejemplos (ficticios):**

| Caso | Pagado al proveedor | Factura y vínculos | Resultado |
|---|---|---|---|
| Partidas de un gasto (limpieza $500 + papelería $300) | $800 | $800 → el gasto: $800 | Cubierto; las partidas reparten dentro del gasto |
| Anticipo: entregado $1,000, comprobado $850, cambio $150 | $850 | $850 → $850 | Cubierto; el cambio no cuenta |
| Pagado con dinero propio $600 y reembolso completo $600 | $600 | $600 → $600 | Cubierto; el reembolso no suma |
| Excedente: TEN-G7 $1,000 y TEN-G8 $200, de la misma compra | $1,200 | $1,200 → G7 $1,000 y G8 $200 | Cubierto, sin alerta |
| Asignar $1,200 a G7 y otros $1,200 a G8 | $1,200 | $2,400 de $1,200 | Se rechaza el segundo vínculo |
| TEN-G9 pagó $900 | $900 | Factura $700 → $700, más un ticket de $200 | «Factura cubre $700 de $900» |
| Mismo folio en STG-G4, sin relación | — | Se registra | «Factura usada en otro gasto · por revisar» |
| TEN-G10 con la factura F correcta y la G por error | $500 | Se anula solo el vínculo de G | Sigue cubierto por F |

## 3. Datos que se comparan (Acordado, 11:24)
- **RFC receptor:** se compara contra los RFC que **Dirección configure expresamente**. Sin RFC configurados: «RFC receptor pendiente de comprobar». Nunca se da por correcto.
- **RFC emisor:** campo **opcional** en el proveedor. Si solo hay nombre: «RFC emisor no pudo compararse». No se relacionan proveedores automáticamente por nombres parecidos.
- **Importes:**
  - **Se bloquea** asignar más que el total de la factura.
  - **Se bloquea** que varios comprobantes cubran dos veces el mismo importe de un gasto.
  - Se muestra lo asignado y lo que falta cubrir.
- **Fecha:** se muestran la de emisión y la de pago por separado. **Sin margen de días y sin alerta** solo porque sean diferentes.
- **Tipo de comprobante y moneda:** se muestran, y las incompatibilidades van a revisión. **No se convierten monedas** ni se adaptan otros tipos de comprobante automáticamente.
- **Consulta al SAT:** pendiente. Leer el XML o encontrar coincidencias **no confirma** su vigencia ni su validez fiscal.

**Reglas generales:**
- Se bloquean solo las asignaciones imposibles. Las demás discrepancias quedan para **revisión de Dirección, con motivo e historial**.
- **Nunca** se modifica el pago ni los datos originales del XML para hacerlos coincidir.

**Estados separados:**

| Estado | Significa |
|---|---|
| XML pendiente | Factura declarada; falta el archivo |
| XML recibido | El archivo se tiene; sus datos aún no se revisan |
| Datos por revisar | Hay alguna discrepancia o algo que no pudo compararse |
| Revisión realizada | Dirección revisó, con motivo e historial |

«Importe cubierto» es un dato aparte y **no significa factura validada**.

## 4. Propuestas y pendientes
- **Propuesta:** leer los datos del XML sin conservar el archivo. Queda como propuesta hasta decidir dónde se conservará el XML original y cómo se consultará.
- **Falta decidir:**
  - Dónde se guarda el XML. El almacenamiento sigue sin activarse.
  - Los RFC de Fitnessland que Dirección configure.
  - La consulta de vigencia ante el SAT.
  - Los comprobantes de **pagos en parcialidades**: ver la sección 5.

## 5. Facturas PPD (pago en parcialidades o diferido) · Acordado mientras se define su manejo (8 dic 2026, 11:30)
- Una factura marcada **PPD** queda en «Datos por revisar» con el texto **«Factura PPD · complemento de pago por revisar»**.
  - La plataforma **no afirma** automáticamente que falta un comprobante de pago por cada pago: eso se revisa.
  - No se bloquea ni se adapta automáticamente.
- **Se distinguen dos casos:**
  - **Pago único diferido:** se paga todo en una sola vez, después de emitida la factura. Puede encajar en el flujo actual de un solo pago.
  - **Varios pagos parciales:** queda como pendiente del bloque, para diseñarlo después.
- **La factura y sus complementos de pago son evidencia.** No crean otro gasto, otro pago ni otra autorización, ni aumentan el total gastado.
- **Registrar un pago realmente realizado sigue permitido** aunque falte documentación. Queda señalado para revisión.
- **Pendiente del bloque:** compras con varios pagos (quién las autoriza, cómo se registra cada pago sin duplicar autorizaciones y cómo se vinculan sus complementos sin volver a sumar).
