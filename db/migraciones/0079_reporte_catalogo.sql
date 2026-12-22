-- 0079 · Catálogo de egresos, PR 7 (acordado el 21 dic 2026, 18:23; solo datos ficticios): reporte por tipo, grupo,
-- cuenta y subcuenta. Sus descargas quedan en el mismo registro que las del reporte de gastos, con su vista:
-- «catalogo_historica» (los nombres con que se registró cada importe) o «catalogo_hoy» (la clasificación de hoy).
alter table descarga_reporte_gastos drop constraint descarga_reporte_gastos_contenido_check;
alter table descarga_reporte_gastos add constraint descarga_reporte_gastos_contenido_check
  check (contenido in ('resumen', 'detalle', 'catalogo_historica', 'catalogo_hoy'));
