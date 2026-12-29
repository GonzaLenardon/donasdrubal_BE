# Decisiones funcionales definitivas de autorización

**Proyecto:** Don Asdrúbal CRM  
**Fecha:** 2026-12-22  
**Etapa:** modelo B simplificado aprobado y M0 de desarrollo solo lectura completado el 2026-12-28; sin implementación.

**Fuente única de catálogo y asignaciones:** [authorization-design.md, sección 3.29](authorization-design.md#329-catálogo-normalizado-de-permisos).

## 1. Objetivo y alcance

Consolidar las aprobaciones generales y de siete bloques recibidas del responsable del proyecto, cerrar las contradicciones del diseño anterior y registrar expresamente lo que continúa como propuesta o pendiente. Este documento no contiene una matriz alternativa: todas las filas de permisos, sus asignaciones iniciales, restricciones, estados y origen residen exclusivamente en diseño 3.29.

Se leyeron íntegramente [la auditoría backend](authorization-audit.md), el diseño anterior y [la auditoría frontend](../../donasdrubal_FE/docs/authorization-frontend-audit.md). Las auditorías permanecen como evidencia histórica sin modificaciones; las nuevas aprobaciones prevalecen sobre sus preguntas pendientes y no se presentan como comportamiento implementado. El código se utilizó únicamente para las verificaciones puntuales indicadas en secciones 9, 11 y 13.

En la consolidación original se autorizaron este archivo y authorization-design.md. En etapa 3.1 se autorizó authorization-data-model.md; la actualización del 2026-12-28 comprende esos mismos tres documentos para registrar B simplificada, la administración restringida y el M0 autorizado de solo lectura. No se cambian modelos, controladores, rutas, middleware, componentes, dependencias, migraciones ni base de datos.

## 2. Decisiones generales aprobadas — DF-GENERAL

La autorización utilizará Users, Roles, Permissions, UserRoles y RolePermissions, admitirá múltiples roles y acumulará sus permisos funcionales. Autenticación, RBAC, Data Scoping y reglas de negocio serán responsabilidades separadas. Backend es la autoridad y resolverá concesiones vigentes desde base de datos; JWT y almacenamiento frontend no son la fuente definitiva.

Los cambios confirmados de permisos/roles afectarán la siguiente solicitud. No basta esperar expiración de JWT ni TTL de caché. Todas las rutas declararán requisitos o su clasificación explícita como públicas, de servicio o de sesión. Usuario sin roles/permisos no accede a negocio protegido. Verify y logout pueden continuar cumpliendo exclusivamente el ciclo de sesión sin conceder acceso funcional.

La interfaz futura adaptará menú, acceso directo por URL y acciones a las autorizaciones efectivas y su alcance. Ocultar controles no sustituye validación backend. Los nombres técnicos de permisos son estables e inmutables desde UI; crear una fila de permiso no crea una funcionalidad o endpoint.

Se utilizan G, V, P, S y No conforme al diseño. No son necesariamente valores físicos a almacenar en role_permissions. Las concesiones necesitan asociar permiso y política de alcance con procedencia; no se aprobará un generador que almacene solo una unión global y pierda esa relación.

## 3. Definición de los cuatro roles — DF-ROLES

**Superadmin:** identificador técnico SUPERADMIN, resuelto desde backend; todos los permisos actuales/futuros y alcance global, sin asignaciones individuales. Está sujeto a autenticación, integridad, transacciones, reglas de negocio y auditoría. Solo Superadmin puede asignar/revocar este rol y operar sobre cuentas Superadmin. No equivale al nombre visible ni a un ID numérico fijo; su representación técnica aún no existe en Roles.

**Administrador:** solo permisos asignados, con alcance global para las acciones correspondientes. Administra usuarios comunes y solo asigna INGENIERO/CLIENTE con la protección central conservadora aprobada el 2026-12-28; no asigna ADMINISTRADOR/SUPERADMIN ni personalizados, no modifica alcances ni cuentas privilegiadas. No elimina usuarios, no administra catálogo de permisos/asignaciones permiso-rol, no crea/modifica/elimina roles y no modifica cuentas Superadmin ni asigna/revoca ese rol. Esos límites incluyen vías indirectas y roles compuestos, no solo pantallas. La posibilidad de configurar asignaciones posteriormente no elimina estas invariantes.

**Ingeniero:** permisos asignados, registros de clientes vinculados mediante ClienteIngenieros; lectura global mínima de catálogos/disponibilidad/stock cuando corresponda, sin costos de adquisición ni información sensible de proveedores. Usar un selector no concede privilegios administrativos. No se presume propiedad por haber sido responsable técnico de un registro.

**Cliente:** datos propios mediante Clientes.user_id y cliente definitivo vigente; lectura de servicios técnicos e informes finalizados. Los IDs que envíe la interfaz no prueban propiedad. No se concede módulo interno comercial, stock o administración por su exposición accidental actual. Perfil de usuario propio está separado de datos de cliente.

Los cuatro son roles iniciales configurables, no matrices hardcodeadas en controladores. Las capacidades de nuevos roles comunes se resuelven por concesiones y políticas, respetando las invariantes reservadas a Superadmin.

## 4. Decisiones de los siete bloques

### 4.1. DF-B1 — Usuarios y seguridad

Superadmin y Administrador consultan, crean y editan usuarios comunes. Solo Superadmin elimina usuarios y administra roles, catálogo de permisos y asignaciones permiso-rol. Administrador consulta roles comunes y solo asigna INGENIERO/CLIENTE dentro del techo central aprobado; no puede autoasignarse roles, asignar privilegiados/personalizados ni alterar su propia autorización. Revisar todos los roles del objetivo y proteger cuentas privilegiadas también ante edición de email/credenciales.

Todos los usuarios con permisos propios asignados pueden consultar/editar su perfil y cambiar su contraseña, mediante permisos específicos de autoservicio y operaciones que excluyen roles/permisos. No se concede usuarios.update administrativo al Ingeniero/Cliente para cumplirlo. La capacidad está aprobada; los contratos específicos de perfil aún son futuros.

Creación directa de usuarios privada y autorizada. Asignar roles en el alta exige además autorización de asignación. Superadmin/Administrador consultan auditoría según permiso; transición de AUDIT_READ definida en diseño 4.2 sin pérdida de enlaces.

### 4.2. DF-B2 — Clientes y prospectos; DF-ALTA y DF-CONVERSION

Superadmin/Administrador administran clientes globalmente según permisos. Ingeniero consulta/edita únicamente datos generales de clientes V; no crea ni elimina clientes definitivos. No cambia ingenieros asignados, tipo de cliente, lista de precios o cuenta asociada. Se incorporan los permisos específicos clientes.engineers.assign, clientes.type.update y clientes.price_list.assign, independientes de clientes.update. Payload que contenga varios grupos requiere todos los permisos aplicables sobre el mismo registro. Cuenta asociada no queda incluida en ninguno.

Cliente consulta sus datos comerciales propios, sin obtener permiso para modificar sus datos administrativos o precios. Su perfil Users tiene contrato distinto.

Superadmin/Administrador/Ingeniero crean prospectos; Ingeniero consulta/edita/invita solo los vinculados a él y los creados por él se vinculan mediante ClienteIngenieros. Solo Superadmin/Administrador convierten. El campo user_id actualmente usado como creador de prospecto no debe reinterpretarse como cuenta Cliente propia.

**DF-ALTA (aprobada):** alta directa crea cliente, cuenta, rol Cliente fijo y relaciones dentro de una transacción. Es efecto limitado de clientes.create, sin otorgar usuarios.create/roles.assign genéricos para usarlo; no acepta roles arbitrarios. Comprobar permisos de asignación inicial de ingenieros/tipo/lista cuando se envían. La cuenta y los vínculos no pueden quedar parcialmente creados; comunicaciones externas posteriores al commit.

**DF-CONVERSION (ratificada, etapa 3.1, 2026-12-22):** convertir el prospecto, crear la cuenta cuando corresponda, asignar el rol Cliente, vincular Clientes.user_id, conservar los ingenieros vinculados e invalidar las invitaciones pendientes dentro de una misma transacción. Si hay cuenta previa, verificar su titularidad antes de vincularla. user_id del creador no acredita propiedad comercial; no reasignar cuentas por coincidencias ambiguas. Comunicaciones externas después del commit. El handler actual solo cambia tipo/estado y expira invitaciones: se mantiene como brecha, sin presentar la decisión como implementada.

**DF-BORRADO (ratificada, etapa 3.1, 2026-12-22):** eliminar cliente no elimina automáticamente Users ni UserRoles. La cuenta pierde el acceso a los datos comerciales del cliente eliminado y se conserva la información histórica. Solo Superadmin puede eliminar posteriormente la cuenta por una operación independiente y autorizada. No usar cascadas que permitan al Administrador eliminar usuarios indirectamente. La conservación técnica del vínculo histórico y el comportamiento del borrado lógico se evalúan en authorization-data-model.md; no implican borrar o reasociar cuentas.

### 4.3. DF-B3 — Servicios técnicos

Comprende máquinas, calibraciones, pozos, muestras y jornadas. Superadmin/Administrador globales según permisos. Ingeniero consulta/crea sobre V, modifica servicios abiertos, cierra, carga archivos y genera/consulta informes; puede enviar informes de calibración por email con permiso propio. Que otro Ingeniero sea responsable del servicio no bloquea la modificación si el cliente está en V.

Ingeniero no elimina registros ni reabre servicios cerrados. Se corrige así la asignación de reapertura I del diseño anterior. Ningún rol modifica un servicio cerrado sin reapertura autorizada previa; Superadmin tampoco omite esta regla de negocio.

Cliente consulta servicios propios y accede a informes finalizados; generación bajo demanda de la representación PDF final no autoriza editar el contenido. Archivos, imágenes y PDF heredan permiso/alcance/finalidad del registro y no se protegen solo ocultando URL. Tipos de máquina y limpieza PDF se administran solo por Superadmin/Administrador; lectura mínima de tipos para Ingeniero soporta formularios sin otorgar mutaciones.

PC-3 propone no habilitar catálogo general de tipos a Cliente: la etiqueta del tipo en sus servicios propios basta para la consulta técnica. Su alcance no se amplía por una dependencia antigua de la interfaz.

### 4.4. DF-B4 — Stock y catálogos

Superadmin/Administrador administran productos, marcas, presentaciones, variantes, rubros/subrubros, depósitos, proveedores, compras, stock y movimientos según permisos. Ingeniero consulta productos/variantes, marcas/presentaciones, rubros/subrubros, depósitos, stock general, disponibilidad y existencias por lote sin pertenencia aplicable (S) cuando corresponda. No administra catálogos, proveedores, compras o depósitos, no ajusta stock manualmente ni consulta historial general de movimientos. Cliente no accede al módulo interno.

Las respuestas de consulta no exponen automáticamente costos de adquisición o proveedores sensibles. Toda modificación de existencias preserva trazabilidad y movimientos, sin otorgar al operador un permiso genérico de escribir stock o consultar historial para el efecto automático.

Verificación puntual: stock/all y stock/warehouse/:warehouse_id ya incluyen cantidades y ProductLots. No se añade un permiso redundante de consulta de lotes. No existe endpoint dedicado de búsqueda por lote; su eventual mejora de UI/contrato no se presenta como actual.

PC-4 reserva compras.update, compras.cancel y stock.adjust como capacidades futuras sin endpoint activo, con asignación No a Administrador/Ingeniero/Cliente hasta validar individualmente contrato, estados, motivos, reversión y auditoría. La administración general de compras/stock no se usa para inventar implementaciones ni aprobar detalles sensibles inexistentes.

### 4.5. DF-B5 y PC-5 — Remitos

La etapa 3.1 ratifica las asignaciones conservadoras de PC-5 en la matriz 3.29 como R-5, incluidos todos los No y restricciones. Superadmin/Administrador globales; Ingeniero consulta/crea dentro de alcance autorizado; Cliente sin módulo interno. Las filas y el origen exacto están solo en diseño 3.29.

R-5 (origen PC-5) ratifica los internos propios de Ingeniero según created_by y reglas de depósitos/stock; no inventa una relación de depósitos asignados. Contempla lectura de adjuntos y adición en estados permitidos. El nuevo remitos.catalog.view limita el catálogo específico, evitando exigir permisos generales innecesarios. Faltantes se ratifica limitado al universo propio/vinculado, sin numeración global ajena.

**Denegación por defecto para I:** confirmar/cancelar, eliminar archivos y reemplazar foto legacy. La propuesta anterior de photo.update para I se retira de su asignación por tratarse de modificación sensible; el permiso se conserva en catálogo para Superadmin/Administrador. No hay endpoint de edición general de remitos ni permiso inventado para ello. Reglas de estados, lotes, stock y reversión siguen siendo obligatorias aunque haya permiso.

Las asignaciones PC-5 quedan ratificadas como R-5; habilitarlas exige implementar y verificar sus restricciones. La ratificación no autoriza confirmar, cancelar, borrar archivos ni reemplazar foto para Ingeniero.

### 4.6. DF-B6 y PC-6 — Facturación y precios

Superadmin/Administrador administran facturas, prefacturas, cantidades disponibles, cotización, listas/ítems, descuentos y alícuotas. Ingeniero necesita información comercial de clientes V. R-6 (origen PC-6), ratificada en etapa 3.1, aprueba la consulta de facturas/prefacturas, disponibilidad y cotización limitada, ítems de listas asociadas a clientes V y descuentos de esos clientes. No se concede vista global de todas las listas por conveniencia del editor.

**Denegación por defecto para I:** emisión/edición/anulación de facturas, creación de prefacturas, reservas/liberación/conversión y mutaciones de precios/descuentos. Para Cliente se conservan No en facturas/prefacturas/disponibilidad/cotización ratificados; solo se ratifica consulta de precios/descuentos propios mediante respuesta específica, sin catálogo interno ni administración.

Disponibilidad y cotización no implican emitir o reservar. La conversión ratificada R-6 requiere prefacturas.convert AND facturas.create, porque produce factura; además de reglas de cantidades, remitos, reservas, precios, descuentos y estados en transacción. No conceder permisos extra solo porque Facturacion carga juntas ambas entidades. Estos detalles y las lecturas PC-6 quedan ratificados como R-6, conservando campos, alcances, estados y No; requieren implementación y verificación técnica antes de activarse.

### 4.7. DF-B7 y PC-7 — Comunicación e informes

Superadmin/Administrador globales según permisos. Ingeniero accede a información relacionada con clientes V y comunicaciones propias; Cliente solo información propia autorizada. Distinguir comunicaciones individuales, campañas masivas y procesos programados.

R-7 (origen PC-7), ratificada en etapa 3.1, aprueba alertas propias de Ingeniero/Cliente y marcar como leídas únicamente sus recibidas mediante una proyección restringida de alertas.update. La edición de contenido de mensajes de I/C queda No hasta aprobación específica. Ratifica creación individual I dentro de relaciones autorizadas; no campañas ni comunicaciones ajenas. Notas I: consulta/creación de clientes V; edición/eliminación No mientras no se aprueben autoría, campos y conservación. Notas de Cliente No por defecto porque no hay clasificación comprobada de notas internas publicables. Eliminar alertas I/C también No.

Ratifica dashboard cliente I V/C P, dashboard operativo/totales I V e informe CRM I V. Resumen general y campañas masivas I/C No. Los informes técnicos propios finalizados se rigen por aprobación del bloque 3, no por permisos internos de CRM/resumen. Exports y agregados conservan alcance.

No conceder listado de todos los usuarios para destinatarios: definir respuestas mínimas con propósito y alcance, y desacoplar dependencias de carga. Los procesos programados usarán autenticación de servicio independiente del RBAC de usuarios. Las asignaciones conservadoras PC-7 quedan ratificadas como R-7; no amplían los No de campañas, eliminación o edición sensible ni ratifican PC-AUX. La exposición actual de controles no equivale a implementación.

## 5. Políticas de Data Scoping — DF-ALCANCE

Diseño sección 5 define todas las políticas R-* referidas por cada fila 3.29. G es global para esa acción; V se obtiene de relación real (principalmente ClienteIngenieros); P es propiedad de usuario o de cliente resuelto por Clientes.user_id; S indica ausencia de pertenencia aplicable, sin ampliar datos sensibles.

Validar ámbito tanto en listas como detalle, creaciones con entidades existentes, relaciones padre-hijo, operaciones masivas, filtros, gráficos, informes, exportaciones y archivos. Cambiar cliente_id en body/URL no cambia el alcance. No confiar en created_by, uploaded_by o confirmed_by proporcionados por interfaz: derivar actor de sesión.

La cuenta Cliente se resuelve por user_id con tipo_registro=cliente y vigencia, nunca por “primer cliente”, coincidencia de IDs o un prospecto de su autoría. Si la relación es múltiple, trabajar solo con el conjunto válido real y verificar cardinalidad en implementación; los vínculos ambiguos requieren conciliación, no ampliación automática. Sin cliente válido, perfil propio no habilita acceso comercial.

V tiene definición por dominio: servicios heredan cliente, remitos internos propios añaden excepción documentada que no se propaga, notas/alertas tienen reglas específicas. Un cambio de vínculo debe afectar la siguiente solicitud igual que la revocación del permiso.

## 6. Resolución con múltiples roles

La autorización mantiene la procedencia de cada concesión (rol, permiso, alcance y restricciones) y une permisos funcionales sin unir antes todos los alcances. Para el permiso solicitado se evalúan solo sus concesiones; se admite registro si alguna concesión íntegra lo permite. Para AND se cumplen todos los permisos sobre el mismo registro/entidades, y para OR se elige una alternativa completa.

El caso de aceptación ineludible es consulta global desde un rol más modificación vinculada desde otro: solo consulta será global. Tampoco se usa catálogo/stock S de un rol para saltar la restricción de cliente de otro. Las políticas de campos forman parte de la concesión; no se pierde ese límite al combinar roles.

Superadmin es la única excepción automática de alcance global. Sigue respetando reglas de negocio y contrato (por ejemplo perfil propio refiere al sujeto y no se transforma en editor de otras cuentas). La representación aprobada el 2026-12-28 es role_permissions.scope_code VARCHAR(64), una concesión por rol/permiso, sin default GLOBAL; compatibilidad y evaluador en registro central backend, sin tablas adicionales. Ausencia/desconocimiento/incompatibilidad/no implementación deniega.

## 7. Administración futura desde frontend

Superadmin tendrá administración de roles, consulta/mantenimiento del catálogo técnico, asignación/revocación de permisos existentes, administración multirrol de usuarios y consulta de autorizaciones efectivas. El catálogo se define controladamente en backend: el mantenimiento de permissions.create/update/delete no permite renombrar IDs desde UI ni suponer que un nombre nuevo habilita funcionalidad.

Administrador consultará roles comunes y solo asignará INGENIERO/CLIENTE a cuentas comunes ajenas. No asigna ADMINISTRADOR/SUPERADMIN ni personalizados, no cambia su propia autorización ni toca cuentas privilegiadas, tampoco mediante email/credenciales. Un registro central conserva un techo de concesiones/scopes/restricciones de esos dos roles, derivado de 3.29; si SA amplía el rol o el actor perdió cobertura, se deniega la delegación. Se evalúan todos los roles de la cuenta y el resultado en transacción, sin motor genérico ni flag persistente. Solo Superadmin configura políticas de alcance compatibles; la UI no crea reglas ejecutables.

Todos consultan/modifican perfil y contraseña propios con contratos separados. Consulta detallada de autorizaciones de otros usuarios solo para Superadmin; cualquier respuesta propia informa límites por permiso, sin exponer relaciones ajenas. El módulo RBAC, selectores limitados y perfil autoservicio no existen actualmente; sus futuros contratos se indican como F en diseño 3.29.

## 8. Restricciones de seguridad

- Backend valida existencia/vigencia, permiso, alcance, campos y estado; no acepta roles/permisos/condición Superadmin desde frontend como autoridad.
- Separar datos de usuario, roles iniciales/asignaciones posteriores y autoservicio; usuarios.update no reemplaza roles. Cada cambio de roles verifica el resultado multirrol completo.
- Bloquear escalamiento por autoasignación, cuentas objetivo protegidas, roles comunes con poderes reservados, amplificación de alcance, IDs de cliente y payloads con campos sensibles ocultos.
- Controlar efectos indirectos: provisión limitada en alta, preservación de cuenta y UserRoles al borrar cliente, movimientos automáticos y asignaciones dentro de transacciones. No transformarlos en poderes genéricos.
- Definir roles/permissions únicos, integridad de tablas puente y protección ante huérfanos. Borrado de rol/permiso con relaciones: propuesta de bloqueo hasta revocación autorizada, sin cascada silenciosa.
- Mantener 401/403 diferenciados; denegar rutas y permisos desconocidos. Los archivos directos también requieren verificación y no deben quedar públicos por usar iframe o enlace.
- Procesos cron con credencial de servicio independiente, límites y auditoría; no usar cuenta Superadmin para suplir autenticación de servicio.
- Auditoría obligatoria de operaciones sensibles y de Superadmin, sin secretos. Un permiso nuevo no habilita saltarse estados o trazabilidad.

## 9. Protección de Superadmin — DF-SUPERADMIN

Users define paranoid:true y no campo activo. El criterio verificado para este sistema actual es usuario existente con deletedAt=NULL; Roles también usa borrado lógico. No se asume “con sesión” ni una columna inexistente. Si se añade una desactivación explícita, su estado debe incorporarse al predicado y a todos los controles.

Solo Superadmin asigna/revoca SUPERADMIN y modifica cuentas Superadmin. No se elimina ni desactiva ni se quita el rol al último activo, ni se borra el rol con usuarios asignados. Aplicar esta protección a edición multirrol, borrados lógicos/físicos, cascadas al borrar clientes y tareas de mantenimiento.

Comprobar y mutar dentro de una misma transacción, serializando sobre una referencia estable común al conjunto protegido y bloqueando los registros necesarios en orden uniforme. Solo bloquear usuarios objetivo distintos no basta: dos operaciones concurrentes no pueden dejar cero Superadmin. Exigir pruebas de concurrencia, recuento tras bloqueos, rollback, auditoría y manejo de deadlocks. Definir bootstrap controlado del primero sin alta pública. No se implementó ninguno de estos mecanismos en esta tarea.

## 10. Dependencias entre permisos

La relación es funcional, no herencia automática de permisos. Diseño sección 9 contiene la tabla de dependencias de UI y sus tratamientos; los principales acuerdos son:

- No otorgar usuarios.view ni usuarios.engineers.view a Ingeniero/Cliente por Dashboard/Clientes/CRM/Notifications. Preparar selector mínimo o incluir datos mínimos del recurso y tolerar 403 de auxiliares opcionales.
- Edición de campos especiales del cliente requiere permiso específico AND clientes.update; todos con alcance correcto. Alta de cuenta Cliente fija es efecto interno R-ALTA, sin convertirlo en administración arbitraria de usuarios.
- Remito requiere cliente/depósito autorizados y catálogo específico. No exigir proveedores, compras ni catálogos globales innecesarios; movimientos internos de stock no requieren permiso de consultar historial.
- Cierre técnico puede guardar/subir antes de cerrar: permisos de cada paso real y reglas de estados; upload solo si hay archivo. Evitar persistencia parcial no explicada.
- Disponibilidad/cotizar/consultar/emitir/reservar/convertir son acciones distintas. La carga conjunta actual de facturas y prefacturas debe desacoplarse, sin conceder una por depender accidentalmente de otra.
- Listas e ítems I solo para clientes V, y precios/descuentos C solo propios según R-6 ratificada; no entregar información global para rellenar un selector.
- Archivo/informe requiere lectura de su padre, alcance y finalización para C. PDF público actual debe privatizarse con compatibilidad de navegación/cookies; no basta el interceptor.

Los tres documentos auditados explican dependencias actuales; no se modificaron para aparentar que estas adaptaciones ya existen.

## 11. Funcionalidades actuales y futuras

El recuento único de diseño es **162 permisos originales + 12 ampliaciones = 174**, sin eliminados ni renombrados de los 162 y sin duplicados. **162 tienen al menos un endpoint activo y 12 no tienen endpoint activo.** Activo no implica RBAC implementado, UI ni ausencia de defectos. La transición legacy AUDIT_READ → audit.view se trata aparte, porque audit.view ya pertenecía al catálogo.

Las ampliaciones y sus motivos constan en diseño 4.1; las filas individuales y estados solo en 3.29. Los 12 F cubren eliminación de usuarios, administración de asignaciones permiso-rol, perfil/contraseña propios, consulta de autorizaciones, selectores limitados, modificación/anulación de compras y ajustes manuales. Algunos están explícitamente aprobados pero aún no implementados; las reservas PC-4 permanecen No hasta decisión específica.

Verificaciones puntuales necesarias para consolidar: Users/Roles paranoid sin activo/código técnico; stock incluye lotes sin endpoint dedicado; clientes.addClient crea cuenta/rol pero sin transacción compartida; prospectos.convertirProspecto no crea cuenta; crearProspecto usa user_id del creador sin relación ClienteIngenieros en ese handler; deleteClient elimina cuenta/roles; router tiene POST /user público duplicado y preview público. No se presenta una nueva auditoría general ni se certifica el resto de lógica.

El cruce documental deja 210 combinaciones activas distintas: 198 bajo permisos funcionales y 12 públicas/de capacidad/sesión/servicio clasificadas en diseño 6. Hay 211 declaraciones por el POST /user duplicado. No se crean rutas para completar esos números. La auditoría frontend mantiene sus propios recuentos históricos (164 consumidos, 38 accesos) sin ser reescrita.

## 12. Decisiones explícitas y propuestas de consolidación

**E-G y E-B1…E-B7** en diseño 3.29 identifican decisiones explícitas; **D-3.28** identifica la conservación de tipo_servicios.create del diseño anterior; **PC-3/4/AUX** identifica propuestas restantes; **R-5/6/7** identifica la ratificación expresa de etapa 3.1 (2026-12-22) de las antiguas PC-5/6/7, con los mismos valores y restricciones. Son etiquetas de trazabilidad, no roles ni permisos nuevos.

| Registro | Contenido y estado |
|---|---|
| PC-3 | Consulta de tipos de máquina por Cliente No por defecto; usa etiqueta de su servicio. No se confunde administración de tipo con consulta mínima I. |
| PC-4 | Compras.update/cancel y stock.adjust documentados como futuros, sin aprobación detallada de estados/efectos; No operativo para A/I/C. |
| R-5 (origen PC-5) | Ratificada en etapa 3.1 la consolidación de internos propios I, catálogo mínimo, adjuntos nuevos y faltantes acotados. Confirmación/cancelación/borrado de archivos/reemplazo foto I permanecen No. |
| R-6 (origen PC-6) | Ratificadas consultas comerciales I V, ítems asociados y precios/descuentos propios C; administración/emisión/reservas I/C permanecen No. Conversión exige prefacturas.convert AND facturas.create. |
| R-7 (origen PC-7) | Ratificadas las filas PC-7 de 3.29: consultas/dashboards/CRM acotados, comunicaciones propias, marca de lectura de alertas y creación de notas I. Campañas, eliminación y edición sensible I/C conservan No; no ratifica selectores PC-AUX. |
| PC-AUX | Contratos mínimos de selectores, introspección propia y tipo_clientes mínimo son consolidación técnica-funcional para evitar asignaciones administrativas auxiliares. No hay rutas nuevas implementadas. |
| DF-CONVERSION | Ratificada transacción atómica de conversión/cuenta/Cliente/vínculo/ingenieros/invitaciones, titularidad previa y comunicaciones tras commit. Conciliar user_id creador/legado sin inferencias ambiguas. |
| DF-BORRADO | Ratificada separación: no eliminar Users/UserRoles al borrar cliente, retirar acceso comercial al eliminado, conservar historia; borrado posterior de usuario solo SA por operación independiente. |
| R-RBAC / R-DELEGACION | Simplificación aprobada 2026-12-28: A solo asigna INGENIERO/CLIENTE con techo central cerrado, revisión de actor/objetivo/conjunto y transacción; no privilegiados/personalizados ni edición de grants/scopes. Borrados conservan integridad, vigencia y prohibiciones de escalamiento. |

Los positivos PC-3/4/AUX continúan pendientes y no se generan/activan. R-5/6/7 ya están ratificados; sus No y restricciones se conservan. La aprobación funcional no sustituye la implementación ni activa funcionalidades F. El estado/origen de la fila de diseño será la referencia de esa ratificación. No se mantendrá una matriz de aprobaciones paralela. Puede avanzar el diseño técnico de lo explícito sin convertir los pendientes en permisos por defecto.

## 13. Cuestiones pendientes con validación necesaria

| Pendiente | Validación necesaria y tratamiento entretanto |
|---|---|
| Conversión de prospectos | Momento atómico ratificado por DF-CONVERSION. Pendiente conciliación técnica de user_id creador/legado y duplicados; verificar titularidad sin reasociaciones ambiguas. |
| Identidad comercial | M0 del 2026-12-28 no encontró propietarios inexistentes ni varios clientes vigentes por usuario. Un cliente tiene propietario Administrador sin rol Cliente: revisar intención/titularidad, sin asignar ni reasociar automáticamente. Los conteos no prueban titularidad. |
| Borrado de cliente | Separación y conservación de Users/UserRoles ratificadas. Pendiente aprobación del tratamiento físico del vínculo histórico y restauración en authorization-data-model.md; sin cascadas destructivas. |
| Ratificaciones bloques 5–7 | R-5/6/7 aprobadas en etapa 3.1, con los mismos No, campos, estados y alcances. Solo resta implementación/verificación técnica; PC-3/4/AUX no se ratifican. |
| Administración restringida | Criterio aprobado: solo INGENIERO/CLIENTE para A, con techo central derivado y denegación ante ampliación/ambigüedad; no motor genérico. Falta implementarlo y probarlo, no elegir otra arquitectura. |
| Política por concesión multirrol | B aprobada: scope_code en cada RolePermission y registro backend de compatibilidad/evaluadores. Falta implementación; no usar máximo alcance del usuario. |
| Endpoints futuros y defectos existentes | Diseñar contratos F, corregir controladores administrativos señalados en auditoría y separación del payload multirrol/perfil. No habilitar rutas con defectos solo por tener permisos documentados. |
| Campos y contenidos | Validar allowlist general de clientes/perfil, proyección de costos/proveedores, clasificación de informes finalizados, adjuntos publicables C y notas internas. Denegar campos/edición/publicación sensible no aprobados. |
| Archivos y cron | Confirmar despliegue de cookie/baseURL/preview y protección de uploads; scheduler debe usar autenticación de servicio separada. No conservar URL pública permanente. |
| Operaciones futuras de stock/compras | Precisar modificación/anulación/ajuste, concurrencia, motivos y movimientos. No inventar que existe UI/endpoint o conceder ajustes a Ingeniero. |
| Integridad del catálogo y transición | M0 y secuencia concreta documentados en el modelo: conservar ID 1 al conciliar AUDIT_READ, 174 canónicos y grants iniciales versionados por SequelizeMeta. Resolver 1 UserRole huérfano y 6 vínculos a 3 clientes inexistentes antes de sus FK, sin reparación automática. |
| Bootstrap y ciclo de cuenta SA | roles.codigo ya está definido por B; conservar protección concurrente de bajas/restauraciones. Bootstrap e identificación del primer usuario siguen fuera de esta tarea y requieren etapa autorizada posterior. Usuario activo se verifica por deletedAt. |

## 14. Criterios de aceptación y entrega documental

La implementación deberá cumplir todos los casos de diseño sección 11: autorización vigente en siguiente solicitud, AND/OR explícitos, separación multirrol permiso-alcance, perfiles propios sin roles, alcance comercial real C, campos sensibles, servicios cerrados, stock/lotes/movimientos, límites de Administrador, delegación sin escalamiento, protección concurrente del último Superadmin y continuidad de auditoría. Debe validar UI directa/móvil, auxiliares denegados, exports/archivos/PDF, cookie y autenticación de servicio.

Aceptación de esta entrega documental:

1. Tabla única 3.29 con 174 IDs distintos, 162 conservados y 12 añadidos; códigos G/V/P/S/No y referencias R-* válidas; no eliminaciones ni renombrados silenciosos.
2. Cada permiso distingue endpoint activo o futuro, restricciones, rol y origen; ninguno de los futuros se presenta como implementado. Cobertura de rutas activa reconciliada sin operaciones de negocio huérfanas.
3. Decisiones ya aprobadas reemplazan contradicciones del diseño previo; propuestas individuales y cuestiones pendientes explícitas, con No ante ambigüedad sensible.
4. No hay segunda matriz de asignaciones ni listado plano de alcances que mezcle roles; pruebas futuras incluyen consulta G + edición V.
5. AUDIT_READ conserva acceso durante transición; Superadmin no depende de asignaciones individuales ni omite transacciones/reglas.
6. Auditorías y restantes archivos se preservan; la consolidación original escribió sus dos documentos autorizados; etapa 3.1 añade únicamente authorization-data-model.md y registra estas ratificaciones en los dos anteriores. Validación mediante lectura, chequeos estructurales y hashes; sin ejecutar migraciones, APIs, servidores, base de datos o instalación.

Archivos de entrega: este documento nuevo y authorization-design.md actualizado. Los permisos con rutas activas se contaron por existencia de al menos una ruta, no por pruebas de funcionamiento. No se verificaron usuarios/permisos reales en producción ni se corrigieron defectos del código. Las asignaciones configurables y políticas descritas son requisitos para la siguiente etapa, no capacidades ya disponibles.

### Registro de etapa 3.1 — 2026-12-22

Ratificaciones: DF-CONVERSION, DF-BORRADO y R-5/6/7 con origen histórico PC-5/6/7. No cambian las asignaciones, restricciones ni estados A/F de 3.29; no se ratifican PC-3/4/AUX. La evidencia y la entrega de la consolidación original descritas arriba son históricas. El [modelo de datos y migraciones propuesto](authorization-data-model.md) requiere aprobación técnica antes de etapa 3.2 y no se presenta como implementado.

### Simplificación aprobada y diagnóstico — 2026-12-28

Se aprueban B, roles.codigo y role_permissions.scope_code sin nuevas tablas RBAC; permisos/scopes validados centralmente, una concesión por par y efecto en siguiente solicitud. Superadmin configura alcances compatibles; A solo asigna INGENIERO/CLIENTE con techo cerrado y controles de cuentas/credenciales, sin flags ni delegación genérica. SequelizeMeta controla las migraciones de inicialización, sin sincronización al arrancar ni reponer revocaciones. M0 de desarrollo se ejecutó tras confirmación expresa, solo lectura; no se implementó bootstrap ni se modificaron datos. El catálogo, ratificaciones DF-CONVERSION/DF-BORRADO/R-5/6/7 y pendientes PC-3/4/AUX se conservan. El modelo contiene evidencia física, mapeo y bloqueos; las entregas y límites anteriores son históricos.
