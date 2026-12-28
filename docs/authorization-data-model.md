# Etapa 3.1 — Modelo de datos RBAC y Data Scoping

**Proyecto:** Don Asdrúbal CRM  
**Fecha:** 2026-12-22  
**Estado:** propuesta técnica para aprobación. No implementada. No habilita la etapa 3.2.  
**Fuente única del catálogo y de las asignaciones iniciales:** [authorization-design.md, sección 3.29](authorization-design.md#329-catálogo-normalizado-de-permisos).  
**Decisiones funcionales:** [authorization-functional-decisions.md](authorization-functional-decisions.md).

## 1. Objetivo, evidencia y límites

Definir el modelo físico, la resolución de concesiones y la transición desde las tablas existentes, sin cambiar código ni datos. Este documento no reproduce los 174 permisos ni mantiene otra matriz de asignaciones. Los ejemplos son sintéticos; los números de ID ilustrativos nunca identifican roles privilegiados.

Se leyeron íntegramente las auditorías [backend](authorization-audit.md) y [frontend](../../donasdrubal_FE/docs/authorization-frontend-audit.md), el diseño y las decisiones funcionales. Se inspeccionaron los cinco modelos RBAC, Clientes, ClienteIngenieros, asociaciones pertinentes de src/models/index.js, configuración, migraciones, arranque y mecanismos de inicialización; modelos de remitos, archivos, notas y campos de alertas únicamente para precisar sus políticas. No se efectuó una nueva auditoría general.

| Nivel de evidencia | Resultado y límite |
|---|---|
| Código actual verificado | Sequelize 6; Node con ES Modules; conexiones mediante dialect mysql/mysql2; estructura declarada de modelos y asociaciones descrita abajo. |
| Esquema físico actual | **No consultado en esta etapa.** No se certifican tipos físicos, motor, versión del servidor, collation, constraints ni filas actuales. |
| Antecedente histórico | authorization-audit.md registra tablas puente con PK compuesta/índices redundantes, ausencia de FK RBAC y AUDIT_READ. Sus observaciones sobre datos no constituyen un inventario vigente. |
| Configuración local | DB_HOST apunta a loopback; no hay un marcador inequívoco de entorno de desarrollo. development y production de config.cjs usan las mismas variables DB_*. No se infiere autorización para una base concreta solamente por el host o por --env development. |
| Verificación permitida pero no ejecutada | SQL de diagnóstico de sección 15, pendiente de confirmar instancia de desarrollo autorizada. No se abrió conexión ni se importaron modelos, servidor o scripts de inicialización. |
| Propuesta | Tablas/columnas, constraints, asociaciones, comandos futuros, migraciones y pruebas de este documento requieren aprobación e implementación posterior. |

No se muestran valores de configuración, credenciales, datos personales ni material de autenticación. Los nombres de columnas de credenciales en el diccionario describen estructura, nunca su contenido. Tampoco se ejecutaron migraciones, seeders, sync, servidores o pruebas que escriban en base.

### 1.1. Ratificaciones incorporadas

Las modificaciones a los otros dos documentos se limitan a registrar las decisiones recibidas para esta etapa:

- **DF-CONVERSION:** conversión, provisión de cuenta cuando corresponda, rol CLIENTE, vínculo comercial, conservación de ingenieros e invalidación de invitaciones en la misma transacción; verificar titularidad de cuenta previa y comunicar después del commit.
- **DF-BORRADO:** eliminar cliente no elimina Users ni UserRoles; conservar historia y retirar acceso comercial al cliente eliminado. Borrado posterior del usuario únicamente por Superadmin y operación independiente.
- **R-5/R-6/R-7:** ratificación de las filas anteriormente PC-5/PC-6/PC-7, conservando todos sus valores, No, alcances, campos y estados. El origen histórico se conserva en la leyenda de 3.29.
- **PC-3, PC-4 y PC-AUX siguen pendientes.** Ninguna ratificación convierte una capacidad F en endpoint actual ni aprueba edición de alcances desde frontend.

## 2. Estado actual del modelo

### 2.1. Diccionario actual verificado en código

INTEGER significa DataTypes.INTEGER sin UNSIGNED declarado; su correspondencia física debe comprobarse. STRING sin longitud explícita significa VARCHAR(255) en el modelo. DATE se materializa según dialect/versión; no se presume precisión ni default físico. En columnas automáticas, NN describe la declaración generada por Sequelize, pendiente de contraste SQL. PK = clave primaria; AI = autoincremental; N = nullable; NN = no nullable.

| Tabla/modelo | Columnas y nulabilidad declarada | Claves, timestamps y borrado |
|---|---|---|
| users / Users | id INTEGER PK AI; nombre, email, telefono, password STRING NN; salt STRING N; createdAt y updatedAt DATE automáticas NN; deletedAt DATE N | timestamps:true; paranoid:true. No activo. No UNIQUE de email declarado. No nuevo campo de credenciales propuesto. |
| roles / Roles | id INTEGER PK AI; nombre STRING(100) NN; descripcion STRING(255) N; deletedAt DATE N explícita; createdAt/updatedAt automáticas | timestamps:true; paranoid:true. unique de nombre está comentado. No codigo ni indicador de delegación. |
| permissions / Permissions | id INTEGER PK AI; nombre STRING(100) NN; descripcion STRING(255) N; createdAt/updatedAt automáticas | timestamps:true; paranoid no habilitado; nombre sin UNIQUE. nombre es el identificador técnico actual; no agregar una segunda columna equivalente sin necesidad. |
| user_roles / UserRoles | user_id y role_id INTEGER NN, ambos primaryKey:true | PK declarada (user_id, role_id); timestamps:false; sin paranoid, FK ni índices inversos explícitos en el archivo. |
| role_permissions / RolePermissions | role_id y permission_id INTEGER NN | No PK/UNIQUE explícita en el archivo; timestamps:false; sin paranoid ni FK. El comentario de timestamps no modifica su valor false. |
| clientes / Clientes, columnas relevantes al alcance | id INTEGER PK AI; user_id INTEGER N; tipo_registro ENUM(prospecto, cliente) NN default prospecto; tipo_cliente_id y price_list_id INTEGER N; createdAt/updatedAt automáticas; deletedAt DATE N | timestamps:true; paranoid:true; referencias lógicas sin references. user_id no tiene UNIQUE declarado. El resto de columnas comerciales se conserva sin rediseñarlo aquí. |
| cliente_ingenieros / ClienteIngenieros | cliente_id y user_id INTEGER NN; es_principal BOOLEAN default false, sin allowNull:false | timestamps:false; sin paranoid; id:false y removeAttribute(id). Sin PK explícita. El belongsToMany puede aportar unicidad al registrar asociaciones. |

La ausencia de PK de RolePermissions en su archivo no demuestra que la tabla física carezca de ella: Sequelize puede introducir id al inicializar el modelo y belongsToMany elimina la PK autogenerada/aporta claves o unicidad al asociar. Se verificó esa lógica en la dependencia instalada (lib/associations/belongs-to-many.js). El esquema histórico con PK compuesta es compatible con ese efecto; no se certifica la metadata de una ejecución actual. Se deberá declarar la PK expresamente en la implementación para eliminar la dependencia del orden de importación. No usar findByPk con un único ID sobre tablas puente.

### 2.2. Asociaciones y configuración vigentes

Users↔Roles usa UserRoles con alias roles/usuarios; Roles↔Permissions usa RolePermissions con alias permisos/roles. Las cuatro asociaciones declaran constraints:false. Users.hasOne(Clientes, alias clienteInfo) y Clientes.belongsTo(Users, alias user) también lo declaran, sin garantía física de uno a uno. Clientes↔Users mediante ClienteIngenieros usa alias ingenieros/clientesAsignados y constraints:false. Una asociación lógica no prueba una FK existente.

src/config/database.js carga dotenv y DB_NAME/DB_USER/DB_PASS/DB_HOST/DB_PORT, dialect mysql, logging console.log y SSL desactivado. No se infiere que el servidor sea MySQL en lugar de MariaDB solo por el driver. src/config/config.cjs contiene development/production con esas mismas variables y sin test. No utilizar src/config/testconnection.js: ejecuta su prueba al cargarse.

server.js llama authenticate y sync({ alter:false }) antes de escuchar. Ese sync puede crear tablas ausentes; no es una migración versionada ni corrige columnas de tablas existentes. No se ejecutó. El estado objetivo exige DDL controlado por migraciones; cualquier retirada del sync pertenece a una futura etapa autorizada.

### 2.3. Migraciones e inicialización

package.json tiene type:module y script db:migrate = npx sequelize-cli db:migrate. .sequelizerc es CommonJS sin extensión y apunta a src/config/config.cjs, src/models, src/seeders y src/migrations. Se verificó en la CLI instalada que .sequelizerc se carga con require, el helper de configuración admite import dinámico y el migrador reconoce .cjs. Las migraciones existentes usan module.exports/up/down en .cjs. Esto permite recomendar ese formato para las futuras migraciones, sin generar ninguna aquí.

Las migraciones de agosto agregan timestamps/paranoid a users y clientes. La de prospectos agrega tipo_registro e invitaciones, sin resolver propiedad comercial. La migración 20261028000001-create-audit-logs.cjs presupone roles/permissions/role_permissions y crea/asigna AUDIT_READ buscando Administrador por nombre. No hay migración base ni inicialización RBAC general reproducible en el conjunto inspeccionado.

Los scripts de importación y createUsersForClientesSinUsuario usan creación de cuenta y UserRoles; este último busca un rol por nombre parcial y usa un mecanismo de credencial predeterminada. No se ejecutan ni se reutilizan como bootstrap. En la futura transición deben quedar sujetos al mismo código CLIENTE, transacciones y políticas que las altas autorizadas. Esta observación no autoriza modificarlos ahora.

### 2.4. Diagrama actual: relaciones lógicas, no FK físicas certificadas

```mermaid
erDiagram
    users ||--o{ user_roles : usuario
    roles ||--o{ user_roles : rol
    roles ||--o{ role_permissions : rol
    permissions ||--o{ role_permissions : permiso
    users o|--o{ clientes : user_id_sin_unique
    clientes ||--o{ cliente_ingenieros : cliente
    users ||--o{ cliente_ingenieros : ingeniero
    users {
        int id PK
        datetime deletedAt
    }
    roles {
        int id PK
        string nombre
        datetime deletedAt
    }
    permissions {
        int id PK
        string nombre
    }
    user_roles {
        int user_id PK
        int role_id PK
    }
    role_permissions {
        int role_id
        int permission_id
    }
    clientes {
        int id PK
        int user_id
        string tipo_registro
        datetime deletedAt
    }
    cliente_ingenieros {
        int cliente_id
        int user_id
        boolean es_principal
    }
```

La cardinalidad física permitida usuarios→clientes es 0..N mientras no exista unicidad verificada; hasOne actual expresa una expectativa del ORM, no una garantía de datos.

## 3. Hallazgos y decisiones técnicas que motivan el diseño

1. Faltan identificadores de roles independientes del nombre visible y unicidad de permissions.nombre.
2. Las tablas puente necesitan PK explícita, FK y consultas por clave completa; sin diagnóstico no se pueden descartar huérfanos, duplicados o índices redundantes.
3. role_permissions solo persiste rol y permiso: no conserva el alcance de roles personalizados ni permite administrar concesiones sin inferirlo de un nombre.
4. Users activo significa deletedAt IS NULL. El borrado lógico no elimina relaciones y una FK no excluye usuarios/roles/clientes eliminados.
5. Clientes.user_id mezcla usos de propietario comercial y creador de prospecto; no permite inferir titularidad. La conversión y su saneamiento son un punto de control obligatorio.
6. El hasOne de cliente no está respaldado por UNIQUE. No imponer uno a uno ni reasignar registros al agregar integridad.
7. Las migraciones históricas dependen de un esquema previo creado por otro mecanismo. Una base vacía necesita una línea base verificada antes de ejecutar esa historia.
8. AUDIT_READ y la futura carga del catálogo requieren conciliación por ID/enlaces, sin restaurar revocaciones ni perder asignaciones personalizadas.
9. El frontend actual sigue usando rol único y auxiliares administrativos. Persistir RBAC no corrige esos contratos ni habilita las capacidades F.

## 4. Alternativas de Data Scoping

| Alternativa | Complejidad y rendimiento | Integridad y seguridad | Roles personalizados/UI | Migración y evolución |
|---|---|---|---|---|
| A: sin cambio de role_permissions; registro en código | Menor DDL; lectura simple. Requiere mantener la asociación rol-permiso-política fuera de la fila. | Sin FK para política; inferir por nombre/rol pierde procedencia o exige una segunda configuración. | Poco adecuada para concesiones configurables; un rol nuevo no debería requerir código específico. | Puente temporal posible; no recomendada como destino. |
| B: scope_code controlado en role_permissions | Una columna; sin join adicional. | Validación backend y código inmutable; sin tabla no hay FK de existencia/compatibilidad. ENUM/CHECK fijan el conjunto a DDL y varían con versión. | Viable con registro cerrado y selectores futuros; UI nunca crea expresiones. | Opción válida si se prioriza mínima estructura; más metadatos duplicados al crecer dominios. |
| C: scope_policy_id y scope_policies | Un join pequeño y una FK; índices cubren la resolución por rol. | Identidad persistente de política; requiere además validar compatibilidad por permiso. | Admite roles personalizados y catálogo legible sin modificar controladores por rol. | Backfill explícito; nuevos códigos de dominio versionados sin alterar la columna del grant. |
| D: una fila por condición/política, PK (rol, permiso, política) | Más filas y agregación; permite varias ramas por rol-permiso. | Riesgo de combinar restricciones de ramas; exige revisar todos los belongsToMany y revocaciones. | Más compleja de explicar/administrar; no hay necesidad actual de combinaciones arbitrarias. | Se descarta por ahora. Las disyunciones aprobadas pueden tener política de dominio cerrada. |

**Recomendación: C**, con una política por par (role_id, permission_id), tabla scope_policies y una tabla pequeña permission_scope_policies que expresa combinaciones admitidas y respalda una FK compuesta. La segunda tabla evita que una política existente pero incompatible se asigne a cualquier permiso. No contiene concesiones a roles ni sustituye 3.29; es un registro de compatibilidad técnica generado por backend.

Las restricciones obligatorias se mantienen en evaluadores backend versionados, referenciados por el identificador de permiso/política y las reglas R-* del diseño. No se almacena SQL, expresiones, filtros arbitrarios ni JSON ejecutable. La identidad persistida del grant y ese registro confiable determinan íntegramente su evaluación. Un código sin evaluador conocido se deniega aunque exista su fila.

Una tercera tabla nueva, authorization_initializations, guarda recibos de aplicación única de la línea base. Responde al requisito concreto de no restaurar permisos revocados al repetir la inicialización. No es una segunda matriz ni un sistema genérico de eventos.

## 5. Modelo físico recomendado

### 5.1. Convenciones

Conservar nombres de tablas/columnas y todos los IDs existentes. Para instalaciones nuevas, IDs INTEGER signed AI como los modelos actuales; en una actualización, primero confirmar tipo y signo reales y hacer coincidir exactamente las columnas FK. No cambiar masivamente a BIGINT/UNSIGNED sin necesidad demostrada. Usar InnoDB para las tablas sujetas a transacciones/FK; si no lo son, la conversión requiere un paso revisado, no una suposición.

Los identificadores nuevos codigo y los nombres técnicos canónicos usan comparación exacta. Propuesta: VARCHAR ASCII COLLATE ascii_bin para códigos de rol/política; normalización backend a mayúsculas y formato [A-Z][A-Z0-9_]{0,63}. La FK usa IDs enteros; el charset de etiquetas/descripciones continúa admitiendo Unicode. CHECK de formato sería defensa adicional solo tras confirmar versión/enforcement; la validación backend es obligatoria.

Para permissions.nombre, mantener VARCHAR(100) y proponer collation binaria utf8mb4_bin con UNIQUE completo después de diagnosticar caracteres, longitudes, espacios finales y colisiones. Evita recodificar permisos personalizados no ASCII. Los 174 identificadores canónicos se comparan exactamente y no se normalizan silenciosamente. La validación rechaza espacios de borde y variaciones de caja de identificadores reservados; no se depende de la semántica de espacios finales de una collation para esta regla. Una variante personalizada dudosa se concilia antes del UNIQUE.

### 5.2. Diccionario objetivo completo de las tablas RBAC

No se agregan columnas a users. Los timestamps existentes conservan su nombre y precisión física validada; no se reconstruyen fechas históricas por inferencia.

| Tabla | Columnas objetivo | PK/UNIQUE | Timestamps/paranoid y defaults |
|---|---|---|---|
| users | id INTEGER NN AI; nombre/email/telefono/password VARCHAR(255) NN; salt VARCHAR(255) N; createdAt/updatedAt DATETIME NN; deletedAt DATETIME N | PK(id); no se agrega UNIQUE de email en este alcance; identidad administrativa por ID | timestamps:true; paranoid:true. No activo nuevo. Definiciones físicas existentes prevalecen hasta conciliación. |
| roles | id INTEGER NN AI; nombre VARCHAR(100) NN; descripcion VARCHAR(255) N; **codigo VARCHAR(64) ASCII ascii_bin NN**; **is_delegable BOOLEAN NN DEFAULT false**; createdAt/updatedAt DATETIME NN; deletedAt DATETIME N | PK(id); UQ roles_codigo_uq(codigo), también sobre tombstones | timestamps:true; paranoid:true. codigo N solo durante expansión; nunca código reutilizado tras soft delete. |
| permissions | id INTEGER NN AI; nombre VARCHAR(100) NN COLLATE utf8mb4_bin; descripcion VARCHAR(255) N; createdAt/updatedAt DATETIME NN | PK(id); UQ permissions_nombre_uq(nombre) | timestamps:true; paranoid:false, se mantiene. Sin columna redundante codigo ni habilitación automática por endpoint. |
| user_roles | user_id INTEGER NN; role_id INTEGER NN | PK(user_id,role_id); ningún id artificial ni UQ duplicada | timestamps:false; paranoid:false. Revocación explícita borra el enlace y se audita. |
| role_permissions | role_id INTEGER NN; permission_id INTEGER NN; **scope_policy_id INTEGER NN** | PK(role_id,permission_id); una concesión por par, sin id artificial | timestamps:false; paranoid:false. scope_policy_id N solo durante expansión, sin default GLOBAL. Cambios/revocaciones se auditan. |
| scope_policies, nueva | id INTEGER NN AI; codigo VARCHAR(64) ASCII ascii_bin NN; descripcion VARCHAR(255) NN | PK(id); UQ scope_policies_codigo_uq(codigo) | timestamps:false; paranoid:false. Registro técnico versionado, sin CRUD de ejecución desde UI. |
| permission_scope_policies, nueva | permission_id INTEGER NN; scope_policy_id INTEGER NN | PK(permission_id,scope_policy_id) | timestamps:false; paranoid:false. Whitelist técnica; sin rol, usuario, expresión ni prioridad. |
| authorization_initializations, nueva | clave VARCHAR(100) ASCII ascii_bin NN; applied_at DATETIME(3) NN | PK(clave) | timestamps:false; paranoid:false. applied_at escrito al confirmar la aplicación; no default que simule ejecución. |

**Justificación de columnas nuevas:** roles.codigo identifica roles reservados sin depender del nombre; is_delegable permite a SA habilitar candidatos para delegación sin otorgar por sí mismo autorización; role_permissions.scope_policy_id conserva alcance del grant; el registro de políticas da identidad/descripción estable; su whitelist aporta integridad de dominio; el recibo único impide reaplicar asignaciones iniciales después de revocaciones.

roles.nombre es etiqueta, no identificador de seguridad. No se añade UNIQUE allí: hay que preservar roles personalizados/históricos y posibles nombres repetidos sin fusionar IDs. La UI futura distingue código y etiqueta. Esta es una elección técnica que sustituye la recomendación genérica histórica de identificar roles por nombre único; requiere aprobación del modelo. permissions.nombre sí es el identificador técnico actual y debe ser único/inmutable.

### 5.3. Clientes y vínculos necesarios para el alcance

| Tabla | Propuesta limitada al alcance | Claves e índices |
|---|---|---|
| clientes | Mantener id, user_id nullable, tipo_registro y paranoid. user_id solo prueba propiedad comercial para registros definitivos verificados y vigentes. No agregar owner_id ni migrar creador a propietario por inferencia. | FK user_id→users.id RESTRICT/RESTRICT tras conciliación. Índice clientes_user_tipo_vigente_idx(user_id,tipo_registro,deletedAt). Sin UNIQUE(user_id). |
| cliente_ingenieros | Declarar PK(cliente_id,user_id) expresamente; conservar cada vínculo. es_principal BOOLEAN NN default false tras resolver NULL, sin inventar vínculo/ingeniero principal. | FK cliente_id→clientes.id y user_id→users.id RESTRICT/RESTRICT. Índice cliente_ingenieros_user_cliente_idx(user_id,cliente_id). |

No se añade una constraint de “solo un principal” que no se haya validado como regla de negocio. Si hay pares duplicados con distinto es_principal, detener y conciliar, sin elegir un registro al azar. La cardinalidad comercial permanece 0..N; cambiar Users.hasOne a hasMany para acceso por conjunto es propuesta técnica futura y requiere revisar sus consumidores. No implica que todo vínculo ambiguo sea legítimo.

### 5.4. FKs e índices definitivos propuestos

Todas las FK nuevas usan **ON DELETE RESTRICT y ON UPDATE RESTRICT**, con nombres explícitos. Los IDs son estables; revocar enlaces es una operación autorizada previa a cualquier borrado físico. Ninguna FK borra automáticamente UserRoles, RolePermissions o historia comercial.

| Constraint | Relación |
|---|---|
| user_roles_user_fk | user_roles.user_id → users.id |
| user_roles_role_fk | user_roles.role_id → roles.id |
| role_permissions_role_fk | role_permissions.role_id → roles.id |
| permission_scope_permission_fk | permission_scope_policies.permission_id → permissions.id |
| permission_scope_policy_fk | permission_scope_policies.scope_policy_id → scope_policies.id |
| role_permissions_compatible_scope_fk | role_permissions(permission_id,scope_policy_id) → permission_scope_policies(permission_id,scope_policy_id) |
| clientes_user_fk | clientes.user_id → users.id, admite NULL |
| cliente_ingenieros_cliente_fk / cliente_ingenieros_user_fk | cliente_ingenieros → clientes/users |

La FK compuesta de role_permissions ya garantiza existencia del permiso y de la política a través de la whitelist; no hacen falta otras dos FK redundantes hacia permissions/scope_policies. Cambiar scope_policy_id actualiza toda la concesión, tras validar compatibilidad y autorización.

Índices secundarios RBAC: user_roles_role_user_idx(role_id,user_id); role_permissions_permission_scope_idx(permission_id,scope_policy_id) para la FK compuesta; permission_scope_policy_permission_idx(scope_policy_id,permission_id) para su FK/inventario inverso. Las PK ya cubren búsqueda por usuario, rol o permiso líder. Índices comerciales: los dos de 5.3. Antes de crear o retirar índices, comparar SHOW/INFORMATION_SCHEMA y conservar índices usados por otras FK; no duplicar PK/UQ existentes. No se presume necesario un índice aislado deletedAt para contar SA: primero resolver codigo, user_roles por rol y users por PK; medir después con EXPLAIN en desarrollo.

Las FK no actúan sobre UPDATE deletedAt. Consultas efectivas excluyen users/roles/clientes eliminados y revisan vigencia de padres. Restaurar un rol no reutiliza código ni implica restaurar grants revocados. Conservar un UserRole al borrar lógicamente un usuario exige reautorizar su restauración: su autorización podría volver a ser efectiva.

### 5.5. Diagrama objetivo

```mermaid
erDiagram
    users ||--o{ user_roles : user_fk
    roles ||--o{ user_roles : role_fk
    roles ||--o{ role_permissions : role_fk
    permissions ||--o{ permission_scope_policies : permission_fk
    scope_policies ||--o{ permission_scope_policies : policy_fk
    permission_scope_policies ||--o{ role_permissions : fk_compuesta_compatible
    users o|--o{ clientes : user_fk_historica
    clientes ||--o{ cliente_ingenieros : cliente_fk
    users ||--o{ cliente_ingenieros : user_fk
    users {
        int id PK
        datetime deletedAt
    }
    roles {
        int id PK
        string codigo UK
        string nombre
        boolean is_delegable
        datetime deletedAt
    }
    permissions {
        int id PK
        string nombre UK
    }
    user_roles {
        int user_id PK,FK
        int role_id PK,FK
    }
    role_permissions {
        int role_id PK,FK
        int permission_id PK,FK
        int scope_policy_id FK
    }
    scope_policies {
        int id PK
        string codigo UK
        string descripcion
    }
    permission_scope_policies {
        int permission_id PK,FK
        int scope_policy_id PK,FK
    }
    authorization_initializations {
        string clave PK
        datetime applied_at
    }
    clientes {
        int id PK
        int user_id FK
        string tipo_registro
        datetime deletedAt
    }
    cliente_ingenieros {
        int cliente_id PK,FK
        int user_id PK,FK
        boolean es_principal
    }
```

authorization_initializations no tiene FK porque registra una aplicación de línea base, no una concesión ni un actor. La auditoría existente registra el actor y el detalle de esa operación.

### 5.6. Asociaciones Sequelize propuestas, sin implementarlas

Conservar belongsToMany Users↔Roles mediante UserRoles y Roles↔Permissions mediante RolePermissions; definir explícitamente las dos PK de cada puente, timestamps:false y relaciones RESTRICT. RolePermissions.belongsTo(Roles), belongsTo(Permissions) y belongsTo(ScopePolicies), con sus hasMany inversos, permiten leer concesiones completas y conservar el origen. Los belongsTo de permiso/política son joins por sus IDs, sin generar FK simples redundantes (constraints:false únicamente en esos joins); el esquema físico usa la FK compuesta de compatibilidad, creada por migración. Sequelize v6 no debe simular esa FK compuesta como dos referencias independientes ni volver a generarla mediante sync.

PermissionScopePolicies tiene PK compuesta y belongsTo a Permissions/ScopePolicies. El CRUD de concesiones valida la fila compatible y opera por where:{role_id,permission_id}. No usar setPermisos con IDs solos: perdería el scope obligatorio; no exponer helpers de asociación como vía para escribir grants incompletos. En fase de expansión, mantener comportamiento existente hasta que los escritores nuevos estén preparados.

Clientes.belongsTo(Users) y Users.hasMany(Clientes) son la relación propuesta para un conjunto propio, sin UNIQUE hasta validar cardinalidad. Clientes↔Users por ClienteIngenieros conserva alias existentes, agrega PK explícita, hasMany/belongsTo del puente y constraints físicas mediante migraciones. Adaptación de alias hasOne/consumidores queda fuera de esta etapa.

Los modelos paranoid mantienen el filtro por defecto, pero la autorización debe aplicarlo también en SQL/raw, joins, agregados y archivos. Consultas administrativas de diagnóstico/restauración que incluyan eliminados no se reutilizan para autorizar negocio.

## 6. Identificadores técnicos de roles

Códigos reservados iniciales: SUPERADMIN, ADMINISTRADOR, INGENIERO y CLIENTE. Son independientes del ID y de nombre, inmutables para roles creados. SUPERADMIN no puede crearse, renombrarse, eliminarse lógicamente/físicamente ni volverse delegable desde la administración común. Solo su bootstrap controlado puede localizarlo/crearlo; asignación/revocación posterior solo por SA. El nombre visible puede cambiar sin alterar la condición privilegiada.

Migración propuesta:

1. Agregar codigo nullable y is_delegable false; sin default que adivine rol.
2. Inventariar roles vigentes y eliminados, nombres repetidos y todas sus relaciones. Preparar un mapeo revisado por ID existente, no por LIKE ni primer resultado.
3. Relacionar inequívocamente los roles iniciales con los códigos reservados; nunca promocionar un Administrador a SUPERADMIN. Si hay varios candidatos o un SUPERADMIN legado dudoso, detener y resolver explícitamente.
4. A roles personalizados dar código generado en backend con prefijo CUSTOM_ y un identificador aleatorio de 32 caracteres hexadecimales en mayúsculas; comprobar UNIQUE y reintentar colisión. No derivarlo del nombre ni exponerlo a edición UI.
5. Incluir los roles eliminados en unicidad. No borrar/combinar roles para resolver nombres repetidos ni cambiar IDs/enlaces. Si un código reservado está en un tombstone, restaurarlo solo por operación explícita revisada, con inventario de concesiones/usuarios; no crear una segunda identidad ni reactivarlo automáticamente.
6. Antes de codigo NOT NULL, exigir mapeo completo y único; después, tratarlo como inmutable en todos los escritores. CHECK de formato y protección del código reservado complementan el backend, no sustituyen autorización.

No se exige UNIQUE(nombre,deletedAt): con NULL no ofrece la semántica de unicidad de vigentes que se suele suponer y la identidad es codigo. La reutilización de un código de rol eliminado está prohibida incluso si su nombre se reutiliza.

## 7. Políticas de alcance y restricciones

### 7.1. Registro cerrado y compatibilidad

Los seis códigos genéricos no bastan por sí solos para todos los dominios. Se propone registrar los siguientes códigos y su semántica confiable. No constituyen asignaciones por rol; estas solo proceden de 3.29. La whitelist se genera más adelante a partir de los contratos de permisos y evaluadores revisados, sin duplicar la matriz funcional.

| Código propuesto | Semántica y evaluador obligatorio |
|---|---|
| GLOBAL | Universo del recurso autorizado, dentro del contrato y de todas las restricciones adicionales. No ignora campos, estados, cuentas protegidas ni reglas de negocio. |
| LINKED_CLIENTS | Cliente vigente vinculado al sujeto mediante cliente_ingenieros. Servicios y descendientes resuelven el cliente por relaciones reales; prospectos se evalúan como prospectos vinculados, sin conferir propiedad Cliente. |
| OWN_CLIENT | Clientes definitivos vigentes con user_id del sujeto y titularidad conciliada; recursos heredan ese conjunto. No se usa un prospecto cuyo user_id sea creador. |
| OWN_USER | Sujeto autenticado exclusivamente; perfil, contraseña y autorizaciones propias. No cambia de sujeto por configurar GLOBAL en un endpoint /me. |
| OWN_RECORDS | Propiedad mediante campo backend declarado por dominio, nunca guessed created_by. No se permite asignar este código genérico a un permiso sin contrato de propietario inequívoco. |
| NOT_APPLICABLE | Recurso sin pertenencia, como un catálogo aprobado. No equivale a GLOBAL sobre clientes ni elimina proyección de datos sensibles. |
| LINKED_OR_OWN_INTERNAL_REMITOS | (normal y cliente destino vinculado vigente) OR (interno y created_by del sujeto). Valida disyunción de destinos, depósitos y reglas del remito; no incluye normales propios de clientes ajenos. |
| OWN_INTERNAL_REMITOS | Solo internos propios; en creación fija created_by desde sesión y valida depósitos/destinos/stock. No existe relación de depósitos asignados que deba inventarse. |
| OWN_ALERTS | Lectura de mensajes donde sujeto es emisor OR destinatario, con interpretación segura de identidad y del recurso referenciado. Para C, datos propios autorizados; para I, referencia comercial dentro de sus vínculos. |
| OWN_RECEIVED_ALERTS | Destinatario autenticado; en alertas.update solo marca de lectura con tiempo de servidor. Emisor no puede editar contenido ni marcar como leído por el destinatario. |
| OWN_SENT_ALERTS | En creación individual, emisor de sesión, destinatario mínimo autorizado y referencia comercial validada. No concede campaña ni edición posterior. |
| LINKED_CLIENT_NOTES | Nota de cliente vinculado vigente; GET notas de usuario exige además usuario_id = sesión para I y solo contiene notas de clientes V. La autoría no concede update/delete. |
| LINKED_CLIENT_PRICE_LISTS | Lista cuyo id está asociado a al menos un cliente vinculado vigente; ítems heredan la lista. No permite enumerar clientes ajenos que compartan lista ni relaciones/descuentos de esos clientes. |

Se conservan códigos separados para alertas emitidas/recibidas porque “propio” en lectura no acredita derecho a escribir cualquier campo. OWN_RECORDS queda como primitiva solo para dominios declarados; no se asigna automáticamente a todo P. Los códigos descriptivos son propuestas técnicas; su edición de significado requiere despliegue/versionado backend y revisión de impacto, no cambio libre de una descripción en UI.

Ejemplos de compatibilidad: clientes.update admite GLOBAL o LINKED_CLIENTS según concesión, nunca NOT_APPLICABLE; usuarios.self.update solo OWN_USER; remitos.view admite GLOBAL o LINKED_OR_OWN_INTERNAL_REMITOS; remitos.create usa GLOBAL/LINKED_CLIENTS; remitos.create_internal usa GLOBAL/OWN_INTERNAL_REMITOS; alertas.view usa GLOBAL/OWN_ALERTS; alertas.update usa GLOBAL/OWN_RECEIVED_ALERTS; listas_precios.items.view usa GLOBAL/LINKED_CLIENT_PRICE_LISTS. Estos ejemplos no conceden permisos a ningún rol.

G/V/P/S no se almacenan literalmente: V de remitos puede traducirse a la política compuesta del dominio, P de perfil a OWN_USER, P de precios a OWN_CLIENT, P de alerta a la política específica de esa acción y S a NOT_APPLICABLE. Es una traducción técnica determinista de fila + acción + restricciones, no un “máximo alcance” ni una interpretación libre por el generador. Un permiso con política incompatible se rechaza en backend y por FK compuesta. No se agrega GLOBAL a todos los pares de la whitelist: /me permanece propio incluso para SA por contrato.

### 7.2. Predicados por dominio y relaciones

- **Clientes/prospectos:** diferenciar tipo_registro; LINKED_CLIENTS consulta vínculos reales y registros no eliminados. Crear prospecto I incorpora su vínculo en la transacción; no basta su user_id creador.
- **Servicios técnicos:** máquina→cliente, calibración→máquina→cliente, pozo→cliente, muestra→pozo→cliente, jornada→cliente. Comparar padres recibidos con los reales; un padre autorizado en URL no legitima un hijo ajeno.
- **Facturas/prefacturas:** cliente_id y cada remito/ítem deben pertenecer al cliente y alcance de esa misma operación. Disponibilidad/cotización no reservan ni emiten. LISTAS filtra por asociación real; descuentos heredan customer_id, no propietario de quien creó el descuento.
- **Remitos:** la OR de vínculos e internos propios está encapsulada en un evaluador; no es (cliente vinculado OR cualquier remito creado por mí). destination_client_id/destination_warehouse_id deben identificar un destino válido y consistente. No inferir tipo interno a partir del campo type, que distingue OFICIAL/NO_OFICIAL.
- **Alertas:** usuario_from_id y usuario_to_id no se comparan a ciegas con IDs de clientes. El modelo de alertas usa usuario_to_id para usuario pero index.js también declara asociación a Clientes; esta ambigüedad puntual exige verificar el contrato/datos antes de exponer OWN_ALERTS. Denegar filas ambiguas y no resolver por coincidencia de números. El emisor de sistema 0 no se interpreta como usuario/cliente propio. Marca de lectura limita payload y no altera estado funcional/contenido.
- **Notas:** usuario_id expresa autor; cliente_id determina vínculo comercial. Un filtro por autor no debe revelar notas de clientes ajenos. C continúa sin acceso a notas internas.
- **Informes/dashboards:** resolver conjunto autorizado antes de agregar, paginar, contar o exportar. Cada elemento de una selección múltiple debe ser autorizado; no ocultar simplemente los rechazados para producir un informe parcial engañoso.
- **Archivos:** heredan cliente/remito/servicio de su padre y permiso de consulta/informe/carga correspondiente. Ser uploaded_by no concede acceso a padre ajeno. C solo finalizados/publicables; enlaces, imágenes, PDFs y uploads directos requieren control equivalente.

### 7.3. Restricciones no configurables

El evaluador aplica primero contrato/invariantes y luego la pertenencia del grant. Configurar GLOBAL no permite:

1. Escribir ingenieros/tipo/lista de cliente sin los permisos específicos AND clientes.update; user_id solo se modifica por provisión/conciliación autorizada.
2. Editar servicios cerrados sin reapertura autorizada ni convertir una carga en reemplazo/borrado de adjunto.
3. Obtener costos de adquisición o datos sensibles de proveedores solo por productos.view/stock.view. Las consultas sanitizadas son la base; información administrativa exige su capacidad y contexto propios, sin usar alcance como permiso adicional.
4. Cambiar estados de remitos, reservas, lotes, cantidades, precios o descuentos fuera del flujo de negocio autorizado.
5. Evadir SA-only, último SA activo, inmutabilidad de identificadores o reglas de delegación.
6. Convertir alertas.update propio en edición de contenido. Su concesión conserva el perfil de escritura de marca de lectura; una rama global de otro permiso no lo reemplaza.

Las restricciones forman parte del contrato versionado del permiso/política y de la acción; no hay columna de restricciones que la UI pueda vaciar. Al evaluar una rama se aplica su política íntegra y todas las reglas R-* pertinentes. Si una futura modificación de concesión cambia su perfil (por ejemplo, pasar una acción propia a administración global), constituye un cambio de autorización completo solo por SA, sujeto a whitelist/invariantes/auditoría y aprobación de la administración de alcances. GLOBAL nunca es un interruptor “ignorar restricciones”.

### 7.4. Administración futura de políticas

La asignación/revocación de permisos existentes desde frontend está aprobada. La propuesta técnica admite que SA seleccione una política entre las compatibles y habilitadas para ese permiso; **esa edición de alcances todavía requiere aprobación funcional propia**. Mientras no se apruebe, se propone mantener las políticas por provisión administrativa controlada y mostrarlas como lectura en la UI. No inventar un nuevo permiso de catálogo para ello en esta etapa.

La UI no crea códigos ejecutables ni relaciones arbitrarias de compatibilidad. scope_policies y permission_scope_policies son registros de despliegue backend, sin edición por Administrador. Cambiar políticas requiere revisión de impacto sobre todos los grants, incluido rol delegable, y no autoriza ampliar los bloques ratificados por conveniencia de una pantalla.

## 8. Concesiones y múltiples roles

### 8.1. Una política por rol–permiso

La PK de role_permissions sigue siendo (role_id,permission_id); scope_policy_id no forma parte de esa PK. Facilita preservar IDs de roles/permisos, migrar el puente existente y mantener la semántica de revocar una concesión. La OR aprobada de remitos se representa por una política compuesta cerrada. No se necesitan varias filas por condición de pertenencia ni uniones de restricciones configurables.

Si más adelante un requisito exige dos grants del mismo permiso dentro de un rol con restricciones independientes, revisar el modelo explícitamente; no concatenar scopes ni reemplazar silenciosamente la PK. Hoy esa complejidad no está justificada.

Una concesión efectiva se conserva como (role_id,permission_id,scope_policy_id,restricciones resueltas). No se persiste una lista plana por usuario ni un máximo GLOBAL. Para cada solicitud se consulta usuario vigente, todos sus roles vigentes, sus grants y la compatibilidad/evaluador actuales. La siguiente solicitud iniciada después del commit usa el estado confirmado, sin lectura de réplica atrasada ni snapshot de sesión antiguo. No se propone caché con TTL. Una solicitud ya en curso requiere comprobación transaccional al mutar estado sensible.

### 8.2. Algoritmo conceptual

Para permiso p y recurso/contexto x:

- Recuperar exclusivamente grants vigentes de p.
- Autorizar si existe un grant completo cuyo evaluador, pertenencia y restricciones permitan la operación. Un No en la matriz inicial significa ausencia de grant, no un deny global que anule otros roles.
- Para AND(p,q), comprobar ambos permisos con sus propias ramas completas sobre x y sus entidades. Un mismo rol no tiene que conceder ambos, pero ambos deben autorizar ese registro/campos.
- Para OR(p,q), escoger una alternativa completa autorizada por contrato. Una API no puede cambiar de AND a OR por recibir distinto payload.
- Si usuario tiene rol técnico SUPERADMIN vigente, omitir necesidad de grants individuales y filtro de pertenencia, conservando contratos, invariantes, reglas de negocio y auditoría.

### 8.3. Ejemplos sintéticos

| Registro de ejemplo | Contenido |
|---|---|
| Roles | ID 401, codigo CUSTOM_LECTURA_EJEMPLO; ID 402, codigo CUSTOM_EDICION_EJEMPLO. Códigos didácticos; el generador real usa el formato CUSTOM_ indicado en sección 6. |
| Permissions | ID 701 clientes.view; ID 702 clientes.update. Son IDs ilustrativos, no catálogo duplicado. |
| ScopePolicies | ID 31 GLOBAL; ID 32 LINKED_CLIENTS. |
| UserRoles | (usuario 901, rol 401) y (usuario 901, rol 402). |
| RolePermissions | (401,701,31) y (402,702,32), con pares compatibles en la whitelist. |
| Vinculación | usuario 901 vinculado al cliente 801; cliente 802 no vinculado. |

Resultado obligatorio: 901 consulta 801 y 802; solo edita 801. La lectura global de 401 no aporta alcance a clientes.update de 402.

Segundo ejemplo: un rol otorga clientes.update LINKED_CLIENTS y otro clientes.price_list.assign GLOBAL. Cambiar lista de 802 falla por el primer permiso aunque el segundo sea global. Para 801, ambos deben pasar; no se habilita cambiar user_id.

Tercero: dos roles conceden remitos.view, uno LINKED_OR_OWN_INTERNAL_REMITOS y otro GLOBAL. La unión de grants de ese mismo permiso permite lectura global, si está autorizadamente configurada; no concede remitos.confirm ni amplía remitos.files.create. La creación/adición de archivo sigue su propia concesión y estado del padre.

Cuarto: OWN_ALERTS permite ver emitidas y recibidas; OWN_RECEIVED_ALERTS de alertas.update solo permite marcar una recibida propia como leída. Ver una emitida no habilita modificarla. Para una operación con OR explícito, cada alternativa exige su grant íntegro; nunca tomar la lectura de una rama y la política de otra.

## 9. Delegación de roles comunes

### 9.1. Alternativas y recomendación

Solo política en código es sencilla pero obliga a desplegar para habilitar nuevos roles; una relación rol delegante→rol delegable aporta una jerarquía que el proyecto actual no requiere y no evita por sí sola escalamiento multirrol. Se recomienda **roles.is_delegable administrado solo por SA + política central de validación**, sin tabla de jerarquías. false por defecto, incluso para los tres roles comunes hasta que SA los habilite mediante decisión explícita. SUPERADMIN siempre false.

El indicador solo identifica candidatos. El Administrador sigue necesitando usuarios.roles.assign y alcance sobre una cuenta común ajena; no puede cambiar sus roles ni tocar ninguna cuenta con SUPERADMIN, aunque ese no sea su primer rol. Un rol personalizado no puede encapsular permisos reservados a SA ni servir como elevación indirecta.

### 9.2. Validación completa y límites

En una transacción coherente con los cambios de permisos:

1. Derivar actor de sesión, cargar estado vigente y exigir el permiso específico de asignación; no aceptar roles/permisos del JWT como prueba.
2. Prohibir autoasignación/autorrevocación administrativa; comprobar usuario objetivo vigente y **todos** sus roles, actuales y resultantes.
3. Resolver rol por ID existente + código; exigir vigente, común y is_delegable. Reservas SA se validan por capacidades/operaciones, no por nombre del rol.
4. Para cada grant del rol y del resultado multirrol, comprobar que el actor dispone de esa capacidad y de autorización delegable equivalente o más restrictiva en ese dominio. No basta poseer los nombres de permisos.
5. Usar relaciones de inclusión **cerradas y probadas por evaluador** (por ejemplo GLOBAL cubre LINKED_CLIENTS del mismo recurso). Para dominios con clientes, verificar también el universo que adquirirá el objetivo; vínculos distintos pueden ampliar datos aunque el código coincida. Reglas propias de usuario usan su contrato específico de autoservicio, no una comparación de IDs ajenos que lo transforme en administración. Si la cobertura no puede demostrarse, denegar y remitir a SA.
6. Comparar todas las restricciones y capacidades resultantes; un conjunto que excede lo delegable se rechaza íntegramente. Revocaciones de un objetivo con poderes no cubiertos requieren SA, en lugar de usar una operación ambigua para reemplazar sus roles.
7. Auditar diferencia y motivo; insertar/revocar enlaces por clave completa sin reemplazo accidental.

Cambiar grants o scope de un rol es exclusivo de SA. Si es delegable, el cambio debe revisar su elegibilidad; propuesta conservadora: poner is_delegable=false en la misma transacción cuando haya ampliación o cobertura desconocida y exigir nueva habilitación explícita. No se revocan usuarios existentes silenciosamente: se informa el efecto sobre todos los titulares y SA confirma la modificación. La modificación de permiso del rol da acceso a sus titulares por diseño, por lo que necesita auditoría y revisión del impacto completo.

### 9.3. Concurrencia

Propuesta proporcional: serializar **mutaciones de autorización y ciclo de cuentas protegidas** con un lock común sobre la fila roles.codigo=SUPERADMIN, existente desde la preparación, aunque todavía no tenga usuarios. Esa fila no puede borrarse ni cambiar de código. Después bloquear las filas de usuario/roles/grants afectadas en orden creciente uniforme y revalidar desde la base. Asignación común concurrente con cambio de grants no puede validar contra una versión y confirmar contra otra.

No hace falta bloquear esa fila para cada lectura de negocio. Es una serialización de cambios administrativos, proporcional al sistema actual; medir contención si crece. Tras aprobar el diseño, todos los escritores, incluidas tareas controladas/importadores, deben compartir el protocolo. Una FK o flag no garantiza esta propiedad. Un escritor legado que lo eluda impide habilitar la delegación.

## 10. Ciclo de cliente, historial y usuarios paranoid

### 10.1. Conversión atómica ratificada

Obtener primero el lock administrativo común cuando se vaya a provisionar/asignar el rol, y después bloquear prospecto, cuenta y vínculos en el orden uniforme definido para esos flujos; revalidar permiso y estado, y resolver rol técnico CLIENTE vigente. Si no hay cuenta legítima, crearla con flujo seguro de activación, sin credencial predeterminada ni emisión de secretos en logs. Si hay cuenta previa, exigir evidencia de titularidad verificada por un procedimiento todavía por concretar; coincidencia de email o de user_id no basta.

En la misma transacción convertir tipo/estado, crear o validar cuenta, asegurar UserRoles CLIENTE idempotente, establecer Clientes.user_id, conservar ClienteIngenieros e invalidar invitaciones pendientes. No reemplazar el conjunto de ingenieros por vacío al convertir. La provisión fija está autorizada por prospectos.convert y sus invariantes; no concede asignación arbitraria de roles. Cuentas con SUPERADMIN u otros roles privilegiados inesperados requieren revisión explícita, no enlace automático como cliente.

Bloquear cuenta y sus relaciones en orden coherente; incluir el lock administrativo si se mutan asignaciones de roles. Fallos revierten todos los cambios de datos. Correos y otras comunicaciones solo tras commit; estrategia futura de reintento idempotente y registro de resultado, sin enviar desde transacción ni afirmar que existe hoy una outbox.

### 10.2. Eliminación lógica y conservación del vínculo

Propuesta técnica para cumplir DF-BORRADO: mantener clientes.user_id y filas históricas de cliente_ingenieros; eliminar lógicamente el cliente mediante deletedAt. No borrar Users/UserRoles ni poner user_id a NULL como efecto automático. Las consultas OWN_CLIENT/LINKED_CLIENTS y todos los descendientes exigen cliente vigente, por lo que el vínculo conservado no da acceso comercial al eliminado.

La cuenta puede conservar otros clientes legítimos y su perfil; no se desactiva automáticamente. El usuario que sea además empleado conserva sus otros roles y datos legítimamente autorizados. La conservación para auditoría/historia no autoriza un portal Cliente a consultar registros eliminados. Consultas administrativas históricas requieren un contrato expresamente autorizado; GLOBAL no implica ignorar paranoid por defecto.

Restaurar cliente reactivaría su relación comercial: exige operación autorizada con revisión de titularidad, vigencia y vínculos, transacción y auditoría; no aprobar aquí endpoint/permiso nuevo de restauración. No restaurar automáticamente Users ni roles como efecto. Restaurar Users con UserRoles existentes también necesita verificar la autorización que recuperará.

### 10.3. Borrado físico posterior

Solo SA con usuarios.delete, operación independiente, puede solicitarlo. RESTRICT sobre clientes.user_id/user_roles y otras referencias preserva historia y bloquea purgas destructivas. El permiso no obliga a que un borrado físico sea posible: preferir baja lógica; si se requiere purga o anonimización legal, definir conservación y referenciación en un procedimiento aparte. No poner NULL ni destruir vínculos/historia para hacer pasar una FK automáticamente.

No se alteran cascadas de otras tablas del proyecto en esta etapa. Antes de cualquier purga futura inventariar todas las referencias/cascadas existentes, incluidas alertas/auditoría; el hecho de proponer RESTRICT en RBAC no corrige las ajenas.

## 11. Integridad y tratamiento de inconsistencias

Unicidad de códigos incluye eliminados. Una restauración conserva ID/código; un rol eliminado sigue ocupándolo. Bloquear soft delete de un rol con usuarios/grants hasta revocación explícita y auditada; restaurarlo no restaura grants borrados. SUPERADMIN no es eliminable incluso sin asignaciones, porque es identidad protegida y lock estable.

permissions no gana paranoid automáticamente. Si tiene grants o compatibilidades vigentes, RESTRICT impide borrado físico. Los permisos canónicos respaldados por código se tratan como catálogo técnico reservado: revocar una capacidad significa quitar grants, no borrar su fila. Eliminar un permiso personalizado solo por SA, sin relaciones y con revisión de referencias; mantener auditoría del identificador. No borrar políticas/compatibilidades usadas.

Preflight de ambas instancias, nuevas y actualizadas:

- Comparar tipos/signos/collations/índices/engines y migraciones aplicadas; comprobar NULL inesperados y columnas faltantes.
- Contar duplicados exactos y colisiones por normalización en nombres/códigos, además de pares en puentes.
- Detectar huérfanos físicos y relaciones con usuarios/roles/clientes eliminados. Estos últimos no son huérfanos físicos; conservan historia pero no conceden acceso vigente.
- Conciliar duplicados de permiso como capacidades, preservando todos los grants y mapeos de ID. No fusionar roles por nombre. Diferencias de alcance requieren revisión, no escoger GLOBAL para resolverlas.
- No borrar huérfanos silenciosamente, inventar usuarios padre ni desactivar foreign_key_checks. Detener constraints/cutover hasta plan de reparación aprobado y evidencia de conservación de autorizaciones.

La semántica de FK/índices de MySQL/MariaDB exige contrastar versión, motor y definiciones efectivas antes del DDL. Véase [documentación oficial de FK de MariaDB](https://mariadb.com/docs/server/ha-and-performance/optimization-and-tuning/optimization-and-indexes/foreign-keys).

## 12. Catálogo, grants iniciales e idempotencia

### 12.1. Tres operaciones independientes

1. **Registrar catálogo:** extraer las 174 filas de diseño 3.29, validar esquema de columnas, ID único, origen, política y estado. UPSERT por nombre técnico conserva ID y datos personalizados; no recrea catálogo por truncate ni sobrescribe descripciones administradas sin decisión. No insertar AUDIT_READ después de conciliarlo. El catálogo puede contener los 12 F sin crear rutas.
2. **Asignar grants iniciales:** generar un plan desde las asignaciones aprobadas de esa misma tabla y traducir G/V/P/S a políticas por dominio. Excluir No, positivos PC-3/4/AUX pendientes y capacidades F operativas. R-5/6/7 cuentan como ratificadas. Superadmin no recibe filas de permisos individuales.
3. **Activar funcionalidad:** registrar/implementar endpoint, evaluación de política, campos/estados, pruebas y frontend; una fila permissions ni un grant habilitan una ruta inexistente o arreglan un handler defectuoso.

Los 162 permisos con endpoint activo no equivalen a 162 endpoints: se mantiene el inventario documental de 210 combinaciones activas, 198 privadas de negocio. El alcance de esta etapa no vuelve a auditar su implementación.

La futura herramienta de extracción debe fallar por ID duplicado, columna inesperada, origen desconocido o traducción de política no definida. Debe emitir un plan revisable con diferencia, omisiones F/PC y mapeos de IDs; no consumir la prosa como reglas ejecutables. El manifiesto generado será un artefacto derivado/versionado de 3.29, nunca otra matriz mantenida manualmente. Su versión identifica el catálogo y contratos utilizados.

### 12.2. Instalación nueva

Antes de cualquier concesión, verificar una base nueva mediante precondiciones explícitas; localizar/crear los roles por codigo, sin asignarles usuarios arbitrariamente. Crear los permisos (incluidos F como catálogo inerte), políticas y compatibilidades conocidas. La carga de grants aprobados se hace una vez y con lock administrativo.

Insertar en la misma transacción el recibo authorization_initializations.clave = RBAC_INITIAL_GRANTS_V1 junto con los grants. Si el recibo existe, la repetición es un no-op de grants, aunque falten algunos porque SA los revocó. El recibo debe reservarse/bloquearse de forma exclusiva y el UNIQUE protege ejecuciones concurrentes; no basta un SELECT seguido de INSERT sin manejo del conflicto. Si la transacción falla, no quedan ni recibo ni grants parciales.

Una nueva versión del catálogo no reejecuta esa línea base ni reaplica grants faltantes. Nuevas capacidades requieren plan específico aprobado y recibo propio solo cuando corresponda; nunca “sincronizar con la matriz” sobre asignaciones ya administradas. Los perfiles F, aun aprobados, necesitan una posterior habilitación controlada cuando existan contratos seguros.

### 12.3. Actualización de instalación existente

Preservar UserRoles, IDs y todos los RolePermissions válidos. El backfill clasifica scopes mediante plan por grant/rol/permisos existentes; no sustituye los grants por la matriz inicial. Las diferencias con el diseño se muestran para reconciliación explícita por SA/operador autorizado. No adivinar que una ausencia es permiso revocado o dato sin inicializar.

Registrar el recibo de adopción RBAC_INITIAL_GRANTS_V1 con resultado “línea base no aplicada a instalación existente” en auditoría, sin cargar automáticamente grants. El recibo evita que una ejecución posterior crea que es una instalación nueva. Para completar grants aprobados que no existan, usar un plan inicial de adopción aprobado explícitamente, transaccional y de aplicación única con clave propia. No conceder por defecto a todo Administrador/Ingeniero/Cliente.

Permisos personalizados y sus grants se conservan. Si no tienen contrato/evaluador conocido, permanecen sin autorización operativa hasta clasificación: scope NULL durante expansión, bloqueo de contract/cutover si no se han conciliado todos los grants, sin default GLOBAL. Un permiso personalizado sin endpoint no se convierte en capacidad ejecutable por existir. Las propuestas pendientes tampoco se conceden por coincidir su nombre con una fila de catálogo.

SequelizeMeta registra ejecución de migraciones; no registra la intención de un seeder repetido ni distingue revocación posterior. Por eso se propone un recibo de grants dentro de la misma transacción de datos. No se recomienda db:seed:all como sincronización periódica de permisos.

### 12.4. Futuros y configuración aprobada

Se mantienen 174 identificadores únicos: 162 con endpoint activo y 12 F. Los 12 se consultan exclusivamente en 3.29; este documento no duplica la lista. SA conserva su excepción abstracta para capacidades futuras, sin hacerlas operativas. Las reservas PC-4 siguen denegadas para roles comunes. Habilitar futuras capacidades aprobadas necesita una entrega posterior con pruebas y decisión de asignación, sin restaurar grants que se hayan revocado.

## 13. Transición exacta AUDIT_READ → audit.view

No editar ni volver a ejecutar 20261028000001-create-audit-logs.cjs para hacer la transición. Preparar inventario de todas las filas de ambos nombres y sus grants en roles comunes, personalizados y eliminados. La condición Administrador de la migración histórica no define la lista a preservar.

### 13.1. Protocolo común

Antes de cambiar nombres/enlaces, desplegar un lector compatible que reconozca AUDIT_READ exclusivamente como alias de audit.view y escritores que normalicen altas/revocaciones a una sola capacidad. Retirar o detener escritores antiguos que recrean el legacy o revocan solo una de sus filas. No ofrecer el alias en UI ni contar dos capacidades funcionales. Las referencias históricas por ID/nombre se conservan en evidencia de transición.

Bajo lock administrativo y transacción de datos, escoger ID canónico según los casos siguientes, tomar snapshot de mapeos/enlaces afectados para recuperación y auditar. Es una operación puntual de reconciliación, no una reaplicación de grants de la matriz. Si el alcance de dos grants del mismo rol difiere, exigir una política aprobada que represente exactamente su unión; si no existe, detener. No promover silenciosamente a GLOBAL.

| Caso diagnosticado | Tratamiento y conservación |
|---|---|
| Solo un AUDIT_READ y ningún audit.view | Conservar su ID y todos sus enlaces; renombrarlo a audit.view después de asegurar lectores compatibles. Clasificar los scopes legacy mediante el plan de adopción; no asumir que toda asignación a rol personalizado debe volverse global. |
| Solo un audit.view | Conservar ID/grants. No insertar AUDIT_READ ni añadir Administradores automáticamente. Alias de entrada temporal solo normaliza el nombre, no es otra fila necesaria. |
| Ambos, una fila de cada nombre | Conservar ID de audit.view como canónico. Unir enlaces por rol sin duplicados, conservando autorizaciones/políticas completas. Reubicar los enlaces legacy al canónico y retirar los enlaces duplicados/legacy en la misma transacción. Mantener la fila legacy y su ID sin grants, congelada fuera del catálogo canónico hasta decisión posterior de retiro. |
| Duplicados de alguno/ambos nombres | Detener la carga general/UNIQUE y revisar referencias. Elegir canónico mediante mapeo explícito revisado; preferir un audit.view existente, o conservar un ID legacy si solo existe ese nombre. Unir todos los grants como arriba. Preservar los IDs retirados como filas históricas sin grants, con código reservado LEGACY_AUDIT_<id> si hace falta evitar duplicados de nombre. No borrar filas ni referencias desconocidas para hacer pasar UNIQUE. |
| Ninguno | Crear audit.view una vez por su clave única. No inferir grants legacy inexistentes. La asignación nueva depende del mecanismo aprobado de instalación/adopción, separado de esta conciliación. |

Las filas legacy/históricas no forman parte de los 174 canónicos; tampoco se suman los permisos personalizados a ese recuento documental. Preservar un ID retirado no lo hace una segunda autorización. Si existen referencias fuera de role_permissions que exigen conservar su nombre, se pospone el UNIQUE/contract hasta resolverlas: no renombrar por conveniencia.

### 13.2. Revocación y periodo mixto

El lector compatible resuelve ambos nombres al **mismo ID canónico**. Después de la conciliación no une grants de la fila retirada como fuente alternativa; una revocación del grant canónico no debe recuperar autorización desde enlaces antiguos. Los escritores aplican asignación/revocación a la capacidad canónica bajo lock y eliminan cualquier enlace legacy residual detectado, con auditoría. Una escritura legacy posterior es inconsistencia que bloquea el retiro, no motivo para restaurar grants.

Retirar el alias solo tras verificar referencias de código/tareas, inexistencia de escritores legacy, ausencia de grants en filas retiradas y pruebas de consulta/revocación de roles personalizados. Mantener el mapeo histórico para auditoría. No borrar un registro de transición mientras exista posibilidad de recuperación o referencia legítima.

### 13.3. Rollback sin pérdida de autorizaciones

Antes del commit, un fallo revierte todo el DML. Tras commit, preferir recuperar hacia adelante con la versión compatible. Para un rollback administrativo explícito, usar el mapeo previo de IDs y procedencia de enlaces, más el registro de cambios **posteriores**: no restaurar un snapshot viejo que reintroduzca grants revocados. Si hubo cambios que no pueden reconciliarse inequívocamente, bloquear rollback automático y mantener la versión compatible hasta resolverlos.

Solo legacy renombrado puede volver al nombre antiguo conservando ID si todos los consumidores se coordinan; ambos nombres requieren reconstruir procedencias, no copiar grants a ambos sin análisis. La aplicación que se restaure debe conocer el alias y el protocolo de escritura. No volver al seeder/migración histórica que pueda recrear AUDIT_READ o permisos revocados.

## 14. Primer Superadmin y protección concurrente

### 14.1. Bootstrap administrativo propuesto

Un comando administrativo controlado, aún no creado, requiere entorno confirmado y user ID inequívoco. Acceso por operador autorizado del despliegue; nunca endpoint público, selección por email/nombre, contraseña predeterminada o promoción masiva de Administradores.

La preparación crea/localiza la identidad SUPERADMIN sin asignar usuarios. El bootstrap abre transacción, bloquea esa fila estable, valida codigo/vigencia/no delegable, carga y bloquea el Users elegido, exige deletedAt NULL y comprueba si ya tiene el enlace. Inserta solo el UserRole faltante y registra operación/resultado dentro de la misma transacción. Repetir sobre el mismo usuario es idempotente. No crea grants individuales de SA.

Propuesta de límite: el modo bootstrap solo permite establecer el primero cuando no hay SA activo; si ya hay otro, la incorporación debe pasar por una asignación autorizada por SA existente. La recuperación extraordinaria sin ningún SA disponible necesita procedimiento de operador independiente y auditado, expresamente aprobado; no dejar una puerta de bootstrap reutilizable. No se seleccionó ni promovió usuario alguno en esta etapa.

Si el rol SUPERADMIN está eliminado o hay códigos/candidatos ambiguos, detener y resolver por procedimiento administrativo explícito. No restaurarlo ni reinterpretar un rol llamado “Superadmin” automáticamente. En base vacía todavía sin fila, crearla por preparación serializada/UNIQUE antes del bootstrap; no depender de bloquear una fila inexistente.

### 14.2. Invariante y orden de locks

SA activo = Users existente con deletedAt NULL, UserRoles válido y Roles.codigo=SUPERADMIN vigente. No existe activo en el modelo actual. Con futura desactivación explícita, el predicado y todos sus escritores deben actualizarse como una sola entrega.

Para cualquier operación que pueda afectar al conjunto, bajo transacción InnoDB:

1. Bloquear por SELECT ... FOR UPDATE la fila roles de SUPERADMIN y conservarla hasta commit. No se borra/renombra esa fila.
2. Cargar el conjunto protegido mediante lecturas bloqueantes actuales; bloquear usuarios/asignaciones afectados en orden uniforme por ID. No confiar en un COUNT de snapshot anterior a obtener el lock, ni usar un agregado con FOR UPDATE como sustituto de locks sobre filas concretas.
3. Revalidar actor, vigencia y resultado completo: al menos un SA activo después de aplicar la operación. Rechazar la operación si quedaría cero.
4. Aplicar DML y auditoría en la misma transacción; commit o rollback completo. Tratar deadlock/timeout con reintento acotado de toda la transacción y nueva autorización, sin repetir comunicaciones externas.

La serialización común impide que dos transacciones revocando SA distintos aprueben cada una usando un recuento obsoleto. También cubre replace/set de roles, baja lógica, futura desactivación, borrado físico, eliminación accidental del enlace, restauración de cuenta/roles y tareas de mantenimiento. Una restauración puede reactivar un SA conservado: solo SA/recuperación administrativa controlada puede autorizar ese efecto; no se limita la protección a operaciones que disminuyen el recuento.

Eliminación del rol protegido y modificación de codigo están prohibidas, no se resuelven contando usuarios. El borrado de clientes conserva cuenta/asignaciones y no debe tocar el conjunto SA. Antes de habilitar el mecanismo deben migrarse todos los escritores privilegiados a este protocolo; no se garantiza frente a SQL administrativo fuera de la aplicación, que requiere control operativo aparte.

## 15. Diagnóstico SQL de solo lectura, preparado y no ejecutado

Ejecutar únicamente después de identificar una instancia de desarrollo autorizada y confirmar el esquema seleccionado. Usar driver aislado o cliente de consulta; no importar server.js/modelos ni ejecutar comandos CLI de migración para “inspeccionar”: pueden autenticar, crear metadata o sincronizar. Preferir sesión/transacción de solo lectura confirmada; los siguientes bloques son únicamente SELECT y no incluyen datos personales.

### Q1. Versión, motor y metadatos del conjunto

```sql
SELECT VERSION() AS server_version, @@version_comment AS server_flavour;

SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('users','roles','permissions','user_roles',
                     'role_permissions','clientes','cliente_ingenieros',
                     'SequelizeMeta');

SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
       COLUMN_KEY, EXTRA, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('users','roles','permissions','user_roles',
                     'role_permissions','clientes','cliente_ingenieros')
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('users','roles','permissions','user_roles',
                     'role_permissions','clientes','cliente_ingenieros')
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;

SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME,
       k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
       r.DELETE_RULE, r.UPDATE_RULE
FROM information_schema.KEY_COLUMN_USAGE k
JOIN information_schema.REFERENTIAL_CONSTRAINTS r
  ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
 AND r.TABLE_NAME = k.TABLE_NAME
 AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
WHERE k.TABLE_SCHEMA = DATABASE()
  AND (k.TABLE_NAME IN ('users','roles','permissions','user_roles',
                       'role_permissions','clientes','cliente_ingenieros')
       OR k.REFERENCED_TABLE_NAME IN
                       ('users','roles','permissions','clientes'))
ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION;
```

El inventario de referencias entrantes evita ignorar cascadas de tablas externas al núcleo RBAC. Consultar SequelizeMeta.name solo si Q1 confirma tabla y columna; son nombres de migraciones, no prueba de que todo el esquema coincida con ellas.

### Q2. Duplicados sin devolver identidades ni nombres de personas

```sql
SELECT COUNT(*) AS duplicate_user_role_pairs
FROM (SELECT user_id, role_id FROM user_roles
      GROUP BY user_id, role_id HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS duplicate_role_permission_pairs
FROM (SELECT role_id, permission_id FROM role_permissions
      GROUP BY role_id, permission_id HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS duplicate_engineer_pairs
FROM (SELECT cliente_id, user_id FROM cliente_ingenieros
      GROUP BY cliente_id, user_id HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS exact_duplicate_permission_names
FROM (SELECT BINARY nombre FROM permissions
      GROUP BY BINARY nombre HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS normalized_permission_name_collisions
FROM (SELECT LOWER(TRIM(nombre)) FROM permissions
      GROUP BY LOWER(TRIM(nombre)) HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS duplicate_role_labels
FROM (SELECT nombre FROM roles
      GROUP BY nombre HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS invalid_permission_names
FROM permissions
WHERE nombre IS NULL OR CHAR_LENGTH(TRIM(nombre)) = 0
   OR BINARY nombre <> BINARY TRIM(nombre);

SELECT COUNT(*) AS null_principal_flags
FROM cliente_ingenieros WHERE es_principal IS NULL;
```

La normalización sirve para detectar conflictos, no autoriza renombrar/fusionar capacidades. Una vez creada codigo, agregar diagnóstico de NULL/duplicados y códigos fuera del formato, también sobre roles eliminados.

### Q3. Huérfanos y relaciones vigentes

```sql
SELECT COUNT(*) AS orphan_user_roles
FROM user_roles ur
LEFT JOIN users u ON u.id = ur.user_id
LEFT JOIN roles r ON r.id = ur.role_id
WHERE u.id IS NULL OR r.id IS NULL;

SELECT COUNT(*) AS orphan_role_permissions
FROM role_permissions rp
LEFT JOIN roles r ON r.id = rp.role_id
LEFT JOIN permissions p ON p.id = rp.permission_id
WHERE r.id IS NULL OR p.id IS NULL;

SELECT COUNT(*) AS orphan_client_owners
FROM clientes c LEFT JOIN users u ON u.id = c.user_id
WHERE c.user_id IS NOT NULL AND u.id IS NULL;

SELECT COUNT(*) AS orphan_engineer_links
FROM cliente_ingenieros ci
LEFT JOIN clientes c ON c.id = ci.cliente_id
LEFT JOIN users u ON u.id = ci.user_id
WHERE c.id IS NULL OR u.id IS NULL;

SELECT COUNT(*) AS user_roles_with_deleted_parents
FROM user_roles ur JOIN users u ON u.id = ur.user_id
JOIN roles r ON r.id = ur.role_id
WHERE u.deletedAt IS NOT NULL OR r.deletedAt IS NOT NULL;

SELECT COUNT(*) AS live_definitive_clients_without_live_owner
FROM clientes c LEFT JOIN users u ON u.id = c.user_id
WHERE c.deletedAt IS NULL AND c.tipo_registro = 'cliente'
  AND (u.id IS NULL OR u.deletedAt IS NOT NULL);

SELECT COUNT(*) AS users_with_multiple_live_definitive_clients
FROM (SELECT user_id FROM clientes
      WHERE user_id IS NOT NULL AND tipo_registro = 'cliente'
        AND deletedAt IS NULL
      GROUP BY user_id HAVING COUNT(*) > 1) d;

SELECT COUNT(*) AS prospective_creator_links_to_review
FROM clientes
WHERE tipo_registro = 'prospecto' AND user_id IS NOT NULL;
```

Estas consultas detectan anomalías estructurales/cardinalidad, no prueban titularidad. La revisión de propiedad y roles asociados debe hacerla un operador autorizado sin volcar PII al informe.

### Q4. Auditoría legacy y grants por capacidad

```sql
SELECT nombre, COUNT(*) AS permission_rows
FROM permissions
WHERE BINARY nombre IN ('AUDIT_READ', 'audit.view')
GROUP BY BINARY nombre, nombre;

SELECT p.nombre, COUNT(*) AS links, COUNT(DISTINCT rp.role_id) AS roles_linked
FROM permissions p
LEFT JOIN role_permissions rp ON rp.permission_id = p.id
WHERE BINARY p.nombre IN ('AUDIT_READ', 'audit.view')
GROUP BY p.id, p.nombre;
```

Antes de migrar, el operador necesita un mapeo interno por ID de permisos/roles y grants para reconciliación/rollback; se conserva en evidencia administrativa con acceso controlado, no en el informe público.

### Q5. Validaciones posteriores de metadatos/grants

Solo preparar/ejecutar cuando existan las nuevas tablas/columnas; no usar estas consultas contra el esquema actual sin comprobarlo.

```sql
SELECT COUNT(*) AS incomplete_or_incompatible_grants
FROM role_permissions rp
LEFT JOIN permission_scope_policies ps
  ON ps.permission_id = rp.permission_id
 AND ps.scope_policy_id = rp.scope_policy_id
WHERE rp.scope_policy_id IS NULL OR ps.permission_id IS NULL;

SELECT COUNT(*) AS invalid_reserved_role
FROM roles
WHERE BINARY codigo = 'SUPERADMIN'
  AND (deletedAt IS NOT NULL OR is_delegable <> 0);

SELECT COUNT(DISTINCT u.id) AS active_superadmins
FROM users u
JOIN user_roles ur ON ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id
WHERE u.deletedAt IS NULL AND r.deletedAt IS NULL
  AND BINARY r.codigo = 'SUPERADMIN';

SELECT COUNT(*) AS forbidden_superadmin_grants
FROM role_permissions rp
JOIN roles r ON r.id = rp.role_id
WHERE BINARY r.codigo = 'SUPERADMIN';
```

El último diagnóstico verifica que SA no dependa de grants individuales; si un rol preexistente mapeado como SA tenía grants, preservarlos hasta decisión explícita de conciliación, sin borrarlos automáticamente. Ninguna de estas consultas es el algoritmo transaccional de protección del último SA; ese requiere locks y revalidación de sección 14.

## 16. Plan de migraciones independientes

Los identificadores M0–M9 son pasos de diseño, **no nombres de archivos creados ni comandos ejecutados**. En la implementación posterior, separar cambios de DDL de DML transaccional, usar .cjs/module.exports, nombres únicos y registro SequelizeMeta. No editar migraciones históricas.

Para cada paso se documentan objetivo/tablas, estructura/datos, precondiciones/diagnóstico, inconsistencias/dependencias, riesgo/rollback y aceptación. Si un paso queda a mitad de DDL, inspeccionar el estado y reanudar por precondiciones, no repetir ciegamente ni deshabilitar FK.

### M0 — Preflight y línea base de recuperación

**Objetivo/tablas:** inventariar núcleo RBAC, relaciones comerciales e historia de migraciones. **DDL/DML:** ninguno. **Precondiciones/diagnóstico:** instancia de desarrollo identificada, Q1–Q4 y copia de recuperación verificada para el futuro despliegue. Registrar mapeo por ID, sin PII en entrega. **Inconsistencias/dependencias:** cualquier huérfano/duplicado/collation incompatible produce un plan de reparación específico; no continuar con constraints.

**Riesgo/rollback:** consultas grandes requieren planificación; sin datos modificados no hay down. La copia y ensayo se harán en etapa posterior autorizada. **Aceptación:** motor/versión/tipos/índices/FK y divergencias frente a migraciones conocidos; clasificación nueva/existente inequívoca.

### M1 — Base RBAC para instalación nueva; comprobación en actualización

**Objetivo/tablas:** garantizar users, roles, permissions, user_roles y role_permissions antes de migraciones que las presuponen. **DDL:** para base nueva, línea base explícita y revisada con tablas/PK del modelo existente; para actualización, comprobar y no recrear. **DML:** ninguno de permisos/grants ni promoción de usuarios. **Precondiciones/diagnóstico:** M0 y orden completo de migraciones históricas validado; Q1.

**Dependencias/inconsistencias:** las migraciones históricas agregan timestamps a users/clientes y la de auditoría presupone RBAC. La instalación nueva necesita una línea base de esquema compatible con ese punto de la historia, o una línea base consolidada con marcado explícito de migraciones ya incorporadas tras comparación completa. Esta decisión de empaquetado está pendiente; no ejecutar toda la historia sobre tablas generadas desde modelos actuales porque duplicaría columnas. El diseño del núcleo no certifica la reconstrucción de todos los módulos del CRM.

**Riesgo/rollback:** creación de tabla puede quedar confirmada; down solo sobre tablas vacías creadas por ese paso y sin referencias, nunca drop de tablas detectadas previamente. **Aceptación:** arranque de una base de ensayo vacía reproducible, sin sync y sin colisiones con migraciones existentes. Hasta aprobar/probar esa línea base, el recorrido nuevo no se declara listo para ejecución.

### M2 — Expansión y codificación de roles

**Objetivo/tablas:** roles. **DDL:** codigo nullable e is_delegable false; crear UNIQUE de codigo solo después de diagnóstico de los datos que vaya a proteger. **DML:** mapeo revisado por ID, códigos CUSTOM_ para otros y creación/localización del rol SUPERADMIN vacío, sin asignación. **Precondiciones/diagnóstico:** M0/M1; nombres/códigos eliminados y vigentes, relaciones completas; Q1/Q2 y diagnóstico nuevo de codigo.

**Inconsistencias/dependencias:** múltiples candidatos reservados o tombstone privilegiado requieren resolución explícita; preservar IDs/enlaces. **Riesgo/rollback:** lector antiguo no usa columnas nuevas, pero escritores antiguos pueden crear codigo NULL; mantener expansión y no activar nuevo evaluador. Conservar mapeo/códigos en rollback; retirar columnas solo antes de su uso y con evidencia. **Aceptación:** códigos exactos únicos, sin promoción implícita, todos los roles mapeados y SA no delegable.

### M3 — Registro de políticas, compatibilidades y recibos

**Objetivo/tablas:** nuevas scope_policies, permission_scope_policies, authorization_initializations; role_permissions. **DDL:** crear tablas/PK/UQ/FK de las nuevas tablas cuando sus padres sean válidos; agregar scope_policy_id nullable sin default. La FK compuesta del grant se difiere hasta backfill. **DML:** catálogo cerrado de políticas conocidas; compatibilidades se completan con permisos de M4. No grants a roles.

**Precondiciones/diagnóstico:** M1/M2, tipos compatibles y evaluadores de dominio revisados. Q1 y ausencia de nombres de tabla/constraint conflictivos. **Inconsistencias:** tabla existente con distinta estructura no se acepta solo por tener el mismo nombre. **Riesgo/rollback:** expansión aditiva; solo retirar estructuras vacías/no consumidas y creadas por el paso; conservar si hay uso. **Aceptación:** códigos técnicos únicos, todas las políticas propuestas tienen semántica/evaluador definido, ningún SQL/JSON ejecutable.

### M4 — Conciliación del catálogo y auditoría legacy

**Objetivo/tablas:** permissions, role_permissions, permission_scope_policies, auditoría existente. **DDL:** ninguno durante la transacción de datos; diferir UNIQUE/collation a M7 si quedan conflictos. **DML:** reconciliación de sección 13, registro idempotente de los 174 canónicos y compatibilidades conocidas. No aplicar grants iniciales como efecto del catálogo.

**Precondiciones/diagnóstico:** M3, Q2/Q4, lectores/escritores compatibles instalados o pausados; plan de mapeos y recuperación. **Inconsistencias/dependencias:** duplicates/custom scopes no representables bloquean; no reemplazar por Administradores fijos ni perder roles personalizados. **Riesgo/rollback:** mapeos de ID y revocaciones posteriores hacen peligroso un down genérico; rollback DML inmediato, después recuperación coordinada de sección 13. **Aceptación:** 174 nombres canónicos únicos en manifiesto, continuidad/revocación de auditoría, preservación de personalizados y legacy no activo independiente.

### M5 — Backfill de grants y conciliación comercial

**Objetivo/tablas:** role_permissions, clientes, cliente_ingenieros y auditoría. **DDL:** ninguno. **DML:** asignar políticas a grants existentes mediante plan explícito; conciliar duplicados/huérfanos solo según decisión autorizada. No backfill de propiedad comercial por coincidencia de IDs, email o creador. **Precondiciones/diagnóstico:** M4; Q2/Q3/Q5, versión del manifiesto y mapeo por grant revisados.

**Inconsistencias/dependencias:** grants personalizados desconocidos quedan pendientes, no GLOBAL. No retirar enlaces para hacer pasar NOT NULL. Cambios de Clientes.user_id/titularidad deben ser inequívocos, con autorización y auditoría; de lo contrario bloquean esos registros/cutover. **Riesgo/rollback:** DML en lotes transaccionales, con procedencia y reanudación verificable; revertir solo cambios propios que no hayan recibido modificaciones posteriores. **Aceptación:** ningún grant válido perdido, políticas completas/compatibles y relaciones comerciales inequívocas para el portal; ingenieros/historia conservados.

### M6 — Grants iniciales de aplicación única o adopción

**Objetivo/tablas:** roles, role_permissions, authorization_initializations y auditoría. **DDL:** ninguno. **DML:** instalación nueva aplica una vez las asignaciones aprobadas implementables; actualización marca adopción sin reseed automático, y solo aplica un plan adicional explícitamente autorizado. is_delegable sigue false hasta decisión SA independiente.

**Precondiciones/diagnóstico:** M4/M5, manifiesto generado de 3.29, precondición nueva/existente y ausencia/presencia de recibo confirmada bajo lock. **Inconsistencias/dependencias:** F, No y positivos PC pendientes no producen grants; no se asigna a usuarios un rol por defecto. **Riesgo/rollback:** recibo y grants se confirman juntos; si hubo administración posterior, no reponer/revocar automáticamente desde línea base ni borrar recibo para reejecutar. **Aceptación:** repetición/concurrencia no cambian grants ni restauran revocaciones; personalizados intactos y auditoría explicativa.

### M7 — Constraints e índices físicos

**Objetivo/tablas:** núcleo RBAC, clientes y cliente_ingenieros. **DDL:** UQ/collation técnicas, PK explícitas si faltan, FK RESTRICT de 5.4 e índices necesarios. Cada operación DDL se verifica por separado; retirar redundancias solo tras probar equivalencia y dependencias. **DML:** ninguno implícito de reparación. **Precondiciones/diagnóstico:** M5/M6, Q1–Q5 sin inconsistencias, tipos/engine revisados y escritores bajo control.

**Inconsistencias:** no convertir NULL, truncar nombres o borrar huérfanos durante addConstraint. **Riesgo/rollback:** locks/coste de rebuild/espacio, commits implícitos; ensayar por versión con ventana adecuada. Down quita solo constraints/índices creados por el paso, preservando PK/índices previos y datos; no deshabilitar foreign_key_checks. **Aceptación:** definiciones reales iguales al diccionario, referencias válidas y rechazo de duplicados/huérfanos en pruebas posteriores autorizadas.

### M8 — Contracción de nulabilidad y bootstrap controlado

**Objetivo/tablas:** roles.codigo, role_permissions.scope_policy_id y user_roles. **DDL:** NOT NULL sin fallback, solo cuando todos los escritores generan datos válidos. **DML:** bootstrap del primer SA por operación administrativa separada y explícita, no por migración que elige usuario. **Precondiciones/diagnóstico:** M2–M7, código compatible/evaluadores/protocolo de locks listos, Q5 y pruebas aprobadas; usuario bootstrap identificado en el despliegue, no aquí.

**Inconsistencias/dependencias:** cualquier NULL o writer legado bloquea NOT NULL. El bootstrap no activa el nuevo sistema por sí solo. **Riesgo/rollback:** volver a nullable puede facilitar compatibilidad estructural, pero no autoriza volver a escritores defectuosos; no eliminar al primer SA como down automático. **Aceptación:** roles/grants completos; al menos un SA activo auditado y repetición idempotente; ningún endpoint nuevo habilitado accidentalmente.

### M9 — Retiro de alias y restos de compatibilidad

**Objetivo/tablas:** referencias legacy de auditoría, metadata técnica y aplicación compatible. **DDL:** ninguno necesario; no eliminar tablas/filas históricas por defecto. **DML:** solo limpieza autorizada y demostrada de referencias sin uso; nunca grants por sincronización. **Precondiciones/diagnóstico:** cutover completo de sección 17, Q4, sin escritores/consumidores legacy y recuperación ensayada.

**Inconsistencias:** si subsisten referencias legítimas, conservar compatibilidad y posponer el retiro. **Riesgo/rollback:** retirar alias puede romper componentes antiguos; volver a versión compatible y mantener mapeos. **Aceptación:** audit.view funciona con revocaciones, IDs históricos trazables y no se recrea AUDIT_READ. La etapa 3.1 termina antes de ejecutar cualquiera de estos pasos.

## 17. Despliegue compatible, DDL y recuperación

### 17.1. Límites transaccionales

En MySQL/MariaDB operaciones como ALTER/CREATE TABLE/CREATE INDEX pueden confirmar implícitamente; envolverlas en sequelize.transaction no garantiza revertir toda la migración. Separar preparación DDL, backfill DML, constraints y activación. No prometer atomicidad de un conjunto de cambios estructurales aunque una versión ofrezca DDL atómico por sentencia. Referencias: [MySQL, implicit commit](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html) y [MariaDB, sentencias con commit implícito](https://mariadb.com/docs/server/reference/sql-statements/transactions/sql-statements-that-cause-an-implicit-commit).

La CLI registra migraciones en SequelizeMeta, pero un fallo después de un DDL puede dejar el cambio aplicado sin el recibo esperado. Cada up futuro deberá inspeccionar definiciones, reconocer únicamente su estado parcial conocido y detenerse ante una estructura distinta; “tabla existe” no prueba éxito. Un down destructivo no es la estrategia principal de recuperación.

### 17.2. Secuencia de despliegue

1. Confirmar instancia, respaldo recuperable y M0; detener cambios administrativos incompatibles durante conciliación.
2. Expandir esquema sin activar el nuevo enforcement. La nulabilidad temporal admite convivencia estructural; no se usa como concesión. Mantener los controles actuales hasta que exista reemplazo completo y probado.
3. Instalar versiones compatibles de lectores/escritores, alias de auditoría y protocolo de locks. Las escrituras de grants deben aportar políticas; las de roles, codigo. Detener escritores antiguos antes del backfill final. No arrancar una versión antigua contra tablas nuevas faltantes esperando que sync cree un esquema correcto.
4. Conciliar catálogo, grants e identidad comercial; generar y revisar planes de diferencia. Validación en modo observación solo compara decisiones, sin conceder por una OR entre controles viejos/nuevos.
5. Completar constraints, NOT NULL y bootstrap explícito; validar endpoints, políticas y frontend de la unidad de despliegue.
6. Activar únicamente una unidad de autorización completa cuya cobertura y dependencias estén probadas. Si se despliega por bloques, cada bloque debe sustituir integralmente sus controles/alcances y rutas auxiliares; no activar solo el middleware o solo el menú. Bloques pendientes mantienen el sistema previo, sin una vía que elija el resultado más permisivo.
7. Comprobar revocación en siguiente solicitud, aislamiento y monitoreo; retirar compatibilidad/alias cuando los criterios M9 se cumplan.

Compatibilidad estructural no equivale a seguridad del sistema antiguo: las brechas auditadas siguen presentes hasta su implementación autorizada. Las correcciones de creación pública/archivos/cron y contratos defectuosos son dependencias del futuro cutover, no se realizan en etapa 3.1.

### 17.3. Comandos futuros y configuración verificada

La inspección estática confirmó el script npm db:migrate, .sequelizerc, config.cjs y soporte .cjs de la CLI instalada. Para una futura ejecución revisada, la forma prevista es npm run db:migrate -- --env development --to <archivo-aprobado.cjs>, desde la raíz backend, con variables verificadas de la instancia de desarrollo. Es una referencia de sintaxis, no un comando listo para ejecutar ni autorización en esta etapa. No pasar credenciales o URL con contraseña en línea de comandos.

--env development selecciona el bloque de configuración, **no protege de usar una base de producción**, porque ambos bloques leen DB_*. Verificar destino fuera de logs sensibles. No recomendar db:migrate:undo:all, db:seed:all ni sync como recuperación. Validar el comportamiento con una copia de desarrollo antes de comandos reales; no se ejecutó ni siquiera db:migrate:status. La [documentación oficial de migraciones Sequelize v6](https://sequelize.org/docs/v6/other-topics/migrations/) explica el ciclo up/down y la metadata, que aquí se complementa con las precondiciones de seguridad del proyecto.

### 17.4. Rollback por fase

| Fase/fallo | Recuperación propuesta |
|---|---|
| Antes de DML y sin consumidores nuevos | Detener; inspeccionar DDL confirmado, conservar expansión aditiva y volver a versión compatible. Retirar solo objetos nuevos vacíos cuya retirada esté probada. |
| Backfill/catálogo antes de commit | Rollback del lote DML. El DDL previo permanece y se verifica. Reintentar con plan/mapeo idéntico y precondiciones. |
| Fallo tras commit de catálogo/grants | Recuperación hacia adelante preferida; comparar cambios posteriores, recibos y auditoría. No ejecutar seed para “reponer lo que falta”. |
| Después de nuevas revocaciones/roles personalizados | No restaurar un snapshot antiguo de grants. Aplicar compensación selectiva autorizada o conservar versión compatible mientras se concilia. |
| Después de activar RBAC | Volver únicamente a una versión que respete grants, políticas, alias y revocaciones actuales. Si el único rollback disponible reabre accesos o ignora scopes, suspender las operaciones afectadas y reparar; no degradar automáticamente al control por nombre/JWT. |
| DDL incompatible o restauración total | Procedimiento de recuperación ensayado, con evaluación de escrituras posteriores y ventana de parada. No afirmar reversibilidad sin pérdida ni usar drop/recreate sobre datos en uso. |

## 18. Pruebas previstas, no ejecutadas sobre base

Los casos siguientes forman el plan de aceptación de etapas posteriores. Requieren una instancia de desarrollo autorizada y fixtures sintéticos; no se crearon tests ni se ejecutaron escrituras en esta etapa.

| Caso | Verificación esperada |
|---|---|
| PK/UQ | Rechazar pares duplicados, codigo repetido incluso en rol eliminado y nombre técnico duplicado. Conservar IDs existentes y no crear id artificial en puentes. |
| FK | Rechazar padres inexistentes y borrados físicos referenciados; permitir clientes.user_id NULL legítimo; confirmar ausencia de cascadas destructivas nuevas. |
| Paranoid | Rol/usuario eliminado no concede; cliente eliminado no integra V/P aunque los enlaces permanezcan. No confundir vigencia con existencia física. |
| Políticas | Rechazar permiso/política incompatible por backend y FK; fila de política desconocida no ejecuta reglas. No usar NULL/GLOBAL como fallback. |
| Restricciones | GLOBAL no salta AND de campos, cerrado/reapertura, costos/proveedores, reservas, estados ni SA-only. |
| Multirrol obligatorio | clientes.view GLOBAL + clientes.update LINKED_CLIENTS permite leer ajeno y deniega editarlo; mismo caso con un campo sensible AND. |
| Unión del mismo permiso | Dos grants completos del mismo permiso permiten la unión legítima, conservando procedencia. No prestar scopes entre permisos ni mezclar restricciones de ramas OR. |
| Remitos | Normal de cliente V o interno propio sí; normal propio de cliente ajeno e interno ajeno no. I no confirma/cancela/borra/reemplaza foto. Adjuntos heredan alcance/estado. |
| Alertas/notas | Emitidas/recibidas según identidad verificada; I/C solo marca de lectura de recibida; datos ambiguos denegados. Notas I V, sin update/delete; C sin notas. |
| Precios/facturación | Ítems solo listas de clientes V; no relaciones de clientes ajenos que compartan lista. I consulta autorizada sin emitir/reservar; C solo lista/descuentos propios ratificados. |
| Archivos/reportes | Padre e hijo coinciden; finalizados para C; PDF/imagen/export/URL directa conserva permisos y alcance. Agregados no revelan datos fuera del conjunto. |
| Conversión | Fallo en cualquier paso revierte cuenta/rol/vínculo/tipo/invitaciones; conserva ingenieros; no vincula creador ambiguo; ninguna comunicación antes de commit. Conversión concurrente no duplica cuentas/enlaces. |
| Borrado de cliente | Mantiene Users/UserRoles y vínculo histórico; portal pierde datos del eliminado; no afecta otros clientes legítimos ni roles. Restauración requiere autorización. |
| Bootstrap | ID exacto y vigente, no promociones masivas, repetición no duplica; usuario eliminado/ambiguo y bootstrap posterior no autorizado rechazados. Sin contraseña pública/predeterminada. |
| Último SA | Dos revocaciones/bajas simultáneas de SA distintos dejan al menos uno activo. Repetir con set de roles, baja física/lógica y restauración; rollback coherente y lock compartido. |
| Delegación | Flag true insuficiente; rechazar autoasignación, cuenta con cualquier rol SA, capacidades reservadas, scope excedido y resultado multirrol no cubierto. |
| Concurrencia de delegación | Asignación común concurrente con ampliación de grants/is_delegable no valida una versión obsoleta. Deadlocks se recuperan sin doble efecto. |
| Catálogo idempotente | Dos ejecuciones conservan IDs/descripciones administradas/personalizados; 174 canónicos; no grants por creación de permiso ni endpoint por fila F. |
| Grants idempotentes | Repetir tras revocación SA no restaura grant. Dos inicializadores concurrentes generan un recibo/resultado. F/PC pendientes quedan omitidos. |
| Adopción existente | No reemplaza grants por línea base; mantiene personalizados y muestra diferencias. Desconocidos bloquean contract sin default permisivo. |
| AUDIT_READ | Solo antiguo, solo nuevo, ambos, ninguno, duplicados y roles personalizados; conserva autorizaciones y IDs posibles; revocar no recupera por alias. |
| Rollback/DDL | Fallo entre sentencias DDL es detectado/reanudable; rollback de DML no pretende revertir DDL. Recuperación respeta revocaciones posteriores y metadata. |
| Siguiente solicitud | Revocación/asignación/vínculos confirmados afectan la siguiente petición, aun con JWT viejo y varias instancias. Sin réplica atrasada ni caché TTL permisiva. |
| Frontend/dependencias | Menús/rutas/acciones multirrol, 401/403, auxiliares mínimos, cargas desacopladas, lectura de autorizaciones con límites; no conceder listado usuarios para un selector. |

No se escriben tests que solo reflejen la forma del diccionario: las futuras pruebas deben comprobar decisiones observables, preservación de datos y concurrencia real.

## 19. Decisiones pendientes de aprobación

| Pendiente | Propuesta/criterio entretanto |
|---|---|
| Modelo físico y alcance por grant | Aprobar C, una política por par, registro de compatibilidad y recibo de inicialización. Sin implementación hasta aprobación. |
| Vocabulario de políticas | Aprobar códigos/evaluadores compuestos y traducción determinista G/V/P/S por dominio; no reglas arbitrarias. |
| Restricciones y alertas | Concretar allowlists de clientes/perfil, marca de lectura, finalización/publicabilidad de archivos e identidad de destinatarios ambiguos. La ratificación R-7 no elimina esa verificación técnica ni autoriza edición de contenido. |
| Códigos de roles y mapeo | Revisar IDs reales, candidatos reservados, tombstones y personalizados. No usar nombres visibles para promociones ni fusionar roles por nombre. |
| Delegación | Aprobar flag + cobertura por permiso/política/resultado + protocolo de locks; decidir roles comunes iniciales delegables expresamente. Default false. |
| Edición de alcance en UI | Propuesta funcional adicional pendiente; de momento lectura/políticas administradas por provisión controlada. |
| Conversión y titularidad | DF-CONVERSION atómica ya aprobada; concretar prueba de titularidad y activación segura de cuentas previas/nuevas, y reparar legado sin inferencias. |
| Conservación/restauración comercial | DF-BORRADO separada ya aprobada; aprobar mantenimiento del vínculo histórico, precondiciones de restauración y límites de purga. Sin nuevo endpoint concedido. |
| Instancia y esquema físico | Confirmar desarrollo autorizado, versión/motor/tipos/collations/FK/datos mediante Q1–Q5 antes de DDL. |
| Instalación nueva | Elegir y ensayar línea base compatible con las migraciones históricas; no afirmar que db:migrate sobre vacío ya funciona. |
| Actualización existente | Aprobar plan de adopción, clasificación de scopes/custom grants y mapeos AUDIT_READ; no aplicar baseline automática. |
| Bootstrap/recuperación | Aprobar operación de operador y protocolo; seleccionar usuario solo al ejecutar una etapa futura autorizada. No se propone una persona en esta entrega. |
| PC-3/PC-4/PC-AUX | Continúan pendientes; no se ratifican por proximidad a los bloques 5–7. |
| Contratos y rollout | Resolver futuros contratos/defectos de administración, archivos/cron y dependencias frontend antes de activar los bloques afectados. |

Estos pendientes son propuestas técnicas o precisiones operativas, no reapertura de decisiones funcionales ya ratificadas.

## 20. Criterios de aceptación del diseño y entrega

Para aprobar el modelo: cada grant conserva permiso/política/origen; la estructura soporta roles personalizados sin lógica por nombre en controladores; no hay máximo alcance por usuario; el caso lectura global/edición vinculada y los AND/OR tienen solución explícita; las restricciones no son expresiones editables.

Para autorizar implementación posterior: esquema de desarrollo diagnosticado, mapeos por ID y plan de adopción aprobados, constraints compatibles con historial/paranoid, bootstrap/último SA/delegación revisados con protocolo común, recorrido nuevo y rollback ensayables, y catálogo/grants/activación diferenciados. No se aceptará un seeder que reponga revocaciones ni una migración que borre datos para hacer pasar constraints.

Comprobaciones documentales de esta etapa: unicidad de 174 IDs en 3.29; conservación de asignaciones, endpoints, estados y restricciones al ratificar las 52 filas cuyo origen era PC-5/6/7; separación de PC-3/4/AUX; diagramas/diccionarios coherentes; referencia única al catálogo; ausencia de código/migraciones ejecutables y comprobación de archivos del workspace para limitar cambios a los tres autorizados.

**Entrega:** authorization-data-model.md creado; authorization-design.md y authorization-functional-decisions.md actualizados exclusivamente por ratificaciones. Las auditorías y el código fuente se conservan. No se consultó ni modificó base de datos, no se ejecutaron migraciones/seeders ni se inició etapa 3.2. Se espera aprobación del modelo técnico.
