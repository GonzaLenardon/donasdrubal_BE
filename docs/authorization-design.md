# Diseño funcional definitivo de autorización RBAC y Data Scoping

**Proyecto:** Don Asdrúbal CRM  
**Consolidación documental:** 2026-12-22  
**Estado:** alternativa B simplificada aprobada el 2026-12-28; M0 de desarrollo realizado solo con lectura; PC-3/PC-4/PC-AUX continúan pendientes; ninguna implementación realizada.

**Decisiones vinculantes:** [authorization-functional-decisions.md](authorization-functional-decisions.md).  
**Trazabilidad:** [auditoría backend](authorization-audit.md) y [auditoría frontend](../../donasdrubal_FE/docs/authorization-frontend-audit.md), conservadas sin modificaciones.

## 1. Objetivo, vigencia y fuente única

Esta edición sustituye las asignaciones y preguntas resueltas del diseño anterior por las aprobaciones de los siete bloques comunicadas por el responsable del proyecto. Conserva los hallazgos técnicos como brechas de implementación. Una pantalla expuesta, un endpoint activo o una propuesta no constituyen una autorización funcional aprobada.

La tabla de **sección 3.29 es la única fuente para el catálogo y las asignaciones iniciales**. No existe otra matriz en este documento ni en el de decisiones. Este último registra motivos, límites, pendientes y aceptación mediante referencias a 3.29. Los cambios posteriores de asignaciones serán configurables en backend y administrados desde frontend; no habrá matrices funcionales hardcodeadas en controladores.

Se leyeron íntegramente los tres documentos de referencia. Solo se verificaron en código las dudas necesarias para consolidarlos: estado de Users/Roles, provisión y conversión de clientes, lotes en stock, rutas activas y transición de auditoría. La consolidación original no volvió a consultar base. El 2026-12-28 se ejecutó M0 de solo lectura sobre desarrollo expresamente confirmado por el usuario; los resultados físicos vigentes y sus bloqueos están en [authorization-data-model.md, sección 2](authorization-data-model.md#2-m0-diagnóstico-físico-verificado). Las auditorías originales siguen siendo evidencia histórica.

## 2. Arquitectura y contrato de autorización

### 2.1. Responsabilidades separadas

1. **Autenticación:** validar sesión e identidad y cargar un Users vigente desde base. El JWT no es la fuente definitiva de roles, permisos ni alcance.
2. **RBAC:** resolver Users → UserRoles → Roles → RolePermissions → Permissions desde información actualizada por solicitud; acumular permisos de todos los roles sin duplicados. La siguiente solicitud posterior al commit de un cambio debe reflejarlo. Una caché con solo TTL no cumple: requiere invalidación consistente antes de atender esa solicitud; se prefiere consulta por solicitud.
3. **Data Scoping:** resolver, por cada permiso concedido y rol que lo concede, los registros y restricciones de campos aplicables.
4. **Reglas de negocio:** validar estado, cantidades, lotes, cierres, integridad, transacciones y efectos secundarios.
5. **Auditoría:** registrar operaciones y cambios de autorizaciones; no registrar contraseñas, tokens ni material sensible.

Cada ruta declarará clasificación pública, de servicio, de sesión o privada de negocio; estas últimas declaran permisos y combinación AND/OR explícitos. Sin declaración válida se deniega. Usuario autenticado sin roles o sin permisos efectivos no accede a operaciones de negocio protegidas, incluido perfil; verify/logout siguen siendo operaciones de sesión. No se asignan permisos por pertenecer a un grupo implícito. Sesión inválida: 401; autenticado sin autorización: 403; fuera de alcance: 404/contenido vacío conforme al contrato que evite revelar existencia. No sustituir 403 por cierre de sesión.

### 2.2. Múltiples roles sin ampliación cruzada

La resolución conserva concesiones con procedencia: `(usuario, rol, permiso, política de alcance, restricciones)`. El conjunto de identificadores efectivos se acumula; el alcance **no** se calcula uniendo primero todos los roles.

Para una acción p sobre registro x, autorizar si existe una concesión de p cuyo predicado de alcance y restricciones admite x. Dentro del mismo permiso se unen solamente las concesiones válidas para ese permiso. Para acciones AND, comprobar cada permiso requerido sobre el mismo registro y las entidades relacionadas; se intersectan sus condiciones. OR elige una alternativa completa con su política, nunca una mezcla de permiso de una rama y alcance de otra. Sin concesión aplicable: denegar.

Ejemplo obligatorio: un rol concede clientes.view con G y otro clientes.update con V. La lectura es global; la actualización queda V. Un permiso global de consulta de stock tampoco autoriza modificar compras, clientes o remitos. Para modificar campos sensibles de cliente se requiere clientes.update **AND** el permiso específico de cada campo presente, todos con alcance sobre ese mismo cliente. Ver sección 5 y DF-ALCANCE en el documento de decisiones.

No debe asignarse a un permiso concedido por un rol personalizado la mayor amplitud de otro rol del usuario. Toda concesión conserva scope_code VARCHAR(64) en role_permissions, con una fila por (role_id,permission_id), sin default GLOBAL. Un registro central backend valida permiso/política/evaluador; NULL, desconocido, incompatible o no implementado deniega. G/V/P/S son categorías documentales traducidas por dominio, no valores físicos directos. Esta alternativa B fue aprobada el 2026-12-28; no requiere tablas adicionales de políticas.

### 2.3. Superadmin y Administrador

Superadmin se resuelve exclusivamente en backend desde el identificador técnico estable **SUPERADMIN**, cuya representación persistente aún debe implementarse: Roles actualmente solo tiene id/nombre/descripcion/deletedAt. No usar nombre visible, ID numérico fijo, bandera frontend o JWT antiguo para resolver esta condición. Tiene todos los permisos actuales y futuros y alcance global sin filas individuales role_permissions; ello no crea endpoints inexistentes. Respeta autenticación, integridad, transacciones, reglas de negocio, contratos de endpoints y auditoría.

Administrador solo obtiene permisos asignados y alcance de la concesión correspondiente. Puede gestionar usuarios comunes y asignar únicamente INGENIERO/CLIENTE bajo R-DELEGACION; no ADMINISTRADOR, SUPERADMIN ni roles personalizados. Tampoco modifica políticas de alcance ni cuentas privilegiadas. No puede eliminar usuarios, crear/editar/eliminar roles, administrar el catálogo de permisos o sus asignaciones, modificar cuentas con SUPERADMIN ni asignar/revocar ese rol. Las operaciones reservadas a Superadmin son invariantes backend, no simples botones ni una eventual asignación accidental de permiso a Administrador.

### 2.4. Usuarios activos y último Superadmin

Verificación: `src/models/users.js` define `paranoid: true`, timestamps y ningún campo activo; login consulta Users con comportamiento paranoid por defecto. **Activo a efectos actuales de esta protección: usuario existente con deletedAt = NULL**. No equivale a sesión conectada ni a JWT vigente. Roles también usa paranoid: excluir roles eliminados y relaciones huérfanas. No se infiere una bandera de desactivación inexistente; si se incorpora, deberá añadirse al predicado y a todas las operaciones protegidas.

No eliminar lógica/físicamente, desactivar ni revocar la última asignación de un Superadmin activo. Solo Superadmin asigna/revoca SUPERADMIN y modifica cuentas Superadmin. Bloquear también borrado de ese rol con asignaciones. Proteger todas las vías, incluidas eliminación de cliente que hoy elimina Users/UserRoles, reemplazo masivo de roles, cascadas, restauraciones y tareas de mantenimiento.

La comprobación y mutación deben estar en una misma transacción, serializadas sobre un punto de bloqueo estable común a todas las operaciones del conjunto protegido (por ejemplo la fila del rol técnico), con bloqueo de filas relevantes, recuento consistente y validación tras adquirir bloqueos. Bloquear solo la cuenta objetivo permite que dos operaciones distintas eliminen a los dos últimos; está prohibido ese resultado. Orden de locks uniforme, manejo de deadlocks/reintentos, auditoría y rollback sin estado parcial. La implementación debe demostrar que al menos uno permanece después de dos intentos concurrentes y contemplar la inicialización controlada del primer Superadmin sin endpoint público.

## 3. Catálogo y convenciones

### 3.1 a 3.28. Dominios y trazabilidad

Los dominios de la edición previa se conservan en los identificadores de la tabla única: usuarios; roles/permisos/asignaciones; clientes/prospectos; máquinas/tipos/calibraciones/pozos/muestras/jornadas; alertas/notas; informes/dashboards; productos/marcas/presentaciones/depósitos/proveedores/compras/remitos/facturas/prefacturas/listas/descuentos/alícuotas/rubros/subrubros/variantes/stock; auditoría y catálogos auxiliares. Se retiraron las tablas duplicadas por dominio y la matriz resumida para impedir divergencias. La trazabilidad anterior está en las auditorías originales y en sección 4 de esta edición.

Los identificadores siguen modulo.accion y acciones compuestas existentes; son contratos estables, inmutables desde la interfaz. Se conservan los 162 nombres anteriores. No se crean permisos redundantes por endpoint auxiliar si el contrato existente cubre exactamente la misma acción.

### 3.29. Catálogo normalizado de permisos

**174 identificadores únicos: 162 con al menos un endpoint activo asociado y 12 sin endpoint activo (funcionalidad futura).** Activo significa ruta registrada, no RBAC implementado, ausencia de defectos ni UI completa. Varios permisos pueden compartir un endpoint con comprobaciones por campos; un permiso puede cubrir varias rutas.

Convenciones de asignación (no son necesariamente valores físicos de role_permissions):

- **G:** permitido con alcance global para la acción.
- **V:** permitido sobre registros vinculados; la relación concreta la define la política referida.
- **P:** permitido sobre registros propios.
- **S:** permitido sin alcance de pertenencia aplicable (catálogos o acciones sin dueño). No significa acceso a campos sensibles.
- **No:** denegado; no generar asignación.
- Superadmin figura G por su excepción; el contrato de un endpoint de perfil propio sigue refiriéndose al sujeto autenticado, no admite seleccionar arbitrariamente otro usuario.

**Estado BE/FE:** A = al menos una ruta backend activa; F = ningún endpoint activo. FE = existe consumidor según auditoría frontend; sin UI = no se comprobó entrada activa; adaptación = el flujo o autorización de campos aún debe adaptarse. Ninguna fila presupone que RBAC esté implementado.

**Origen de cada asignación:** E-G = decisiones generales explícitas; E-B1…E-B7 = aprobación explícita de bloque; D-3.28 = decisión conservada del diseño anterior sin conflicto; PC-3/PC-4/PC-AUX = propuestas todavía no ratificadas. **R-5/R-6/R-7 = ratificación expresa del 2026-12-22, etapa 3.1, de las asignaciones conservadoras originalmente PC-5/PC-6/PC-7**, respectivamente. El cambio de origen conserva los valores G/V/P/S/No, estados y restricciones de cada fila. Los No ratificados siguen denegados. Cuando se comparte origen se especifican los roles. Los positivos de propuestas restantes no se generan ni activan hasta su validación; las asignaciones ratificadas requieren implementación y validación técnica antes del despliegue. Los permisos F siguen siendo futuros y no generan asignaciones operativas automáticas.

Las restricciones R-* son parte obligatoria de cada fila y están definidas en sección 5; deben acompañar la concesión al generar políticas, además del identificador del permiso.

| Identificador técnico | Descripción | Endpoint asociado / contrato | Estado BE/FE | Superadmin | Administrador | Ingeniero | Cliente | Política adicional | Origen de las asignaciones |
|---|---|---|---|---|---|---|---|---|---|
| `usuarios.view` | Consultar usuarios | `GET /user` | A / FE | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.view_detail` | Consultar un usuario por ID | `GET /user/:user_id` | A / sin UI | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.create` | Crear usuarios | `POST /user` | A / FE | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.update` | Modificar datos del usuario | `PUT /user` | A / FE | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.delete` | Eliminar usuarios | Sin endpoint activo; contrato por definir (no inventar DELETE existente). | F / sin UI | G | No | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.engineers.view` | Consultar usuarios con rol Ingeniero | `GET /user/ingenieros` | A / FE | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.roles.view` | Consultar roles de un usuario | `GET /user/:user_id/roles` | A / sin UI | G | G | No | No | R-USUARIOS | SA/A/I/C: E-B1 |
| `usuarios.roles.assign` | Asignar o revocar roles de un usuario | `POST /user/role` | A / FE; adaptación | G | G | No | No | R-DELEGACION | SA/A/I/C: E-B1 |
| `roles.view` | Consultar roles | `GET /roles`, `GET /roles/:role_id` | A / FE | G | S | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `roles.create` | Crear roles | `POST /roles` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `roles.update` | Modificar roles | `PUT /roles/:role_id` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `roles.delete` | Eliminar roles | `DELETE /roles/:role_id` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `permissions.view` | Consultar permisos | `GET /permissions`, `GET /permissions/:permission_id` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `permissions.create` | Crear permisos | `POST /permissions` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `permissions.update` | Modificar permisos | `PUT /permissions/:permission_id` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `permissions.delete` | Eliminar permisos | `DELETE /permissions/:permission_id` | A / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `role_permissions.view` | Consultar permisos asignados a roles | Sin endpoint activo; rutas comentadas; contrato de consulta/asignación/revocación por diseñar. | F / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `role_permissions.assign` | Asignar permisos a roles | Sin endpoint activo; rutas comentadas; contrato de consulta/asignación/revocación por diseñar. | F / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `role_permissions.revoke` | Revocar permisos de roles | Sin endpoint activo; rutas comentadas; contrato de consulta/asignación/revocación por diseñar. | F / sin UI | G | No | No | No | R-RBAC | SA/A/I/C: E-B1 |
| `clientes.view` | Consultar clientes | `GET /clientes`, `GET /clientes/:cliente_id` | A / FE | G | G | V | P | R-CLIENTES | SA/A/I/C: E-B2 |
| `clientes.create` | Crear clientes | `POST /clientes` | A / FE | G | G | No | No | R-ALTA | SA/A/I/C: E-B2 |
| `clientes.update` | Modificar clientes | `PUT /clientes/:cliente_id` | A / FE | G | G | V | No | R-CLIENTES | SA/A/I/C: E-B2 |
| `clientes.delete` | Eliminar clientes | `DELETE /clientes/:cliente_id` | A / FE | G | G | No | No | R-BORRADO | SA/A/I/C: E-B2 |
| `prospectos.view` | Consultar prospectos | `GET /prospectos`, `GET /prospectos/:id` | A / FE | G | G | V | No | R-PROSPECTOS | SA/A/I/C: E-B2 |
| `prospectos.create` | Crear prospectos | `POST /prospectos` | A / FE | G | G | V | No | R-PROSPECTOS | SA/A/I/C: E-B2 |
| `prospectos.update` | Modificar prospectos | `PUT /prospectos/:id` | A / FE | G | G | V | No | R-PROSPECTOS | SA/A/I/C: E-B2 |
| `prospectos.convert` | Convertir prospecto en cliente | `POST /prospectos/:id/convertir` | A / FE | G | G | No | No | R-CONVERSION | SA/A/I/C: E-B2 |
| `prospectos.invite` | Crear invitación de registro | `POST /prospectos/:id/invitacion` | A / FE | G | G | V | No | R-PROSPECTOS | SA/A/I/C: E-B2 |
| `maquinas.view` | Consultar máquinas | `GET /maquinas`, `GET /clientes/:cliente_id/maquinas/` | A / FE | G | G | V | P | R-TECNICOS | SA/A/I/C: E-B3 |
| `maquinas.create` | Crear máquinas | `POST /clientes/:cliente_id/maquinas` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `maquinas.update` | Modificar máquinas | `PUT /clientes/:cliente_id/maquinas/:maquina_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `maquinas.delete` | Eliminar máquinas | `DELETE /maquinas/:id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `maquinas_tipos.view` | Consultar tipos de máquina | `GET /maquinas_tipos`, `GET /maquina_tipo/:maquina_tipo_id` | A / FE | G | S | S | No | R-CATALOGO-TECNICO | SA/A/I: E-B3; C: PC-3 |
| `maquinas_tipos.create` | Crear tipos de máquina | `POST /maquina_tipo` | A / FE | G | S | No | No | R-CATALOGO-TECNICO | SA/A/I/C: E-B3 |
| `maquinas_tipos.update` | Modificar tipos de máquina | `PUT /maquina_tipo/:maquina_tipo_id` | A / FE | G | S | No | No | R-CATALOGO-TECNICO | SA/A/I/C: E-B3 |
| `maquinas_tipos.delete` | Eliminar tipos de máquina | `DELETE /maquina_tipo` | A / sin UI | G | S | No | No | R-CATALOGO-TECNICO | SA/A/I/C: E-B3 |
| `calibraciones.view` | Consultar calibraciones | `GET /clientes/:cliente_id/maquinas/:maquina_id/calibraciones/` | A / FE | G | G | V | P | R-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.create` | Crear calibraciones | `POST /calibraciones` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.update` | Modificar calibraciones | `PUT /calibraciones/:calibracion_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.close` | Cerrar calibraciones | `PUT /calibraciones/close/:id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.open` | Reabrir calibraciones | `PUT /calibraciones/open/:id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `calibraciones.delete` | Eliminar calibraciones | `DELETE /calibraciones` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `calibraciones.upload` | Subir archivo de calibración | `POST /calibraciones/upload` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.pdf.view` | Visualizar PDF de calibración | `GET /calibraciones/:id/pdf`, `GET /calibraciones/:id/preview-pdf` | A / FE | G | G | V | P | R-INFORMES-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.pdf.email` | Enviar PDF por email | `POST /calibraciones/:id/email-pdf` | A / sin UI | G | G | V | No | R-INFORMES-TECNICOS | SA/A/I/C: E-B3 |
| `calibraciones.pdf.cleanup` | Limpiar PDFs antiguos | `DELETE /calibraciones/pdfs/cleanup` | A / sin UI | G | G | No | No | R-LIMPIEZA | SA/A/I/C: E-B3 |
| `pozos.view` | Consultar pozos | `GET /pozos`, `GET /pozos/:pozo_id`, `GET /clientes/:cliente_id/pozos` | A / FE | G | G | V | P | R-TECNICOS | SA/A/I/C: E-B3 |
| `pozos.create` | Crear pozos | `POST /clientes/:cliente_id/pozos` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `pozos.update` | Modificar pozos | `PUT /clientes/:cliente_id/pozos/:pozo_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `pozos.delete` | Eliminar pozos | `DELETE /pozos/:id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `pozos.report` | Generar informe de pozos | `POST /informes/pozos_ok`, `POST /informes/pozos` | A / FE | G | G | V | P | R-INFORMES-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.view` | Consultar muestras | `GET /muestras_agua`, `GET /muestras_agua/:muestra_agua_id`, `GET /pozos/:pozo_id/muestras_agua`, `GET /pozos/:pozo_id/muestras_agua/:muestra_agua_id`, `GET /clientes/:cliente_id/pozos/:pozo_id/muestras_agua`, `GET /clientes/:cliente_id/pozos/:pozo_id/muestras_agua/:muestra_agua_id` | A / FE | G | G | V | P | R-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.create` | Crear muestras | `POST /muestras_agua` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.update` | Modificar muestras | `PUT /muestras_agua/:muestra_agua_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.close` | Cerrar muestras | `PUT /muestras_agua/close/:muestra_agua_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.open` | Reabrir muestras | `PUT /muestras_agua/open/:muestra_agua_id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `muestras.delete` | Eliminar muestras | `DELETE /muestras_agua` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `muestras.upload` | Subir archivo de muestra | `POST /muestrasAgua/upload` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `muestras.report` | Generar/consultar informe de muestra | `GET /informes/muestra/:muestra_id` | A / FE | G | G | V | P | R-INFORMES-TECNICOS | SA/A/I/C: E-B3 |
| `jornadas.view` | Consultar jornadas | `GET /jornadas`, `GET /jornadas/:jornada_id`, `GET /clientes/:cliente_id/jornadas` | A / FE | G | G | V | P | R-TECNICOS | SA/A/I/C: E-B3 |
| `jornadas.create` | Crear jornadas | `POST /clientes/:cliente_id/jornadas` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `jornadas.update` | Modificar jornadas | `PUT /clientes/:cliente_id/jornadas/:jornada_id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `jornadas.close` | Cerrar jornadas | `PUT /jornadas/close/:id` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `jornadas.open` | Reabrir jornadas | `PUT /jornadas/open/:id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `jornadas.delete` | Eliminar jornadas | `DELETE /jornadas/:id` | A / FE | G | G | No | No | R-CERRADOS | SA/A/I/C: E-B3 |
| `jornadas.upload` | Subir archivo de jornada | `POST /jornadas/upload` | A / FE | G | G | V | No | R-TECNICOS | SA/A/I/C: E-B3 |
| `alertas.view` | Consultar alertas | `GET /alertas/to_user/:to_user_id`, `GET /alertas/from_user/:from_user_id` | A / FE | G | G | P | P | R-COMUNICACIONES | SA: E-G; A/I/C: R-7 |
| `alertas.create` | Crear alerta | `POST /alertas` | A / FE | G | G | P | No | R-COMUNICACIONES | SA: E-G; A/I/C: R-7 |
| `alertas.update` | Modificar alerta | `PUT /alertas/:alerta_id` | A / FE | G | G | P | P | R-COMUNICACIONES | SA: E-G; A/I/C: R-7 |
| `alertas.delete` | Eliminar alerta | `DELETE /alertas/:alerta_id` | A / FE | G | G | No | No | R-COMUNICACIONES-SENSIBLES | SA: E-G; A/I/C: R-7 |
| `alertas.generate` | Generar alertas por servicios | `POST /alertaservicios` | A / FE | G | G | No | No | R-CAMPANAS | SA: E-G; A/I/C: R-7 |
| `notas.view` | Consultar notas | `GET /clientes/:cliente_id/notas`, `GET /user/:usuario_id/notas` | A / FE | G | G | V | No | R-NOTAS | SA: E-G; A/I/C: R-7 |
| `notas.create` | Crear notas | `POST /clientes/:cliente_id/notas` | A / FE | G | G | V | No | R-NOTAS | SA: E-G; A/I/C: R-7 |
| `notas.update` | Modificar notas | `PUT /clientes/:cliente_id/notas/:id` | A / FE | G | G | No | No | R-COMUNICACIONES-SENSIBLES | SA: E-G; A/I/C: R-7 |
| `notas.delete` | Eliminar notas | `DELETE /clientes/:cliente_id/notas/:id` | A / FE | G | G | No | No | R-COMUNICACIONES-SENSIBLES | SA: E-G; A/I/C: R-7 |
| `informes.resumen.generate` | Generar resumen semanal | `POST /informes/resumen/rango` | A / FE | G | G | No | No | R-REPORTES | SA: E-G; A/I/C: R-7 |
| `informes.crm.generate` | Generar informe CRM configurable | `POST /reportes-crm/informe` | A / FE | G | G | V | No | R-REPORTES | SA: E-G; A/I/C: R-7 |
| `dashboards.client.view` | Consultar dashboard de un cliente | `GET /clientes/:cliente_id/stats`, `GET /clientes/:cliente_id/analisis-chart`, `GET /clientes/:cliente_id/calibraciones-chart`, `GET /clientes/:cliente_id/jornadas-chart`, `GET /clientes/:cliente_id/services-chart`, `GET /clientes/:cliente_id/machines-chart`, `GET /clientes/:cliente_id/upcoming-services` | A / FE | G | G | V | P | R-REPORTES | SA: E-G; A/I/C: R-7 |
| `dashboards.user.view` | Consultar dashboard operativo del usuario | `POST /dashboard/user/services`, `POST /dashboard/user/machines`, `GET /dashboard/user/servicesToClients` | A / FE | G | G | V | No | R-REPORTES | SA: E-G; A/I/C: R-7 |
| `dashboards.totals.view` | Consultar totales del dashboard | `GET /dashboard/services/totales` | A / FE | G | G | V | No | R-REPORTES | SA: E-G; A/I/C: R-7 |
| `productos.view` | Consultar productos | `GET /stock/products` | A / sin UI | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `productos.create` | Crear productos | `POST /stock/products` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `productos.update` | Modificar productos | `PUT /stock/products/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `productos.delete` | Eliminar productos | `DELETE /stock/products/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `productos.image.update` | Subir imagen de producto | `PUT /stock/products/:id/image` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `productos.image.delete` | Eliminar imagen de producto | `DELETE /stock/products/:id/image` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `marcas.view` | Consultar marcas | `GET /stock/product-brands` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `marcas.create` | Crear marcas | `POST /stock/product-brands` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `marcas.update` | Modificar marcas | `PUT /stock/product-brands/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `marcas.delete` | Eliminar marcas | `DELETE /stock/product-brands/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `presentaciones.view` | Consultar presentaciones | `GET /stock/presentations` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `presentaciones.create` | Crear presentaciones | `POST /stock/presentations` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `presentaciones.update` | Modificar presentaciones | `PUT /stock/presentations/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `presentaciones.delete` | Eliminar presentaciones | `DELETE /stock/presentations/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `depositos.view` | Consultar depósitos | `GET /stock/warehouses` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `depositos.create` | Crear depósitos | `POST /stock/warehouses` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `depositos.update` | Modificar depósitos | `PUT /stock/warehouses/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `depositos.delete` | Eliminar depósitos | `DELETE /stock/warehouses/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `proveedores.view` | Consultar proveedores | `GET /stock/providers` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `proveedores.create` | Crear proveedores | `POST /stock/providers` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `proveedores.update` | Modificar proveedores | `PUT /stock/providers/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `proveedores.delete` | Eliminar proveedores | `DELETE /stock/providers/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `compras.view` | Consultar compras | `GET /stock/purchases` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `compras.create` | Crear compras | `POST /stock/purchases` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `remitos.view` | Consultar remitos | `GET /stock/remitos`, `GET /stock/remitos/:id` | A / FE | G | G | V | No | R-REMITOS | SA/A/I/C: E-B5 |
| `remitos.create` | Crear remito normal | `POST /stock/remitos` | A / FE | G | G | V | No | R-REMITOS | SA/A/I/C: E-B5 |
| `remitos.create_internal` | Crear remito interno | `POST /stock/remitos/internos` | A / FE | G | G | P | No | R-REMITOS | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.confirm` | Confirmar remito | `PUT /stock/remitos/:id/confirm` | A / FE | G | G | No | No | R-REMITOS-SENSIBLES | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.cancel` | Cancelar remito | `PUT /stock/remitos/:id/cancel` | A / FE | G | G | No | No | R-REMITOS-SENSIBLES | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.photo.update` | Subir foto de remito | `PUT /stock/remitos/:id/photo` | A / sin UI | G | G | No | No | R-REMITOS-SENSIBLES | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.files.view` | Consultar archivos de remito | `GET /stock/remitos/:remitoId/archivos` | A / FE | G | G | V | No | R-REMITOS | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.files.create` | Adjuntar archivos | `POST /stock/remitos/:remitoId/archivos` | A / FE | G | G | V | No | R-REMITOS | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.files.delete` | Eliminar archivos | `DELETE /stock/remitos/:remitoId/archivos/:archivoId` | A / FE | G | G | No | No | R-REMITOS-SENSIBLES | SA: E-G; A/I: R-5; C: E-B5 |
| `remitos.missing.view` | Consultar faltantes de remitos | `GET /stock/remitos/faltantes`, `GET /stock/remitos/faltantes/agrupados`, `GET /stock/remitos/faltantes/deposito/:deposito_id`, `GET /stock/remitos/faltantes/deposito/:deposito_id/agrupados`, `GET /stock/remitos/faltantes/ingeniero/:ingeniero_id`, `GET /stock/remitos/faltantes/ingeniero/:ingeniero_id/agrupados` | A / FE | G | G | V | No | R-REMITOS | SA: E-G; A/I: R-5; C: E-B5 |
| `facturas.view` | Consultar facturas | `GET /stock/facturas`, `GET /stock/facturas/:id` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `facturas.available.view` | Consultar remitos disponibles | `GET /stock/facturas/remitos-disponibles`, `GET /stock/facturas/disponible` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `facturas.quote` | Cotizar por ítem | `POST /stock/facturas/cotizar` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `facturas.create` | Crear factura | `POST /stock/facturas` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `facturas.update_data` | Modificar datos de factura | `PUT /stock/facturas/:id/datos` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `facturas.cancel` | Anular factura | `PUT /stock/facturas/:id/anular` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `prefacturas.view` | Consultar prefacturas | `GET /stock/prefacturas`, `GET /stock/prefacturas/:id` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `prefacturas.create` | Crear prefactura | `POST /stock/prefacturas` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `prefacturas.reserve` | Reservar prefactura | `POST /stock/prefacturas/:id/reservar` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `prefacturas.release` | Liberar prefactura | `POST /stock/prefacturas/:id/liberar` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `prefacturas.convert` | Convertir prefactura en factura | `POST /stock/prefacturas/:id/convertir` | A / FE | G | G | No | No | R-COMERCIAL-SENSIBLE | SA: E-G; A: R-6; I/C: E-B6 (No ante ambigüedad) |
| `listas_precios.view` | Consultar listas | `GET /stock/listas-precios` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.create` | Crear listas | `POST /stock/listas-precios` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.update` | Modificar listas | `PUT /stock/listas-precios/:id` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.delete` | Eliminar listas | `DELETE /stock/listas-precios/:id` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.items.view` | Consultar ítems de lista | `GET /stock/listas-precios/:id/items` | A / FE | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.items.create` | Agregar ítems | `POST /stock/listas-precios/:id/items` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.items.update` | Modificar ítems | `PUT /stock/listas-precios/:id/items/:itemId` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `listas_precios.items.delete` | Eliminar ítems | `DELETE /stock/listas-precios/:id/items/:itemId` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.view` | Consultar descuentos | `GET /stock/descuentos-cliente` | A / sin UI | G | G | V | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.client_list.view` | Consultar lista de precios del cliente | `GET /stock/descuentos-cliente/lista` | A / FE | G | G | V | P | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.create` | Crear descuento | `POST /stock/descuentos-cliente` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.update` | Modificar descuento | `PUT /stock/descuentos-cliente/:id` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.delete` | Eliminar descuento | `DELETE /stock/descuentos-cliente/:id` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `descuentos.apply_mass` | Aplicar descuento masivo | `POST /stock/descuentos-cliente/masivo` | A / FE | G | G | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `alicuotas.view` | Consultar alícuotas | `GET /stock/alicuotas` | A / FE | G | S | S | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `alicuotas.create` | Crear alícuotas | `POST /stock/alicuotas` | A / FE | G | S | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `alicuotas.update` | Modificar alícuotas | `PUT /stock/alicuotas/:id` | A / FE | G | S | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `alicuotas.delete` | Eliminar alícuotas | `DELETE /stock/alicuotas/:id` | A / FE | G | S | No | No | R-COMERCIAL | SA: E-G; A/I/C: R-6 |
| `rubros.view` | Consultar rubros | `GET /stock/rubros` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `rubros.create` | Crear rubros | `POST /stock/rubros` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `rubros.update` | Modificar rubros | `PUT /stock/rubros/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `rubros.delete` | Eliminar rubros | `DELETE /stock/rubros/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `subrubros.view` | Consultar subrubros | `GET /stock/subrubros` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `subrubros.create` | Crear subrubros | `POST /stock/subrubros` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `subrubros.update` | Modificar subrubros | `PUT /stock/subrubros/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `subrubros.delete` | Eliminar subrubros | `DELETE /stock/subrubros/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.view` | Consultar variantes | `GET /stock/product-variants`, `GET /stock/product-variants/full` | A / FE | G | S | S | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.create` | Crear variantes | `POST /stock/product-variants` | A / FE defectuosa (addVariant sin importar) | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.update` | Modificar variantes | `PUT /stock/product-variants/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.delete` | Eliminar variantes | `DELETE /stock/product-variants/:id` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.ranking.update` | Modificar ranking | `PUT /stock/product-variants/:id/ranking` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `variantes.active.toggle` | Activar/desactivar variante | `PUT /stock/product-variants/:id/activo` | A / FE | G | S | No | No | R-CATALOGO | SA/A/I/C: E-B4 |
| `stock.view` | Consultar stock por depósito y total | `GET /stock/warehouse/:warehouse_id`, `GET /stock/all` | A / FE | G | S | S | No | R-STOCK | SA/A/I/C: E-B4 |
| `stock.movements.view` | Consultar movimientos de stock | `GET /stock/movements`, `GET /stock/movements/warehouse/:warehouse_id` | A / sin UI | G | S | No | No | R-MOVIMIENTOS | SA/A/I/C: E-B4 |
| `audit.view` | Consultar historial de auditoría | `GET /audit-logs` | A / sin UI | G | G | No | No | R-AUDIT | SA/A/I/C: E-B1 |
| `tipo_clientes.view` | Consultar tipos de cliente | `GET /tipoclientes` | A / FE | G | S | S | No | R-CATALOGO | SA/A: E-B2; I/C: PC-AUX |
| `tipo_servicios.create` | Crear tipo de servicio | `POST /tiposervicios` | A / sin UI | G | S | No | No | R-CATALOGO-TECNICO | SA/A: D-3.28; I/C: E-B3 |
| `clientes.engineers.assign` | Asignar/revocar ingenieros del cliente | `PUT /clientes/:cliente_id` (campos ingenieros; sin ruta separada) | A / FE; adaptación | G | G | No | No | R-CAMPOS | SA/A/I/C: E-B2 |
| `clientes.type.update` | Modificar tipo de cliente | `PUT /clientes/:cliente_id` (tipo_cliente_id; sin ruta separada) | A / FE; adaptación | G | G | No | No | R-CAMPOS | SA/A/I/C: E-B2 |
| `clientes.price_list.assign` | Asignar lista de precios a cliente | `PUT /clientes/:cliente_id` (price_list_id; sin ruta separada) | A / FE; adaptación | G | G | No | No | R-CAMPOS | SA/A/I/C: E-B2 |
| `usuarios.self.view` | Consultar perfil propio | Futuro: `GET /user/me` (propuesta de contrato, ruta inexistente) | F / sin UI | G | P | P | P | R-PERFIL | SA/A/I/C: E-B1 |
| `usuarios.self.update` | Modificar datos del perfil propio | Futuro: `PUT /user/me` (propuesta de contrato, ruta inexistente) | F / sin UI | G | P | P | P | R-PERFIL | SA/A/I/C: E-B1 |
| `usuarios.password.change` | Cambiar contraseña propia | Futuro: `PUT /user/me/password` (propuesta de contrato, ruta inexistente) | F / sin UI | G | P | P | P | R-PERFIL | SA/A/I/C: E-B1 |
| `autorizaciones.view` | Consultar autorizaciones efectivas propias; Superadmin puede consultar otras | Futuro: `GET /auth/authorizations`, `GET /user/:user_id/authorizations` (propuestas, inexistentes) | F / sin UI | G | P | P | P | R-EFECTIVOS | SA: E-G; A/I/C: PC-AUX |
| `usuarios.selectors.view` | Consultar opciones mínimas autorizadas de usuarios/responsables/destinatarios | Futuro: `GET /selectores/usuarios` (propuesta, inexistente) | F / sin UI | G | G | V | No | R-SELECTORES | SA: E-G; A/I/C: PC-AUX |
| `compras.update` | Modificar compra sin romper trazabilidad (reserva de diseño) | Sin endpoint activo; contrato y estados por definir | F / sin UI | G | No | No | No | R-FUTUROS | SA: E-G; A/I/C: PC-4 (No hasta validación) |
| `compras.cancel` | Anular compra y registrar reversión (reserva de diseño) | Sin endpoint activo; contrato y estados por definir | F / sin UI | G | No | No | No | R-FUTUROS | SA: E-G; A/I/C: PC-4 (No hasta validación) |
| `stock.adjust` | Ajustar stock manualmente con trazabilidad (reserva de diseño) | Sin endpoint activo; contrato, motivo y controles por definir | F / sin UI | G | No | No | No | R-FUTUROS | SA: E-G; A/I/C: PC-4 (No hasta validación) |
| `remitos.catalog.view` | Consultar catálogo y disponibilidad específicos para remitos | `GET /stock/remitos/catalogo/:warehouse_id` | A / FE | G | S | S | No | R-CATALOGO-REMITO | SA: E-G; A/I: R-5; C: E-B5 |


## 4. Cambios respecto de la edición anterior

- Original: 162 filas y 162 identificadores únicos; duplicados detectados: 0. De ellos, 158 ya tenían alguna ruta activa y 4 carecían de endpoint activo; las ampliaciones añaden 4 permisos sobre rutas existentes y 8 futuros.
- Definitivo documentado: 174 filas únicas; añadidos: 12; eliminados: 0; renombrados dentro del catálogo de 162: 0.
- Correspondencia: 162 permisos tienen al menos una ruta activa; 12 corresponden a capacidades sin endpoint activo. Las 210 combinaciones método/path distintas declaradas en el router se distribuyen en 198 con autorización de negocio definida en 3.29 y 12 clasificadas en sección 6. POST /user aparece dos veces: 211 declaraciones, 210 combinaciones; la coincidencia pública debe eliminarse en implementación.
- AUDIT_READ → audit.view es una transición del dato legacy, no un decimotercer añadido ni un cambio de nombre de los 162 (audit.view ya estaba). No se retira ninguna autorización existente sin conciliación.
- Se sustituyeron Sí/Alcance/Global/Pendiente por G/V/P/S/No, política explícita y origen. Se resolvieron las preguntas aprobadas (alta clientes I No, edición general I V, reaperturas I No, movimientos I No, asignación común por A permitida, autoservicio propio aprobado). Las propuestas PC-5/6/7 se ratificaron expresamente en etapa 3.1 como R-5/6/7, conservando sus No y límites; PC-3/4/AUX no se ratificaron.
- Se separa GET catálogo de remitos de remitos.view para no exigir acceso global a remitos ni a productos/stock generales solo para seleccionar existencias. El endpoint ya existe; la partición de permiso es nueva.
- No se crea stock.lots.view: getAllStock/getStockByWarehouse ya incluyen ProductLots y cantidades por depósito. Consulta general por lote se representa con stock.view; una futura búsqueda especializada seguirá bajo ese contrato si conserva la acción. No se acredita una pantalla o endpoint dedicado de lotes que no existe.
- Las capacidades de perfil, autorizaciones efectivas, selectores limitados y administración de permisos a roles requieren endpoints/UI futuros. usuarios.delete sigue siendo futuro, ahora aprobado solo para Superadmin. Las reservas de compras.update/compras.cancel/stock.adjust no afirman existencia ni aprobación detallada de estados y efectos.

### 4.1. Ampliaciones del catálogo y motivo

| Identificador añadido | Justificación y estado |
|---|---|
| `clientes.engineers.assign` | Asignar/revocar ingenieros del cliente; endpoint existente con autorización nueva o segregada. R-CAMPOS. |
| `clientes.type.update` | Modificar tipo de cliente; endpoint existente con autorización nueva o segregada. R-CAMPOS. |
| `clientes.price_list.assign` | Asignar lista de precios a cliente; endpoint existente con autorización nueva o segregada. R-CAMPOS. |
| `usuarios.self.view` | Consultar perfil propio; futuro sin endpoint activo. R-PERFIL. |
| `usuarios.self.update` | Modificar datos del perfil propio; futuro sin endpoint activo. R-PERFIL. |
| `usuarios.password.change` | Cambiar contraseña propia; futuro sin endpoint activo. R-PERFIL. |
| `autorizaciones.view` | Consultar autorizaciones efectivas propias; Superadmin puede consultar otras; futuro sin endpoint activo. R-EFECTIVOS. |
| `usuarios.selectors.view` | Consultar opciones mínimas autorizadas de usuarios/responsables/destinatarios; futuro sin endpoint activo. R-SELECTORES. |
| `compras.update` | Modificar compra sin romper trazabilidad (reserva de diseño); futuro sin endpoint activo. R-FUTUROS. |
| `compras.cancel` | Anular compra y registrar reversión (reserva de diseño); futuro sin endpoint activo. R-FUTUROS. |
| `stock.adjust` | Ajustar stock manualmente con trazabilidad (reserva de diseño); futuro sin endpoint activo. R-FUTUROS. |
| `remitos.catalog.view` | Consultar catálogo y disponibilidad específicos para remitos; endpoint existente con autorización nueva o segregada. R-CATALOGO-REMITO. |


### 4.2. Transición AUDIT_READ a audit.view

La auditoría backend y la migración `20261028000001-create-audit-logs.cjs:36-48` documentan AUDIT_READ y sus asignaciones a Administrador. El router actual verifica rol para auditoría; no existe todavía la autorización moderna audit.view aplicada a ese endpoint.

Plan para implementación posterior: inventariar filas y relaciones actuales sin asumir que la base sigue igual; crear o localizar audit.view; si solo hay legacy, preferir cambio controlado que conserve ID y relaciones; si existen ambos, unir todas las asignaciones por role_id sin duplicados en transacción y conservar evidencia de IDs de origen. No reemplazar enlaces personalizados por una lista fija de administradores. Durante despliegue mixto, resolver temporalmente AUDIT_READ como alias **exclusivo** de audit.view; no son dos capacidades independientes ni se permite crear el alias desde UI. Actualizar lectores/seed idempotente para evitar recrear el nombre antiguo, probar continuidad de acceso y revocación, y retirar el alias solamente después de verificar todas las referencias y enlaces. No ejecutar la migración histórica de nuevo ni modificarla en esta tarea. Auditoría y rollback preservan autorizaciones, sin borrar primero el permiso antiguo.

## 5. Políticas de alcance y restricciones adicionales

Las referencias de la tabla son normativas y complementan cada permiso. Se evalúan sobre la concesión que autoriza la acción, sin tomar alcance prestado de otra. En creación se validan las entidades existentes relacionadas antes de persistir; IDs de URL/body son solicitudes, nunca prueba de pertenencia. Consultas de listas, detalle, agregados, joins, exports, informes, ficheros y operaciones masivas deben usar la misma política.

| Política | Regla obligatoria |
|---|---|
| R-GENERAL | Sin concesión y política válida se deniega. Toda mutación conserva integridad, estados, transacciones y auditoría. |
| R-USUARIOS | A gestiona solo cuentas comunes ajenas a la protección privilegiada; verificar todos los roles y capacidades del objetivo, no roles[0]. No modificar cuentas ADMINISTRADOR/SUPERADMIN ni usar roles personalizados/no clasificados para eludir el control. Aplicar el límite también a email/credenciales y otras vías de toma de cuenta. usuarios.update no modifica roles ni permisos; el autoservicio propio conserva su contrato separado. Las consultas administrativas no son selectores ni perfil propio. |
| R-DELEGACION | Simplificación aprobada 2026-12-28: A con usuarios.roles.assign solo asigna INGENIERO/CLIENTE a cuenta común ajena. No asigna ADMINISTRADOR/SUPERADMIN/personalizados, no modifica sus propias asignaciones, cuentas privilegiadas, grants o scopes. Una protección central contrasta todos los grants/scopes/restricciones de los dos roles con un techo cerrado derivado de 3.29 y verifica permisos/cobertura administrativa del actor y resultado multirrol. No basta el código; ampliación o caso desconocido bloquea delegación. Validación y escritura bajo lock común y transacción, incluso frente a cambios concurrentes de grants. No hay indicador persistente, jerarquía ni comparación genérica de políticas; ver modelo secciones 7–8. Revocación/reemplazo ambiguos no se infieren de la facultad de asignar. |
| R-RBAC | Crear/editar/eliminar roles, catálogo de permisos y asignaciones permiso-rol son exclusivas de SA. roles.view de A consulta solo la información necesaria de roles comunes, sin catálogo de permisos ni facultad de mutación. Identificadores de permisos inmutables en UI; descriptions sí editables. Crear permiso no crea ruta ni capacidad en controladores. No borrar roles/permisos con relaciones vigentes: propuesta conservadora de bloqueo hasta revocación autorizada, nunca cascada silenciosa. No borrar ni mutar el código del rol protegido. |
| R-PERFIL | Sujeto derivado de sesión. Permitir únicamente datos de perfil aprobados (nombre/email/teléfono con validaciones); contraseña por operación propia con verificación de credencial actual y política segura. Prohibidos role_id, roles, permisos, condición Superadmin, user_id ajeno, salt/hash o cualquier campo administrativo. Resolver en futuro contrato /user/me antes de /user/:user_id. No reutilizar usuarios.update administrativo para conceder autoservicio. |
| R-EFECTIVOS | Consultar propias autorizaciones y políticas sin ampliar permisos; solo SA consulta otras identidades. Respuesta sin secretos ni asignaciones de terceros. Un conjunto plano de nombres no debe presentarse como autorización global: incluir límites por permiso. Es futuro; verify puede seguir dando identidad de sesión y conjunto vacío sin habilitar operaciones de negocio. |
| R-SELECTORES | Respuestas mínimas (id y etiqueta/nombre necesarios para la tarea), filtradas por propósito autorizado y relaciones; sin passwords, datos de administración, listado completo de usuarios o acceso implícito a usuarios.view/engineers.view. Para I: responsables/destinatarios en clientes/prospectos vinculados y comunicaciones propias. No permitir elegir arbitrariamente cualquier propósito desde frontend. Contrato futuro y propuesta PC-AUX. |
| R-CLIENTES | I solo clientes definitivos vinculados mediante ClienteIngenieros; C solo registros con tipo_registro=cliente y Clientes.user_id igual a sesión, vigentes. No usar coincidencia del id del usuario con el id de cliente. Rechazar cambios de campos administrativos en edición general, incluso si se omiten en UI. C solo lectura comercial propia, sin conceder administración de precios/stock. |
| R-CAMPOS | PUT cliente exige clientes.update y, por cada grupo sensible enviado, AND clientes.engineers.assign / clientes.type.update / clientes.price_list.assign sobre el mismo cliente. Alta exige clientes.create y controles específicos para asignaciones iniciales enviadas. Rechazar campos sensibles no autorizados en vez de ignorarlos silenciosamente; payload del Ingeniero solo datos generales. user_id/cuenta asociada no se cambia con ninguno de estos tres permisos: solo provisión controlada R-ALTA/R-CONVERSION; una futura reasociación genérica requiere decisión y contrato propios. |
| R-ALTA | Alta directa: cliente definitivo, cuenta Users, rol Cliente exacto, relaciones de ingenieros y vínculo Clientes.user_id en una única transacción. El rol se resuelve en servidor sin búsqueda ambigua ni fallback numérico. clientes.create autoriza esta provisión fija y auditada, no usuarios.create o usuarios.roles.assign generales; no aceptar roles arbitrarios en ese flujo. Validar duplicados, tipos y lista inicial. Notificaciones externas después de commit con estrategia consistente. Código actual crea cuenta sin transacción común visible: brecha, no comportamiento cumplido. |
| R-BORRADO | DF-BORRADO ratificada en etapa 3.1: eliminar cliente no elimina Users ni UserRoles. Conservar historia; la cuenta pierde el acceso comercial al cliente eliminado. Solo SA puede eliminar posteriormente la cuenta mediante operación independiente autorizada. No admitir cascadas ni vías indirectas de eliminación por A. El código actual que destruye cuenta/asignaciones es una brecha. La conservación técnica del vínculo histórico y el tratamiento paranoid se proponen en authorization-data-model.md; no reasociar cuentas ni eliminar enlaces como efecto implícito. |
| R-PROSPECTOS | I crea prospectos vinculados a sí mismo mediante ClienteIngenieros en la misma transacción; consulta/modifica/invita solo esos vínculos. No tratar user_id del creador actual como cuenta comercial propia de Cliente. Prospectos no otorgan acceso C; campos generales y comerciales permitidos no incluyen administrar usuarios o roles. Preservar invitación de token de uso único/expiración como capacidad pública separada. |
| R-CONVERSION | DF-CONVERSION ratificada en etapa 3.1: solo A/SA según permiso. En una transacción convertir, crear la cuenta cuando corresponda, asignar Cliente, vincular Clientes.user_id, conservar ingenieros vinculados e invalidar invitaciones pendientes. Si existe cuenta, verificar titularidad antes de vincular; user_id del creador no acredita propiedad comercial. Prohibidas reasignaciones por coincidencias ambiguas. Comunicaciones externas después del commit. El handler actual sin provisión de cuenta es una brecha. |
| R-TECNICOS | Heredar alcance del cliente de máquina/pozo/calibración/muestra/jornada y comprobar consistencia de todos los IDs del árbol. I puede crear/modificar/cerrar/subir dentro de V, aunque otro ingeniero sea responsable; la autoría no agrega un veto. Edición solo abierta cuando la entidad define estado de cierre; C consulta datos propios, no crea/edita/cierra. Cambios de cliente o entidad padre no eluden permisos ni alcance. |
| R-CERRADOS | En entidades con estado de cierre, registro cerrado inmutable hasta operación explícita open autorizada; I no reabre ni elimina. A/SA también deben reabrir antes de editar. Archivos del registro cerrado tienen la misma inmutabilidad. Validar estado y escritura de forma atómica para evitar guardar concurrentemente después del cierre. Borrados preservan restricciones de integridad. |
| R-INFORMES-TECNICOS | I genera/consulta dentro de V y envía calibraciones por correo con permiso propio. C accede solo a informes finalizados de registros propios; generación bajo demanda de un PDF final es consulta, no permiso para editar el informe. Informes multiparentales deben incluir solo entidades autorizadas y finalizadas para C, sin filtrar silenciosamente una selección inválida. Email a destinatarios autorizados y auditados; no concede campañas. |
| R-LIMPIEZA | Solo A/SA con calibraciones.pdf.cleanup; reglas de conservación y referencias antes de borrar, incluida limpieza que afecte archivos de otros registros. No es eliminación de calibraciones ni permiso genérico de borrar archivos. |
| R-CATALOGO-TECNICO | Administración de tipos de máquinas solo A/SA; I necesita lectura para formulario técnico. C recibe etiqueta asociada en sus servicios; no conceder navegación global al catálogo solo por una dependencia antigua. tipo_servicios.create conserva la función administrativa del diseño anterior; no habilita mantenimiento de tipos no implementado. |
| R-CATALOGO | Lectura S de catálogos autorizados sin pertenencia no concede costos de adquisición ni datos sensibles de proveedores. Mutaciones solo A/SA según fila; C sin módulo interno. Proveedores/compras no se conceden a I para resolver catálogos de remitos. Alícuotas lectura I está ratificada como R-6, no permiso administrativo. |
| R-STOCK | stock.view incluye existencias positivas y lote/depósito ya presentes en getAllStock/getStockByWarehouse. I tiene consulta global S de disponibilidad, lotes y cantidades, sin historial general, costos de adquisición ni información sensible de proveedores. Proyección/serialización explícita en backend; ocultar columnas no basta. No otorga ajuste ni movimientos. Una búsqueda dedicada de lotes es mejora futura de contrato/UI, no nueva capacidad RBAC redundante. |
| R-MOVIMIENTOS | Consultas de historial general solo A/SA; I/C No. Toda modificación de existencias por operación de negocio genera movimientos trazables y respeta lotes, cantidades y transacciones, sin necesitar otorgar a I stock.movements.view. El registro automático de movimientos es efecto interno, no permiso funcional adicional del operador. |
| R-REMITOS | I: remitos de clientes vinculados y, para internos, solamente los propios según created_by derivado de sesión; esta excepción de vinculación no se propaga a otros módulos. Creación normal valida cliente V; interna (P ratificada, origen PC-5) valida ambos depósitos y reglas de transferencia sin inventar vínculos de depósitos inexistentes. Consulta/alta no implica confirmar, cancelar, facturar ni administrar stock global. Faltantes I se limitan a universo propio/vinculado sin revelar numeraciones ajenas ni totales globales. Archivo/padre comparten alcance y estados. |
| R-CATALOGO-REMITO | Catálogo específico del depósito y disponibilidad necesaria para remitir: productos/variantes/presentación/lote y cantidad indispensable; sin costos, proveedores sensibles ni movimientos. Solo remitos.catalog.view, sin exigir productos.view, variantes.view o stock.view globales si no se usan sus endpoints. Lecturas de catálogos generales desde otras pantallas conservan sus propios permisos. |
| R-REMITOS-SENSIBLES | Confirmación, cancelación y eliminación de archivos de I conservan el No ratificado R-5 (origen PC-5). No hay endpoint activo de edición general de remitos; no inventar remitos.update. Photo legacy conserva No para I (R-5, origen PC-5); alta de archivos conserva V sin reemplazar/borrar existentes, únicamente en estados permitidos. Interno completado no se anula sin validar disponibilidad de lote y reversión de movimientos. |
| R-COMERCIAL | R-6 ratificada (origen PC-6): I consulta facturas/prefacturas, disponibilidad, cotizaciones y precios/descuentos solo de clientes V. Listas e ítems solo cuando están asociados a esos clientes; el catálogo completo no se vuelve global. C: por defecto No a facturas/prefacturas/cotización/disponibilidad; se ratifica únicamente la consulta de precios/descuentos propios mediante descuentos.client_list.view, sin catálogo general ni administración. No resolver dependencia de una pantalla compartida concediendo más permisos. |
| R-COMERCIAL-SENSIBLE | Emitir/editar/anular facturas, crear/reservar/liberar/convertir prefacturas y mutar precios/descuentos permanecen solo A/SA según tabla; I/C No. Exigir prefacturas.convert AND facturas.create en conversión por producir factura (R-6 ratificada, origen PC-6); reserva/liberación necesitan sus propios permisos. Comprobar cliente y cada remito/ítem, cantidades no facturadas, reservas, vigencias/descuentos, moneda, tipo de cambio y estados en transacciones. |
| R-COMUNICACIONES | R-7 ratificada (origen PC-7): I consulta comunicaciones propias (autor/destinatario); referencias a clientes deben ser V. C solo consulta comunicaciones propias autorizadas. alertas.update en C se limita a marcar leída la recibida, no editar emisor/destinatario/contenido/estado funcional; en I se limita igualmente a marcar leídas sus recibidas; editar contenido de mensajes emitidos queda denegado hasta aprobación individual. La ratificación aprueba exclusivamente esa marca de lectura; la implementación debe validar su allowlist antes de habilitarla. No conceder listado de usuarios por selector. |
| R-COMUNICACIONES-SENSIBLES | Eliminar alertas/notas I y C No ratificado; cualquier ampliación necesita aprobación específica de conservación, autoría y efecto. Recibir una comunicación o verla no permite modificarla íntegramente ni eliminarla. A/SA global según permisos, con auditoría y retención. |
| R-CAMPANAS | POST /alertaservicios se clasifica como generación masiva/campaña; se ratifica solo A/SA (R-7, origen PC-7), I/C No. No equiparar alertas.create individual con alertas.generate. Otras comunicaciones masivas no comprobadas no reciben permiso nuevo ni endpoint inventado. Automatismos de servicio se clasifican aparte. |
| R-NOTAS | I consulta/crea notas de clientes V; edición y eliminación quedan No hasta aprobar individualmente autoría, campos y conservación. GET notas de usuario para I solo su propio resumen y contenido de clientes V, nunca consultar notas internas de cualquier usuario. C No por defecto: no hay evidencia de clasificación publicable que separe notas internas de información propia autorizada. Requiere decisión antes de publicar notas C. |
| R-REPORTES | R-7 ratificada (origen PC-7): dashboard cliente I V/C P, dashboard operativo y totales I V, sin datos agregados fuera de alcance; resumen general I/C No; CRM I V ratificado con filtros de clientes obligatorios de servidor; campañas y envíos no incluidos. C no accede a informes internos por URL. Aplicar alcance también en Excel/PDF, gráficos y joins. |
| R-AUDIT | A/SA según permiso; transición legacy sección 4.2. Auditoría es de consulta; ni este permiso ni otros habilitan borrar logs. No exponer secretos. Operaciones SA y cambios de permisos auditados sin bypass. |
| R-FUTUROS | compras.update/cancel y stock.adjust son reservas PC-4 sin rutas; A/I/C No hasta validar contrato, estados, motivos, lotes, reversión, auditoría y trazabilidad. SA conserva excepción abstracta, que no materializa ninguna funcionalidad. No generar asignaciones operativas para F. |

**Aclaración R-5 (origen PC-5):** remitos.photo.update permite reemplazar una foto legacy; aunque el diseño anterior daba alcance a I, el reemplazo es modificación sensible de archivo. Se adopta No para I en la tabla consolidada y se conserva el permiso para A/SA. No eliminarlo por no tener UI actual. remitos.files.create no autoriza reemplazo encubierto: validar que la operación sea adición y no sobrescritura.

### 5.1. Identidad comercial del Cliente

Resolver en backend `Clientes.user_id = usuario autenticado`, `tipo_registro = cliente` y registro vigente; derivar el conjunto propio real, sin elegir el primer cliente ni aceptar cliente_id como autorización. Si existen varios registros definitivos legítimos asociados, autorizar únicamente los que cumplen la relación y validar en implementación su cardinalidad real; no incluir prospectos cuyo user_id hoy representa al creador. Una coincidencia con usuario no Cliente o una cuenta ajena por conversión defectuosa no debe habilitar portal propio. Sin vínculo válido, denegar acceso comercial y permitir solo las operaciones propias de usuario aprobadas. La reparación de vínculos legados requiere revisión de datos fuera de esta tarea.

### 5.2. Archivos, imágenes y PDFs

Derivar permiso y alcance del registro asociado antes de subir, consultar, descargar o renderizar, también en URLs estáticas/uploads, iframe, img, email y preview. No basta proteger el endpoint que enumera archivos. C solo informes/adjuntos finalizados autorizados; no toda imagen interna del registro. Para archivos técnicos no se crea un permiso de descarga redundante: usar lectura/informe del módulo y su política; carga requiere upload. Las imágenes de catálogo para I acompañan productos/variantes.view sanitizados, sin otorgar mutación. Superadmin mantiene alcance global pero no altera la inmutabilidad de cerrados ni retención.

## 6. Clasificación exhaustiva de endpoints

El cruce de los paths activos con 3.29 no dejó operaciones de negocio sin permiso funcional definido, a nivel de ruta estática. Se mantienen los slashes finales reales en máquinas/calibraciones; se normalizan nombres de parámetros al verificar correspondencia. Esto es un chequeo documental de cobertura, no una nueva auditoría de todos los controladores ni garantía de enforcement implementado.

| Clasificación | Endpoints actuales | Contrato objetivo |
|---|---|---|
| Públicos sin RBAC | GET /; POST /login; GET /paises; GET /paises/:pais_id/provincias; GET /provincias/:provincia_id/ciudades | Health/login/ubicaciones. No crear permisos de usuario redundantes. |
| Públicos por capacidad | GET y PUT /registro-prospecto/:token | Token con vigencia y uso único; no usar permisos de usuario ni crear cuentas por este flujo. |
| Sesión autenticada | GET /auth/verify; POST /user/logout | Identidad/ciclo de sesión; sin permisos de negocio. No roles vacíos como vía a otras funciones. |
| Servicio programado | GET /informes/resumen; GET /informes/resumennew; GET /informes/resumen-crm/send | Autenticación de servicio independiente, credenciales específicas y auditoría; no JWT/roles de usuario. Contrato con scheduler por validar. |
| Privados de negocio | Las 198 combinaciones distintas cubiertas por 3.29 | Permiso explícito, alcance por concesión y reglas de negocio. Incluye POST /user y GET /calibraciones/:id/preview-pdf hoy anteriores al middleware. |

Privatizar POST /user y retirar la coincidencia pública duplicada; el único flujo directo de creación frontend comprobado es Users autenticado. Privatizar preview con calibraciones.pdf.view y alcance; el enlace actual abre pestaña sin Bearer ni interceptor: validar cookies/baseURL/SameSite en despliegue o proponer acceso temporal limitado al archivo autorizado. No mantener una URL pública permanente. Los endpoints futuros se indican explícitamente como propuestas; no se suman a las 210 rutas activas ni a las 198 privadas cubiertas.

## 7. Administración desde frontend y prevención de escalamiento

El futuro módulo permitirá a SA administrar roles, consultar/administrar catálogo estable de permisos, asignar/revocar permisos existentes, gestionar roles de usuarios y consultar autorizaciones efectivas. Solo SA usa funciones de catálogo/asignaciones de permisos y configura scope_code compatibles del registro backend. Administrador consulta roles y solo asigna INGENIERO/CLIENTE a cuentas comunes bajo R-DELEGACION; no puede asignar personalizados ni modificar alcances. Ambos consultan/crean/editan usuarios comunes conforme a sus permisos; solo SA elimina usuarios, incluso por vías indirectas.

Users actual muestra/edita roles[0] y envía role_id junto al perfil. Se deberá separar edición de datos, autoservicio y asignación multirrol. POST /user con roles iniciales requiere usuarios.create AND usuarios.roles.assign para los roles enviados; sin rol no se presume uno por defecto. PUT /user no podrá reemplazar roles solo por tener usuarios.update. POST /user/role existe para asignación, pero revocación/listado coherente y reemplazo multirrol requieren contrato/correcciones antes de exponerse. No interpretar la existencia de esa ruta como endpoint de revocación ya operativo.

Roles/permisos con asignaciones no se borrarán por cascada sin decisión y operaciones explícitas; propuesta de bloqueo conservador en R-RBAC. Identificadores de permisos no se editan desde UI; mantenimiento del catálogo no genera funcionalidades. Proteger integridad de PK compuestas, evitar enlaces huérfanos y asignaciones duplicadas, usar transacciones, validar existencia de usuario/rol/permiso y registrar actor real de sesión. Corregir los defectos señalados en auditorías (campos/IDs de permissions, role_permissions, user_roles, reemplazo de roles en updateUser) antes de habilitar esos contratos. Ninguna corrección se realizó aquí.

## 8. Funcionalidades existentes, futuras y brechas

**Existentes con rutas:** servicios técnicos, catálogos, lotes incluidos en stock, consulta/alta compras, remitos y adjuntos, facturación/prefacturas/precios/descuentos, alertas/notas, informes/dashboards y administración parcial de usuarios/roles/permisos. Existencia no certifica autorización, alcance, ausencia de defectos ni UI. La auditoría frontend conserva el detalle de los 164 endpoints consumidos y 38 accesos.

**Sin endpoints activos (12 permisos F):** usuarios.delete; role_permissions.view/assign/revoke; usuarios.self.view/self.update/password.change; autorizaciones.view; usuarios.selectors.view; compras.update/cancel; stock.adjust. Son capacidades documentadas para implementación posterior; no se presentan como actuales. El módulo RBAC frontend tampoco existe hoy. Consulta por lote dedicada es mejora futura de navegación/contrato bajo stock.view, mientras que cantidades por lote ya están en respuestas actuales. Edición/cancelación de compras y ajuste manual no se derivan de un movimiento automático.

**Brechas específicas verificadas:** Users sin activo y paranoid; Roles sin código técnico SUPERADMIN; addClient no agrupa cliente/cuenta/rol/vínculos en una transacción; conversión de prospectos solo cambia tipo/estado y expira invitaciones; creación de prospecto escribe user_id del creador pero no crea ClienteIngenieros en el handler; borrado de cliente elimina Users/UserRoles; POST /user duplicado público; preview público; informes cron sin autenticación de servicio actual. Cada una requiere adaptación posterior; no se modificó código ni se consultó base.

## 9. Dependencias funcionales y compatibilidad frontend

La auditoría frontend es evidencia histórica y no se actualiza para simular implementación. Las siguientes adaptaciones son requisitos para implementar el diseño sin ampliar privilegios:

| Flujo | Dependencia y tratamiento |
|---|---|
| DashboardUser, Clientes, CRM, Notifications | Hoy llaman /user/ingenieros y Notifications también /user en Promise.all. No conceder usuarios.view ni engineers.view a I/C por ello. Sustituir por selector mínimo autorizado y/o datos necesarios del recurso; separar carga opcional para evitar bloqueo total por 403. C necesita portal propio y no el dashboard operativo A/I. |
| Edición de clientes I | Mantener V; quitar alta definitiva y campos de ingenieros/tipo/lista/cuenta en UI. Backend rechaza campos no autorizados por R-CAMPOS; no pasar payload antiguo completo ni suplir permisos administrativos. |
| Remito normal e interno | Hoy el padre exige clientes/depósitos para toda carga; usar clientes.view V, depositos.view S o respuesta mínima contextual, y remitos.catalog.view. Catálogo específico no requiere acceso a proveedores, compras ni historial de stock. Separar dependencias de internos de las de clientes si no son necesarias. |
| Remito detalle/adjuntos | GET detalle y archivos se cargan juntos. Ramas sin permiso de archivo no deben bloquear datos básicos. Confirmar/cancelar/eliminar/reemplazar fotos I quedan deshabilitados por defecto; conservar estados y reversión de stock. |
| Facturas/prefacturas | Hoy listas de ambas y clientes se cargan juntas. No exigir prefacturas.view para toda consulta aislada de facturas por accidente del componente; declarar dependencias reales por acción. Cotización necesita disponible/remitos-disponibles según modo; emisión y reservas no se conceden por consulta. |
| Listas/precios/descuentos | Ítems de listas I ratificados V resuelven diferencia view Sí/items No del diseño previo, filtrando por listas de clientes V. C usa solo respuesta propia de precios/descuentos según R-6 ratificada (origen PC-6); nunca catálogo global por conveniencia. |
| Cierre de servicios | Hoy guarda, puede subir y luego cierra. Lectura/create/update/upload/close son permisos distintos según pasos realmente invocados; no exigir upload si no hay archivo. Persistencia parcial y concurrencia deben tener contrato y tratamiento de error explícitos. |
| Reapertura de servicios I | La nueva aprobación es No, coincide con UI actual A. No implementar la reapertura I prevista por el diseño anterior. |
| Perfil/RBAC multirrol | Requiere futuros contratos de perfil/autorizaciones y módulo de administración; no simularlos con usuarios.update general ni roles[0]. Revocar permisos debe afectar siguiente solicitud aunque el menú tarde en refrescar. |
| 401/403/PDF/uploads | Corregir en etapa técnica la variable indefinida isLoginRequest del interceptor, distinguir 403 de sesión perdida, respetar fetch con cookies y navegación directa. Unificar bases de URL: el fallback de preview difiere de Axios. C no accede a borradores por una URL de archivo. |
| Stock/Compras/catálogos | I conserva solo consultas aprobadas y respuestas sin costos/proveedores sensibles. Ocultar compras y mutaciones expuestas; no conceder proveedores.view para mantener el formulario de compra que ya no corresponde a I. |
| Exportaciones y HTML independiente | Excel/print usan datos recibidos: aplicar alcance en servidor antes de exportar. Cotizador/evaluador HTML no son emisión de factura CRM ni reciben automáticamente acceso a datos internos. |

Los endpoints auxiliares se autorizan por su función y respuesta mínima. Permiso principal no otorga todos los auxiliares de forma transitiva. Los efectos internos legítimos (generar movimiento, provisionar rol Cliente fijo, construir PDF) se validan en el servicio autorizado sin conceder permisos genéricos al usuario para invocarlos arbitrariamente.

## 10. Decisiones explícitas, propuestas y pendientes

[El documento funcional](authorization-functional-decisions.md) registra DF-GENERAL, DF-ROLES, DF-ALCANCE, DF-SUPERADMIN, DF-B1…DF-B7, DF-ALTA, DF-CONVERSION y PC-3/4/5/6/7/AUX. Referencia la tabla 3.29 y no duplica asignaciones.

No quedan preguntas abiertas sobre las aprobaciones expresas: multirrol, efecto en siguiente solicitud, límites de A, edición de clientes I con restricciones, prohibición de crear clientes I, no reapertura I, stock consulta global sin historial I y perfil propio ya fueron decididos. En etapa 3.1 se ratificaron DF-CONVERSION atómica, DF-BORRADO sin eliminación de cuenta/asignaciones y PC-5/6/7 como R-5/6/7, sin ampliar sus valores ni restricciones. El 2026-12-28 se aprobó B con scope_code y administración restringida a INGENIERO/CLIENTE para A. M0 confirmó la estructura y detectó 1 UserRole huérfano y 6 vínculos a 3 clientes inexistentes; su tratamiento requiere decisión del responsable. También resta adaptar escritores y revisar un propietario comercial Administrador sin rol Cliente. Continúan pendientes PC-3/4/AUX, contratos futuros, filtros/proyección y despliegue de archivos/cron. El [modelo técnico propuesto](authorization-data-model.md) no constituye implementación ni aprobación de esas propuestas restantes. Para cada operación sensible ambigua se conserva No.

Cambios de futura configuración se realizan mediante backend autorizado y no contradicen invariantes (SA-only, última cuenta SA, autoservicio sin roles, alcance por concesión, reglas de negocio). Una propuesta validada se actualiza en esta misma tabla con origen explícito; no se mantiene una planilla paralela.

## 11. Criterios de aceptación de la implementación

1. Catálogo único con 174 IDs distintos; generación idempotente conserva personalizaciones, evita duplicados y no habilita F ni positivos PC-3/4/AUX sin validar. AUDIT_READ se concilia sin pérdida.
2. Sin sesión: 401; sesión sin concesión/política: 403; ausencia de rol/permiso no habilita negocio. Las rutas privadas declaran AND/OR y alcance; públicos/servicio/sesión tienen clasificación explícita.
3. Revocación/asignación cambia la siguiente solicitud confirmada; JWT o localStorage obsoletos no mantienen acceso. Todos los roles se consultan vigentes.
4. Prueba multirrol obligatoria: lectura global más edición vinculada no permite editar cliente ajeno; AND sobre campos/entidades se evalúa íntegro y sin alcance prestado.
5. I edita servicio abierto de otro ingeniero si cliente V; no reabre ni borra; A/SA reabren antes de editar cerrado. C solo sus servicios y archivos/informes finalizados.
6. C se resuelve por Clientes.user_id y tipo definitivo vigente; IDs arbitrarios no dan acceso. Prospecto creado por un técnico no representa su cuenta comercial Cliente.
7. A no puede tocar cuenta SA, catálogo RBAC ni borrar usuarios, tampoco mediante borrar cliente/cascadas. Delegación considera usuario objetivo, todos los roles y capacidades resultantes, autoasignación y alcances.
8. Dos operaciones concurrentes de revocación/borrado/desactivación y las vías indirectas no dejan cero SA activos. Rollback/auditoría mantienen coherencia.
9. Alta directa crea cliente/cuenta/rol/vínculos atómicamente; no envía notificaciones de transacciones fallidas. Conversión cumple DF-CONVERSION ratificada: provisión/vínculo/rol, ingenieros e invalidación de invitaciones atómicos, titularidad verificada y comunicaciones tras commit.
10. Remitos/compras/facturas/prefacturas preservan lotes, stock, movimientos, reservas, cantidades, precios y estados con transacciones; No sensibles de I/C se cumplen en backend.
11. Lecturas de stock/catálogos I no exponen costos/proveedores sensibles ni permiten historial general. Selector mínimo no concede listado administrativo.
12. Frontend controla menú, URL y acciones por permisos efectivos/políticas, maneja 403 sin logout y auxiliares denegados sin caída total. Preview/uploads/iframe/email/exportes respetan alcance y finalidad; servicio cron usa autenticación independiente.

Estos son criterios de trabajo futuro, no pruebas ejecutadas en esta tarea. Documentar resultados por bloque antes de retirar controles anteriores; evitar una ventana de acceso por comparar roles y permisos con OR como mecanismo de transición.

## 12. Validación de esta consolidación y límites

Se verificaron unicidad, permanencia de los 162 identificadores originales, 12 añadidos, códigos de asignación, referencias de política, cobertura método/path y clasificación de todas las rutas activas, correspondencia BE/FE sin presentar capacidades futuras como actuales, y ausencia de una segunda matriz. Se preservaron byte a byte ambas auditorías y el resto de archivos existentes mediante comprobación de hashes del workspace. Solo se escribieron este diseño y el documento funcional.

No se ejecutaron migraciones, consultas de base, servidores, APIs, instalación de dependencias ni cambios técnicos. Los recuentos describen documentación y rutas estáticas, no permisos cargados en producción ni comportamiento probado. La etiqueta de diseño definitivo no transforma las propuestas y cuestiones pendientes expresamente marcadas en aprobaciones individuales.

### Registro de ratificaciones de etapa 3.1 — 2026-12-22

Se registraron exclusivamente DF-CONVERSION, DF-BORRADO y R-5/6/7 (origen PC-5/6/7). Ningún valor de asignación, identificador, endpoint, estado A/F ni restricción de la matriz cambió por esta ratificación; el catálogo continúa en 174 permisos, 162 con endpoints activos y 12 futuros. PC-3/4/AUX no se ratifican. Las comprobaciones y límites de la consolidación original de sección 12 son históricos. Esta actualización documental no modifica el comportamiento actual; el diseño técnico para aprobación está en [authorization-data-model.md](authorization-data-model.md).

### Simplificación aprobada y M0 — 2026-12-28

Se adopta B: mismas cinco tablas, roles.codigo único/inmutable y role_permissions.scope_code, con compatibilidad/evaluadores centrales y denegación ante política inválida. No se crean tablas de políticas o recibos ni flags de delegación. Superadmin configura alcances compatibles; A asigna solo INGENIERO/CLIENTE bajo techo conservador y control de cuentas/credenciales. La carga inicial será una migración versionada controlada por SequelizeMeta, sin sincronización al arrancar ni reposición de revocaciones. Se conserva íntegra 3.29 (174/162 A/12 F); no hay nuevas asignaciones ni cambios de estado/origen. El diagnóstico de desarrollo fue autorizado expresamente y de solo lectura; los bloqueos y secuencia concreta están en authorization-data-model.md. Las validaciones y límites de las entregas anteriores son históricos. No se modificó código ni base de datos.
