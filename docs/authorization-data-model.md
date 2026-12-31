# Modelo simplificado RBAC y preparación de migraciones

**Proyecto:** Don Asdrúbal CRM

**Actualización:** 2026-12-30

**Estado:** etapa 2.3.C ejecutada y verificada en desarrollo: integridad física incorporada, datos conservados y arranque sin sync. Catálogo, concesiones y autorización actual preservados; sin bootstrap, evaluadores ni enforcement general nuevo.

**Catálogo y asignaciones iniciales:** [authorization-design.md, sección 3.29](authorization-design.md#329-catálogo-normalizado-de-permisos).

**Decisiones funcionales:** [authorization-functional-decisions.md](authorization-functional-decisions.md).

## 1. Alcance y cambio aprobado

Se sustituye la recomendación C del 2026-12-22 por **B simplificada**: conservar las cinco tablas RBAC, agregar roles.codigo y role_permissions.scope_code, y validar las políticas mediante un registro central del backend. No se agregan tablas de políticas, recibos de inicialización, indicadores de delegación ni un motor genérico de reglas.

Se mantienen las ratificaciones DF-CONVERSION, DF-BORRADO y R-5/6/7, los No, campos, estados y restricciones de 3.29; PC-3/PC-4/PC-AUX no se ratifican. Superadmin puede configurar alcances compatibles; esa facultad queda aprobada por esta simplificación, sin permitir crear reglas ejecutables desde UI.

Esta actualización utiliza las auditorías originales y los modelos/configuración/migraciones existentes. Solo se verificaron los elementos necesarios para M0, los escritores que afectan a las columnas nuevas y la compatibilidad de SequelizeMeta. No se realizó una nueva auditoría general. Las auditorías permanecen inalteradas.

La simplificación y M0 previos fueron documentales. En etapa 2.1 se modificaron solo Roles y RolePermissions, se añadió una migración aditiva y sus pruebas, y se actualizó este documento. No se reparan registros, crean usuarios, clasifican políticas ni asignan roles. La sección 2 describe la instantánea anterior al DDL; la sección 15 registra el estado real posterior.

## 2. M0: diagnóstico físico verificado

### 2.1. Autorización, método y límites

El usuario confirmó expresamente que la conexión DB_* de donasdrubal_BE/.env corresponde a desarrollo y autorizó solo lectura. Esa confirmación, no el host loopback ni --env development, permitió conectarse.

El 2026-12-28 se consultó mediante mysql2/promise aislado, sin importar modelos, server.js o scripts de inicialización. Se verificó que no hubiera variables DB_* del proceso sustituyendo el .env confirmado. Se usaron consultas SELECT de metadatos, catálogos RBAC y conteos, dentro de transacciones START TRANSACTION READ ONLY cerradas con ROLLBACK. No se seleccionaron datos personales ni valores de credenciales; tampoco se ejecutó la CLI, que puede sincronizar su tabla de metadata al consultar su estado.

Resultados de desarrollo, no de producción; describen el momento de M0 y deben revalidarse antes de migrar. Las lecturas de conteos se hicieron en varias transacciones cortas, sin bloquear escrituras de otras sesiones; no se afirma una instantánea global de todo el CRM.

| Verificación | Resultado |
|---|---|
| Motor/versión | MySQL Community Server 8.0.30; tablas inspeccionadas InnoDB. |
| Charset/collation | Tablas RBAC, clientes y cliente_ingenieros: utf8mb3_general_ci. Tabla de metadata: utf8mb3_unicode_ci. |
| Tipos de IDs | INT signed; PK simples autoincrementales en users/roles/permissions/clientes. |
| Configuración del servidor | lower_case_table_names=1; foreign_key_checks=1; modo estricto y ONLY_FULL_GROUP_BY activos. |
| Nuevas columnas | No existen roles.codigo ni role_permissions.scope_code. |
| Unicidad | No hay UNIQUE de permissions.nombre ni roles.nombre. No hay duplicados de esos nombres en los datos actuales. |
| Puentes RBAC | user_roles y role_permissions tienen PK compuesta y un UNIQUE adicional con las mismas columnas/orden. No tienen FK. |
| Relaciones comerciales | clientes.user_id admite NULL, sin UNIQUE/FK/índice propio. cliente_ingenieros tiene UNIQUE(cliente_id,user_id), pero **no una constraint PRIMARY KEY**; es_principal admite NULL y su default es 0. |
| Metadata | SequelizeMeta se materializa como sequelizemeta; name VARCHAR(255) NN, PK y UNIQUE redundante. 23 registros, coincidentes con los 23 archivos .cjs actuales; ninguno pendiente o sin archivo correspondiente. |
| Historia RBAC | Las migraciones aplicadas no crean el núcleo RBAC; la de auditoría presupone sus tablas y carga AUDIT_READ. La coincidencia de metadata no equivale a una línea base reproducible sobre una base vacía. |

No se usaron TABLE_ROWS de INFORMATION_SCHEMA como conteo exacto: las estadísticas InnoDB pueden diferir de COUNT(*). COLUMN_KEY tampoco se tomó como prueba de PRIMARY KEY; se contrastó con TABLE_CONSTRAINTS/STATISTICS, especialmente en cliente_ingenieros.

### 2.2. Estructura actual contrastada con modelos

VARCHAR/INT/DATETIME son los tipos físicos observados. NN = NOT NULL; N = nullable; AI = autoincremental.

| Tabla | Columnas físicas relevantes | Correspondencia y diferencia con Sequelize |
|---|---|---|
| users | id INT PK AI; nombre/email/telefono/password VARCHAR(255) NN; salt VARCHAR(255) N; createdAt/updatedAt DATETIME NN default CURRENT_TIMESTAMP; deletedAt DATETIME N | Modelo compatible con estructura general; timestamps:true, paranoid:true; no activo. Defaults de timestamps existen físicamente sin estar expresados en los atributos del modelo. No se leyó contenido de credenciales. |
| roles | id INT PK AI; nombre VARCHAR(100) NN; descripcion VARCHAR(255) N; createdAt/updatedAt DATETIME NN; deletedAt DATETIME N | timestamps:true y paranoid:true coinciden. Falta codigo; nombre no es identificador técnico estable ni único. |
| permissions | id INT PK AI; nombre VARCHAR(100) NN; descripcion VARCHAR(255) N; createdAt/updatedAt DATETIME NN | timestamps:true, sin paranoid. Falta UNIQUE(nombre) tanto en modelo como en esquema. |
| user_roles | user_id INT NN; role_id INT NN; PK(user_id,role_id) | PK declarada en modelo; UNIQUE adicional físico redundante y ausencia de FK. timestamps:false. |
| role_permissions | role_id INT NN; permission_id INT NN; PK(role_id,permission_id) | El archivo del modelo no declara PK/UNIQUE, aunque la base sí tiene PK y UNIQUE redundante. Declarar ambas primaryKey:true en la futura implementación; timestamps:false, no id artificial. |
| clientes | id INT PK AI; user_id INT N; tipo_registro ENUM(prospecto,cliente) NN default prospecto; deletedAt DATETIME N | Relación de propietario comercial sin unicidad; Users.hasOne no garantiza uno a uno. No agregar UNIQUE(user_id) por suposición. |
| cliente_ingenieros | cliente_id/user_id INT NN; es_principal TINYINT(1) N default 0; UNIQUE(cliente_id,user_id) | Sin PK explícita en modelo ni constraint física. Hay que conservar unicidad y decidir su declaración explícita al implementar; sin FK. No hay es_principal NULL actualmente. |

Las asociaciones Users↔Roles y Roles↔Permissions usan constraints:false; Clientes↔Users y el puente de ingenieros también. La asociación belongsToMany puede modificar la metadata de los modelos al cargarse; no sustituye la declaración explícita de las claves ni las migraciones físicas.

### 2.3. Roles, permisos y asignaciones actuales

| ID de rol existente | Nombre actual | Código a incorporar | Enlaces UserRoles | Usuarios existentes enlazados |
|---:|---|---|---:|---:|
| 1 | Administrador | ADMINISTRADOR | 8 | 8 |
| 2 | Ingeniero | INGENIERO | 10 | 10 |
| 3 | Cliente | CLIENTE | 136 | 135 |

Estos IDs son el **mapeo de la instancia inspeccionada**, no constantes privilegiadas del backend. Se preservan IDs y enlaces válidos. No existe rol Superadmin; se preparará su identidad técnica en una migración futura sin asignarlo a ninguna cuenta ni implementar bootstrap. Su ID se resolverá por codigo, nunca se presupone 4.

Hay 153 usuarios existentes/vigentes, 154 enlaces UserRoles y ningún usuario vigente sin rol válido. El enlace faltante de Cliente explica que no se deban describir los 154 enlaces como 154 usuarios reales. Hay 136 clientes y 270 vínculos cliente_ingenieros.

Permissions contiene una fila: ID 1, AUDIT_READ. RolePermissions contiene (role_id=1,permission_id=1). No existe audit.view ni otro permiso personalizado en esta instantánea. Propuesta concreta: conservar permission ID 1 al convertir su nombre a audit.view y clasificar esa concesión como GLOBAL, conforme a la fila aprobada para Administrador. Registrar los otros 173 canónicos más adelante, sin interpretar que ahora hay 174 permisos cargados.

### 2.4. Inconsistencias y bloqueos reales

| Diagnóstico | Resultado | Consecuencia antes de migrar |
|---|---:|---|
| Pares duplicados UserRoles / RolePermissions / ClienteIngenieros | 0 / 0 / 0 | Conservar PK/UQ; no deduplicar datos inexistentes. |
| Nombres de permiso duplicados exactos/normalizados, nombres de rol repetidos o identificadores vacíos/con espacios de borde | 0 | UNIQUE(nombre) viable sobre los datos actuales; revalidar bajo ventana controlada. |
| UserRoles sin usuario padre | **1**, asociado al rol Cliente | Bloquea FK user_roles→users. Requiere decisión de saneamiento con evidencia; no eliminar enlace ni inventar usuario automáticamente. |
| ClienteIngenieros sin cliente padre | **6 enlaces hacia 3 IDs de cliente inexistentes** | Bloquea FK cliente_ingenieros→clientes. No reasignar por coincidencias ni crear clientes para satisfacer la FK. |
| UserRoles sin rol / RolePermissions sin rol o permiso | 0 / 0 | No hay reparación necesaria de esos padres en M0. |
| ClienteIngenieros sin usuario / clientes.user_id sin usuario | 0 / 0 | No hay huérfanos en esas referencias. |
| Enlaces RBAC con padres borrados lógicamente | 0 | No implica garantía futura; evaluar deletedAt en autorización. |
| Clientes definitivos vigentes sin propietario vigente / varias cuentas comerciales vigentes para el mismo user_id | 0 / 0 | Cardinalidad observada compatible con uno a uno hoy, pero no impone esa regla al modelo futuro. |
| Prospectos con user_id de creador / es_principal NULL | 0 / 0 | No hace falta reparar estos casos ahora; mantener controles para entradas futuras. |
| Cliente definitivo con propietario sin rol Cliente | 1, propietario con rol Administrador | Revisar titularidad/intención comercial antes de provisionar o habilitar portal; no asignar Cliente ni reasociar cuenta automáticamente. No es huérfano ni bloquea por sí solo una FK. |
| Vínculos ClienteIngenieros a usuarios sin rol Ingeniero | 65, todos de Administradores; otros 205 vínculos son de Ingenieros | La relación no concede permisos por sí sola. No declararlos inválidos por el nombre del rol ni convertir Administradores en Ingenieros; conservarlos y aplicar concesiones/alcance vigentes. |

Los IDs de usuario/cliente de las anomalías no se publican aquí. El responsable de datos deberá revisar los registros internamente y aprobar su restauración desde evidencia legítima o retirada de relaciones inválidas, según corresponda. Esta tarea no autoriza ejecutar ninguna opción.

Se identificaron 21 FK entrantes/salientes del conjunto ampliado; ninguna en los puentes RBAC ni en las relaciones de cliente descritas. Existen cascadas ajenas a RBAC: alertas→users, alertas_servicios/descuentos/remitos→clientes; remitos tiene dos FK con igual columna destino. Se registran como contexto para evitar borrados físicos destructivos, sin ampliar esta tarea a una refactorización de esas tablas. La baja lógica de cliente debe preservar Users/UserRoles conforme a DF-BORRADO.

## 3. Modelo físico definitivo simplificado

### 3.1. Cinco tablas RBAC

| Tabla | Definición a conservar o incorporar |
|---|---|
| users | Conservar columnas, PK, timestamps y paranoid actuales. No agregar activo ni cambiar credenciales. Usuario vigente = deletedAt IS NULL. |
| roles | Conservar ID/nombre/descripcion/timestamps/paranoid. Agregar **codigo VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin**, temporalmente N, finalmente NN, UNIQUE completo y sin default. |
| permissions | Conservar estructura y collation utf8mb3_general_ci actuales; agregar UNIQUE(nombre). Nombre técnico canónico validado exactamente en backend e inmutable desde UI; no añadir otra columna identificadora. |
| user_roles | Conservar user_id/role_id INT NN y PK(user_id,role_id), sin id artificial ni timestamps. Agregar FK e índice inverso después del saneamiento. |
| role_permissions | Conservar role_id/permission_id INT NN y PK(role_id,permission_id). Agregar **scope_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin**, temporalmente N, finalmente NN, **sin default GLOBAL ni otro valor implícito**. Sin timestamps ni PK triple. |

Se conserva la collation de permissions.nombre para evitar una conversión innecesaria: la unicidad usa su comparación actual, insensible a caja. La API exige el identificador canónico exacto y rechaza variantes/espacios; no transforma nombres personalizados ni acepta colisiones por normalización. No agregar UNIQUE a roles.nombre: es etiqueta visible y codigo es la identidad estable.

Para codigo y scope_code se usa formato backend [A-Z][A-Z0-9_]{0,63}; cadenas vacías, espacios y códigos desconocidos no son válidos. La longitud 64 cubre todas las políticas de dominio justificadas. No usar ENUM ni duplicar la lista completa de compatibilidades en una tabla/CHECK SQL; la fuente de compatibilidad es el registro central backend.

### 3.2. Integridad e índices

FK propuestas, todas **ON DELETE RESTRICT / ON UPDATE RESTRICT**, sin cascadas:

- user_roles.user_id→users.id y role_id→roles.id.
- role_permissions.role_id→roles.id y permission_id→permissions.id.
- clientes.user_id→users.id, nullable, y cliente_ingenieros.cliente_id→clientes.id / user_id→users.id, como relaciones de alcance; diferir la FK del cliente de ingenieros hasta resolver sus seis huérfanos.

Índices nuevos mínimos: user_roles(role_id,user_id), role_permissions(permission_id,role_id), clientes(user_id,tipo_registro,deletedAt) y cliente_ingenieros(user_id,cliente_id). Las PK/UQ existentes ya cubren el orden inverso de sus propias columnas; evitar duplicados. No hace falta índice scope_code para autorizar por usuario→rol→permiso.

Eliminar los UNIQUE redundantes de user_roles y role_permissions es una limpieza opcional del mismo cambio de integridad, solo después de confirmar que las PK y ningún otro consumidor/FK los necesitan. No reconstruir PK existentes para “declararlas” en el modelo. Para cliente_ingenieros, la UNIQUE actual ya garantiza un par por vínculo: la eventual PK explícita es adecuación controlada del puente, no requisito para añadir la FK ni motivo para perder relaciones.

No almacenar FK para scope_code: existencia, implementación y compatibilidad de política se verifican en backend en cada lectura/escritura de autorización. NOT NULL por sí solo no certifica que una cadena sea autorizable. Los accesos deben denegar registros con política desconocida, incompatible, vacía o sin evaluador, incluso si un cambio SQL externo logró insertarlos.

Las FK validan existencia física, no deletedAt. No borrar roles/permisos con relaciones sin revocación explícita y auditada. La unicidad de codigo incluye roles eliminados; restaurar conserva identidad y exige revisar las autorizaciones que volverían a ser efectivas.

### 3.3. Diagramas de alcance limitado

Actual: relaciones lógicas verificadas; los dos puentes RBAC no tienen FK físicas.

```mermaid
erDiagram
    users ||--o{ user_roles : usuario_sin_FK
    roles ||--o{ user_roles : rol_sin_FK
    roles ||--o{ role_permissions : rol_sin_FK
    permissions ||--o{ role_permissions : permiso_sin_FK
    users o|--o{ clientes : user_id_sin_FK
    clientes ||--o{ cliente_ingenieros : cliente_sin_FK
    users ||--o{ cliente_ingenieros : ingeniero_sin_FK
```

Objetivo: las mismas cinco tablas RBAC; clientes y cliente_ingenieros son relaciones comerciales existentes.

```mermaid
erDiagram
    users ||--o{ user_roles : user_fk
    roles ||--o{ user_roles : role_fk
    roles ||--o{ role_permissions : role_fk
    permissions ||--o{ role_permissions : permission_fk
    users o|--o{ clientes : owner_fk
    clientes ||--o{ cliente_ingenieros : cliente_fk
    users ||--o{ cliente_ingenieros : user_fk
    roles {
        int id PK
        string codigo UK
        string nombre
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
        string scope_code
    }
```

### 3.4. Relaciones Sequelize futuras

Conservar belongsToMany Users↔Roles mediante UserRoles y Roles↔Permissions mediante RolePermissions con las claves foráneas explícitas. Declarar ambos primaryKey:true en cada puente. RolePermissions.belongsTo(Roles/Permissions) y hasMany inversos permiten consultar concesiones con procedencia; no existe asociación a un modelo de políticas.

Escribir/consultar RolePermissions por clave completa y validar scope_code centralmente; no usar findByPk(id) ni helpers setPermisos con solo IDs que omitan el alcance. La creación de FK corresponde a migraciones, no al sync del arranque. La posible adaptación hasOne→hasMany de clientes debe respetar el conjunto real de propietarios y revisar consumidores, sin forzar una nueva cardinalidad en esta tarea.

## 4. Códigos técnicos y mapeo

Mantener los IDs 1/2/3 con los códigos ADMINISTRADOR/INGENIERO/CLIENTE, respectivamente, previa revalidación del mapeo de M0 en la futura migración. Un nombre repetido o un entorno con otros IDs bloquea una aplicación ciega del plan; no usar LIKE, primer resultado o fallback numérico.

SUPERADMIN es reservado e independiente de nombre/ID. Preparar su fila sin usuarios, resolverla siempre por codigo y protegerla de cambio de código/borrado. **No implementar ni ejecutar bootstrap ni seleccionar una cuenta en esta tarea.** No convertir Administradores existentes en Superadmin.

Códigos personalizados: generarlos en backend con prefijo CUSTOM_ y un identificador aleatorio único dentro de 64 caracteres, en mayúsculas, con reintento de colisión. No derivar privilegios del nombre visible ni reutilizar códigos de roles eliminados. La edición administrativa normal no modifica codigo ni permissions.nombre; un cambio excepcional exige migración explícita y trazabilidad.

## 5. Registro central de Data Scoping

Un único registro backend, indexado por permiso y scope_code, define políticas admitidas, evaluador y restricciones obligatorias. Lo usan el resolvedor de permisos, las escrituras administrativas y los filtros de consultas/archivos. Los controladores declaran el permiso/contexto y llaman a esa lógica; no copian reglas por nombre de rol.

No se persisten SQL, expresiones, funciones ni JSON ejecutable. No se usan comparaciones dispersas de nombres de roles para resolver pertenencia. Desconocido/incompatible/no implementado equivale a denegación; ausencia de scope no supone GLOBAL.

| Código controlado | Semántica y evaluador obligatorio |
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

Se conservan códigos separados para alertas emitidas/recibidas porque “propio” en lectura no acredita derecho a escribir cualquier campo. OWN_RECORDS queda como primitiva solo para dominios declarados; no se asigna automáticamente a todo P. Los significados se versionan en backend; elegir una política existente es distinto de editar su evaluador.

Ejemplos de compatibilidad: clientes.update admite GLOBAL o LINKED_CLIENTS según concesión, nunca NOT_APPLICABLE; usuarios.self.update solo OWN_USER; remitos.view admite GLOBAL o LINKED_OR_OWN_INTERNAL_REMITOS; remitos.create usa GLOBAL/LINKED_CLIENTS; remitos.create_internal usa GLOBAL/OWN_INTERNAL_REMITOS; alertas.view usa GLOBAL/OWN_ALERTS; alertas.update usa GLOBAL/OWN_RECEIVED_ALERTS; listas_precios.items.view usa GLOBAL/LINKED_CLIENT_PRICE_LISTS. Estos ejemplos no conceden permisos a ningún rol.

G/V/P/S no se almacenan literalmente: V de remitos puede traducirse a la política compuesta del dominio, P de perfil a OWN_USER, P de precios a OWN_CLIENT, P de alerta a la política específica de esa acción y S a NOT_APPLICABLE. Es una traducción técnica determinista de fila + acción + restricciones, no un “máximo alcance” ni una interpretación libre por el generador. Un permiso con política incompatible se rechaza en el registro central del backend. El registro no admite GLOBAL para todos los permisos: /me permanece propio incluso para SA por contrato.

### 5.1. Predicados por dominio y relaciones

- **Clientes/prospectos:** diferenciar tipo_registro; LINKED_CLIENTS consulta vínculos reales y registros no eliminados. Crear prospecto I incorpora su vínculo en la transacción; no basta su user_id creador.
- **Servicios técnicos:** máquina→cliente, calibración→máquina→cliente, pozo→cliente, muestra→pozo→cliente, jornada→cliente. Comparar padres recibidos con los reales; un padre autorizado en URL no legitima un hijo ajeno.
- **Facturas/prefacturas:** cliente_id y cada remito/ítem deben pertenecer al cliente y alcance de esa misma operación. Disponibilidad/cotización no reservan ni emiten. LISTAS filtra por asociación real; descuentos heredan customer_id, no propietario de quien creó el descuento.
- **Remitos:** la OR de vínculos e internos propios está encapsulada en un evaluador; no es (cliente vinculado OR cualquier remito creado por mí). destination_client_id/destination_warehouse_id deben identificar un destino válido y consistente. No inferir tipo interno a partir del campo type, que distingue OFICIAL/NO_OFICIAL.
- **Alertas:** usuario_from_id y usuario_to_id no se comparan a ciegas con IDs de clientes. El modelo de alertas usa usuario_to_id para usuario pero index.js también declara asociación a Clientes; esta ambigüedad puntual exige verificar el contrato/datos antes de exponer OWN_ALERTS. Denegar filas ambiguas y no resolver por coincidencia de números. El emisor de sistema 0 no se interpreta como usuario/cliente propio. Marca de lectura limita payload y no altera estado funcional/contenido.
- **Notas:** usuario_id expresa autor; cliente_id determina vínculo comercial. Un filtro por autor no debe revelar notas de clientes ajenos. C continúa sin acceso a notas internas.
- **Informes/dashboards:** resolver conjunto autorizado antes de agregar, paginar, contar o exportar. Cada elemento de una selección múltiple debe ser autorizado; no ocultar simplemente los rechazados para producir un informe parcial engañoso.
- **Archivos:** heredan cliente/remito/servicio de su padre y permiso de consulta/informe/carga correspondiente. Ser uploaded_by no concede acceso a padre ajeno. C solo finalizados/publicables; enlaces, imágenes, PDFs y uploads directos requieren control equivalente.

### 5.2. Restricciones no configurables

El evaluador aplica primero contrato/invariantes y luego la pertenencia del grant. Configurar GLOBAL no permite:

1. Escribir ingenieros/tipo/lista de cliente sin los permisos específicos AND clientes.update; user_id solo se modifica por provisión/conciliación autorizada.
2. Editar servicios cerrados sin reapertura autorizada ni convertir una carga en reemplazo/borrado de adjunto.
3. Obtener costos de adquisición o datos sensibles de proveedores solo por productos.view/stock.view. Las consultas sanitizadas son la base; información administrativa exige su capacidad y contexto propios, sin usar alcance como permiso adicional.
4. Cambiar estados de remitos, reservas, lotes, cantidades, precios o descuentos fuera del flujo de negocio autorizado.
5. Evadir SA-only, último SA activo, inmutabilidad de identificadores o reglas de delegación.
6. Convertir alertas.update propio en edición de contenido. Su concesión conserva el perfil de escritura de marca de lectura; una rama global de otro permiso no lo reemplaza.

Las restricciones forman parte del contrato versionado del permiso/política y de la acción; no hay columna de restricciones que la UI pueda vaciar. Al evaluar una rama se aplica su política íntegra y todas las reglas R-* pertinentes. Si una futura modificación de concesión cambia su perfil (por ejemplo, pasar una acción propia a administración global), constituye un cambio de autorización completo solo por SA, sujeto a compatibilidad central, invariantes y auditoría. GLOBAL nunca es un interruptor “ignorar restricciones”.

### 5.3. Administración de alcance aprobada

Superadmin puede seleccionar/configurar únicamente scope_code compatibles del registro central al asignar un permiso; no puede crear evaluadores ejecutables desde la UI. Administrador no modifica permisos ni alcances. Crear un permiso en catálogo no crea endpoint, evaluador o compatibilidad automáticamente.

El backend devuelve las concesiones y sus límites al frontend. Cambiar el código de política de un grant es un cambio de autorización completo auditado; no altera sus restricciones obligatorias ni añade permisos funcionales por conveniencia de una pantalla.

## 6. Resolución multirrol

Consultar usuario y todos sus roles vigentes desde base por solicitud. Conservar cada concesión como (role_id,permission_id,scope_code,restricciones resueltas). La siguiente solicitud iniciada después del commit debe usar el estado confirmado; JWT, localStorage, caché con solo TTL y réplica atrasada no son autoridad.

Para permiso p, unir únicamente grants válidos de p y autorizar si una rama completa permite el recurso/contexto. Para AND, todos los permisos exigidos deben pasar con sus propios scopes sobre el mismo registro/entidades; OR elige una alternativa completa declarada por contrato. Un No de la matriz inicial es ausencia de grant, no un deny que anule todos los otros roles.

**Caso obligatorio:** un rol concede clientes.view GLOBAL y otro clientes.update LINKED_CLIENTS. Puede consultar todos los clientes y editar solo vinculados. Para cambiar lista de precios se requiere además clientes.price_list.assign sobre ese cliente; un grant global de este último no amplía clientes.update.

Ejemplo sintético de filas: RolePermissions(401,701,'GLOBAL') y (402,702,'LINKED_CLIENTS'), donde 701/702 representan clientes.view/update y el usuario tiene ambos roles. No existe ID de política ni PK triple. Para remitos, una política compuesta cerrada representa cliente vinculado OR interno propio; no añadir filas arbitrarias por condición.

La PK (role_id,permission_id) admite una política íntegra por par y conserva la semántica actual de asignar/revocar. La unión entre varios roles del mismo permiso sigue siendo posible sin perder procedencia. No calcular un máximo alcance por usuario.

## 7. Administración y protección contra escalamiento

### 7.1. Límites aprobados

Superadmin administra roles, catálogo, asignaciones y políticas compatibles. Administrador administra cuentas comunes y solo puede **asignar INGENIERO y CLIENTE**. No puede asignar ADMINISTRADOR, SUPERADMIN ni roles personalizados; no modifica permisos/alcances ni sus propias asignaciones.

La política central considera cuenta privilegiada a una con ADMINISTRADOR/SUPERADMIN o capacidades administrativas reservadas. Conservadoramente, cuentas con roles personalizados/no clasificados o con concesiones fuera del techo común quedan bajo administración exclusiva de SA. Revisar todos los roles, no roles[0]. Las cuentas comunes admitidas son las sin roles o con conjunto íntegramente seguro de INGENIERO/CLIENTE.

usuarios.update no modifica UserRoles, codigo, condición privilegiada ni grants. El alta administrativa directa de usuarios con roles necesita usuarios.create AND usuarios.roles.assign; la provisión fija Cliente en alta/conversión comercial conserva sus efectos limitados aprobados y no concede administración genérica. Edición de email/credenciales de una cuenta privilegiada puede permitir apropiarse de ella: el mismo control de objetivo se aplica a editar perfil administrativo, cambiar credenciales y cualquier vía indirecta, con revalidación transaccional. Autoservicio solo sobre perfil propio permitido, sin reasignaciones de roles.

No inferir de la asignación una facultad de reemplazar íntegramente el conjunto o revocar roles no expresamente aprobada/contratada. Ante una operación de reemplazo/revocación administrativa ambigua, denegar y reservarla a SA; no inventar un endpoint en esta tarea.

### 7.2. Techo central cerrado para dos roles

El código INGENIERO/CLIENTE es necesario, pero no suficiente. Se define una protección única backend con estos controles:

1. Actor vigente con usuarios.roles.assign y alcance de gestión sobre cuenta común ajena; prohibida autoasignación.
2. Rol a asignar vigente y exactamente uno de esos dos códigos; no alias por nombre/ID fijo.
3. Inventariar **todas** las concesiones actuales del rol. Cada par permiso/scope_code y sus restricciones debe estar dentro del techo de delegación de ese rol.
4. El techo es un manifiesto backend revisado, derivado de los valores aprobados de 3.29 y del registro central; excluye No, propuestas pendientes y capacidades F no activadas. No se mantiene una segunda matriz manual. Una edición de grants por SA no actualiza automáticamente ese techo.
5. Para el actor, comprobar los permisos funcionales requeridos y el patrón de cobertura administrativo explícito de esos contratos (GLOBAL de recursos de cliente, NOT_APPLICABLE de catálogos y OWN_USER de autoservicio cuando corresponda). Si perdió esos permisos o tiene una configuración que no encaja en el patrón cerrado, denegar. No comparar políticas arbitrarias ni intentar demostrar inclusión genérica de predicados.
6. Evaluar el conjunto completo de roles de la cuenta objetivo antes/después. Cualquier rol privilegiado, personalizado, grant desconocido, ampliado o combinación fuera de ese conjunto común seguro bloquea la operación.
7. Validar e insertar la asignación y auditar dentro de una misma transacción. Los selectores filtrados no sustituyen estos controles.

Un permiso añadido al Ingeniero, un scope cambiado de LINKED_CLIENTS a GLOBAL o un identificador personalizado no incluido bloquea inmediatamente la delegación de ese rol por Administrador. Una variante más restrictiva pero desconocida también se deniega hasta revisión. Así no hace falta un flag, tabla de jerarquías ni motor de comparación de alcances.

SA conserva configuración de grants; si amplía un rol inicial, la revisión debe advertir que deja de ser asignable por A. No revocar silenciosamente los usuarios que ya lo tienen. Una ampliación del techo de delegación es una decisión explícita/versionada, no un efecto de editar la UI.

### 7.3. Concurrencia

Las mutaciones de autorizaciones y cuentas protegidas comparten lock transaccional sobre la fila roles.codigo=SUPERADMIN, preparada sin usuarios antes de habilitar estos flujos. Después, bloquear entidades afectadas en orden uniforme y revalidar actor, grants, techo y cuenta objetivo. Una modificación concurrente de grants no puede ocurrir entre comprobar elegibilidad y confirmar asignación.

No bloquear ese registro para cada lectura de negocio. Todos los escritores de roles/grants/ciclo de cuentas deben respetar el protocolo antes de habilitar los controles nuevos; un escritor legado que lo eluda bloquea el despliegue. El bloqueo común no depende de que haya SA asignados y no debe intentar bloquear una fila inexistente.

## 8. Superadmin, clientes e historial

SUPERADMIN vigente da acceso funcional/global automático sin grants individuales. Mantiene autenticación, integridad, transacciones, auditoría y reglas de negocio; /me sigue refiriendo al sujeto y un servicio cerrado exige reapertura autorizada.

Activo = Users.deletedAt IS NULL, relación válida y rol SUPERADMIN no eliminado. Para revocar, eliminar lógica/físicamente, desactivar en el futuro, sustituir roles o restaurar cuentas privilegiadas: lock común, lecturas bloqueantes actuales del conjunto, evaluación del resultado, DML y auditoría en la misma transacción. No usar un COUNT de snapshot previo ni confiar en bloquear solo usuarios distintos. Dos bajas concurrentes deben dejar al menos un SA activo. Proteger también código/rol, reintentos de deadlock y restauraciones que reactivan grants.

No se implementa bootstrap, no se selecciona usuario y no se promociona a los ocho Administradores actuales. Su ejecución futura requerirá procedimiento explícito, idempotente y auditado.

DF-CONVERSION conserva la transacción de convertir, crear/validar cuenta, asignar Cliente, vincular Clientes.user_id, conservar ingenieros e invalidar invitaciones. Titularidad previa inequívoca, sin reutilizar el creador ni coincidencias ambiguas; comunicaciones después del commit.

DF-BORRADO conserva Users/UserRoles e historia al eliminar cliente. Tratamiento técnico conservado: soft delete del cliente y conservación del vínculo histórico, con filtros de vigencia en todo descendiente, archivo y agregado. Restaurar requiere revisión de titularidad/autorizaciones. Borrado posterior de usuario solo SA mediante operación independiente; las FK RESTRICT y las cascadas externas detectadas impiden asumir purga física segura.

## 9. Catálogo e inicialización versionada

### 9.1. Catálogo, concesión y funcionalidad son operaciones distintas

3.29 sigue siendo la única fuente de los **174 permisos: 162 con endpoints activos y 12 F**. No se duplica aquí la matriz ni se crean permisos nuevos. Extraer un manifiesto derivado/versionado que valide identificadores únicos, origen aprobado, política y estado; fallar ante traducción no definida. No convertir prosa en reglas ejecutables.

Registrar un permiso no asigna un rol ni crea una funcionalidad. Un grant no implementa un endpoint ni corrige sus campos/estados. Los permisos F pueden registrarse en catálogo, pero no generan concesiones operativas iniciales hasta una entrega que implemente/valide la capacidad. SA mantiene su excepción abstracta sin materializar rutas inexistentes.

Las asignaciones iniciales se derivan de 3.29: positivos aprobados y ratificados R-5/6/7, con scopes por dominio; excluir No, positivos PC-3/4/AUX pendientes y F no activados. No asignar permisos individuales a SA. El catálogo canónico no incluye el alias legacy como otra capacidad.

### 9.2. Actualización concreta de esta base

M0 encontró solo AUDIT_READ y un grant de Administrador. El plan futuro conserva ese ID/enlace, carga los otros 173 permisos y completa las asignaciones iniciales aprobadas de los roles existentes mediante **una migración de datos versionada**, con plan de diferencia revisable, no desde cada arranque.

No sobrescribir ni revocar permisos/grants personalizados; M0 no encontró ninguno, pero la migración revalida esa condición y preserva cualquier alta posterior. Si los datos ya difieren de la instantánea aprobada, detener y actualizar el plan; no interpretar ausencias como permiso que hay que reponer. El alcance de un grant existente solo se clasifica por un mapeo explícito; nunca default GLOBAL para resolver desconocidos.

El registro del catálogo es idempotente por identificador técnico: conservar ID y descripciones administradas, sin truncate/recreate. La inicialización de grants es una operación única separada del catálogo; versiones posteriores agregan capacidades solo por otra decisión/migración explícita, no por sincronizar toda la matriz.

### 9.3. SequelizeMeta y fallos parciales

Usar exclusivamente **SequelizeMeta** como historial de migraciones aplicadas, sin tabla adicional de recibos. La repetición normal de db:migrate omite una migración registrada; reiniciar el servidor no ejecuta carga de asignaciones. Una revocación de SA posterior no se restaura por esos dos eventos.

La CLI instalada ejecuta up y después registra su nombre mediante logMigration; ese registro no comparte automáticamente la transacción del DML del up. Existe una ventana real entre commit de grants y escritura de metadata. No prometer exactamente una ejecución atómica basándose solo en que se usa sequelize.transaction.

Protocolo proporcional de despliegue:

1. Un solo ejecutor de migraciones, con escritores de autorizaciones detenidos y la aplicación sin administrar grants durante la ventana.
2. DML de conciliación/grants en transacción, con precondiciones del plan y postcondiciones verificables. Separarlo de DDL.
3. Confirmar que SequelizeMeta registró el archivo y que los datos cumplen postcondiciones **antes** de reanudar administración/activar RBAC.
4. Si falla DML antes de commit, rollback y reintento bajo las mismas precondiciones. Si confirma DML y falla el registro de metadata, mantener la ventana cerrada, diagnosticar qué parte se aplicó y completar una recuperación controlada; no ejecutar un seeder indiscriminado.
5. Si no puede demostrarse que no hubo cambios administrativos posteriores, detener el replay automático. Conciliar datos/auditoría y metadata expresamente, preservando revocaciones y personalizaciones.
6. No borrar registros de SequelizeMeta para forzar la inicialización, ni usar down/up de grants como operación habitual. La recuperación de un nombre de migración no es autorización para reponer grants.

La migración puede ser reanudable dentro de esa ventana controlada, pero su ruta de recuperación no debe reutilizarse después de abrir la administración. Las pruebas deberán simular ambos fallos: DML no confirmado y DML confirmado/metadata pendiente. El plan evita un motor de inicialización paralelo y mantiene las limitaciones de la CLI explícitas.

En una instalación realmente nueva, aplicar una sola vez la misma baseline aprobada. La historia actual no contiene creación del núcleo RBAC; no certificar una instalación desde cero por la sola coincidencia de 23 migraciones de esta instancia. Ese empaquetado requiere línea base compatible y ensayo posterior, sin introducirla en esta tarea.

## 10. Transición AUDIT_READ → audit.view

### 10.1. Caso verificado y transición compatible

Caso M0: solo AUDIT_READ, ID 1, con grant del rol 1. El plan conserva ambos IDs, renombra el permiso a audit.view y clasifica ese grant como GLOBAL por el contrato aprobado de Administrador. No recrear la migración histórica 20261028000001 ni otorgar a todos los roles por una lista de nombres.

Antes del DML, instalar lectores/escritores compatibles o detener los antiguos. Durante el periodo mixto, AUDIT_READ es alias exclusivo de audit.view; no ofrecerlo como permiso separado en UI. Todos los escritores normalizan a la capacidad canónica; una revocación no puede mantener acceso mediante un enlace legacy residual.

### 10.2. Casos que se revalidan antes de ejecutar

| Estado encontrado | Plan conservador |
|---|---|
| Solo AUDIT_READ | Renombrar conservando ID/enlaces, después de asegurar compatibilidad y clasificación explícita de grants. |
| Solo audit.view | Conservarlo; no recrear AUDIT_READ ni reponer asignaciones. |
| Ambos | Conservar ID audit.view, unir grants por rol sin duplicados y trasladar legacy en transacción; conservar trazabilidad de IDs y preservar personalizaciones. |
| Duplicados de nombres | Detener UNIQUE/carga hasta mapeo revisado. No borrar primero permisos ni grants; conservar evidencia de procedencia y referencias históricas. |
| Ninguno | Crear audit.view como catálogo; los grants dependen de la inicialización aprobada, no del alias. |

Si al unir dos grants de un rol difieren sus scopes, solo usar una política central conocida que represente exactamente su unión aprobada; si no existe, detener, sin promover a GLOBAL. No implementar un combinador genérico para resolverlo.

Tras la reconciliación, el lector resuelve el alias al único permiso canónico, no suma enlaces de una segunda fila para restaurar autorizaciones revocadas. Retirar alias solo sin consumidores/escritores antiguos y con pruebas de revocación. No eliminar filas históricas referenciadas por conveniencia.

Rollback antes de commit revierte el DML. Después, preferir recuperación hacia adelante; si se revierte, usar mapeo y procedencia más los cambios posteriores, no un snapshot que reponga revocaciones. No volver a ejecutar el seeder histórico para recuperar acceso.

## 11. Secuencia reducida de migraciones necesarias

Son **unidades de cambio**, no una cantidad impuesta de archivos ni migraciones creadas. Agrupar DDL compatible cuando la versión/riesgo lo permitan y separar DML, pasos dependientes y validaciones bloqueadas. M0 ya se realizó; sus consultas se repiten antes de cada paso crítico.

### A — Expansión estructural compatible

**Estado real en etapa 2.1:** aplicadas únicamente las dos columnas nullable. UNIQUE, FK y NOT NULL se difieren expresamente a integridad; ver sección 15.

**Objetivo/tablas:** roles y role_permissions; validación de estructura de los cinco modelos.

**DDL:** agregar codigo VARCHAR(64) y scope_code VARCHAR(64), nullable y sin default; UNIQUE(codigo) cuando sea compatible con el estado y, tras revalidar duplicados, UNIQUE(permissions.nombre) conservando su collation. No crear tablas ni reconstruir las PK de los puentes.

**DML:** ninguno, ninguna promoción de usuario.

**Precondiciones:** snapshot actual comparado con M0, copia/recuperación ensayada en desarrollo, tipos y nombres de constraints verificados.

**Compatibilidad:** los escritores antiguos pueden seguir creando codigo/scope NULL; por eso solo expansión, sin NOT NULL ni enforcement nuevo.

**Recuperación/aceptación:** DDL MySQL puede quedar confirmado parcialmente; inspeccionar columnas/índices exactos antes de reanudar. No basta “existe”. Retirar solo objetos nuevos sin uso si se necesita rollback; no drop/recreate. Aceptar cuando la estructura aditiva coincida y el backend previo siga operando.

### B — Clasificación de roles y concesión existente

**Estado real:** ejecutada en etapa 2.2.A; ver sección 16.

**Objetivo/tablas:** roles y role_permissions.

**DML transaccional:** códigos para roles existentes 1→ADMINISTRADOR, 2→INGENIERO, 3→CLIENTE; preparar identidad SUPERADMIN vacía, con ID resuelto, sin bootstrap; clasificar el grant existente de auditoría de Administrador como GLOBAL.

**Precondiciones:** A, mapeo único todavía válido y lectores/escritores compatibles o detenidos. Una tabla roles distinta requiere un plan actualizado, no IDs fijos de aplicación.

**Inconsistencias:** no completar scopes de grants nuevos/desconocidos por nombre del rol; clasificarlos expresamente. Conservar personalizados y enlaces válidos.

**Recuperación/aceptación:** rollback del lote ante error; revalidar pre/postestado y metadata si hubo commit. No quitar códigos ya utilizados ni borrar SUPERADMIN como down automático. Aceptar mapeo completo y ausencia de usuarios SA asignados.

### C — Catálogo canónico y asignaciones iniciales versionadas

**Estado real:** ejecutada en etapa 2.2.B junto con la carga inicial; ver sección 16.

**Objetivo/tablas:** permissions, role_permissions y SequelizeMeta; auditoría existente cuando corresponda.

**DML:** reconciliar AUDIT_READ conservando ID 1 en el caso actual; registrar otros 173 canónicos; aplicar una sola vez el plan derivado de 3.29 con scope_code compatible, preservando grants existentes. Catálogo y carga inicial pueden separarse en archivos según recuperación.

**Precondiciones:** B y manifiesto validado con 174 IDs/162 A/12 F, orígenes aprobados, omisiones No/F/PC pendientes, alias/escritores controlados y administración detenida durante commit/registro de metadata.

**Inconsistencias:** si hay nuevas personalizaciones, duplicados o cambios de grants desde M0, detener/revisar plan; no resetear ni sincronizar automáticamente.

**Recuperación/aceptación:** protocolo de 9.3; verificar metadata antes de reabrir. Repetir proceso normal o reiniciar no restaura revocaciones. Aceptar catálogo único, políticas válidas, continuidad de auditoría y cero concesiones operativas F o pendientes generadas automáticamente.

### D — Integridad definitiva y contracción diferidas

**Objetivo/tablas:** cinco tablas RBAC y relaciones comerciales necesarias.

**DDL:** FK RESTRICT e índices de sección 3.2, limpieza opcional de UQ redundantes; codigo/scope_code NOT NULL solo después de que ningún escritor produzca NULL/valores incompatibles. ClienteIngenieros conserva su unicidad; declarar PK explícita solo si se integra justificadamente en ese cambio.

**Precondiciones de datos:** resolver con autorización la asignación UserRoles huérfana y los seis vínculos a tres clientes inexistentes; recontar duplicados/huérfanos/NULL; no reparar mientras se añade una FK. Revisar separadamente el propietario comercial Administrador, sin asignación implícita de Cliente.

**Precondiciones de código:** todos los escritores de roles/grants, administración, importadores y provisión producen códigos/scopes válidos y respetan la política central; no basta modificar atributos Sequelize.

**Recuperación/aceptación:** DDL por paso verificable, con locks/tiempo/espacio ensayados. Down solo de constraints/índices propios, sin eliminar datos ni revivir grants. Aceptar cuando modelo/esquema coincidan y pruebas de rechazo/preservación pasen.

D se puede separar por dependencias: la FK RolePermissions tiene padres válidos hoy, mientras user_roles→users y cliente_ingenieros→clientes están bloqueadas. No forzar una única operación que esconda esas diferencias ni declarar todo el despliegue listo por poder agregar dos columnas.

### 11.1. Escritores actuales que impiden cerrar la migración

La inspección puntual confirmó que addRole crea nombre/descripcion sin codigo y addRolePermission recibe roleId/permissionId y escribe sin scope_code. Existen findByPk sobre puentes compuestos. Altas/ediciones de usuarios y provisión de clientes todavía escriben roles con contratos heredados. Sus correcciones pertenecen a la implementación posterior autorizada.

Mientras puedan crear filas incompletas, mantener nulabilidad temporal y no activar autorizaciones nuevas; hacer un backfill final después de adaptar/detener esos escritores. La denegación ante política ausente sigue siendo la regla del resolvedor nuevo, no una razón para romper selectivamente el backend actual a mitad del despliegue.

## 12. Configuración, DDL y recuperación

Backend type:module, Sequelize 6 y Sequelize CLI 6.6.5. .sequelizerc usa require y apunta a src/config/config.cjs y src/migrations; la CLI instalada reconoce .cjs. Las nuevas migraciones futuras usarán module.exports/up/down en .cjs; no modificar históricas ni generar archivos ahora.

El comando futuro es npm run db:migrate -- --env development --to <archivo-revisado.cjs>, desde backend, **solo después de autorizar su ejecución y verificar destino**. Ambos bloques development/production leen las mismas DB_*: el flag no prueba entorno. No pasar credenciales en la línea de comandos. M0 no ejecutó db:migrate:status porque la CLI puede sincronizar metadata.

MySQL 8.0.30 confirma implícitamente muchas operaciones ALTER/CREATE INDEX/TABLE; una transaction Sequelize no hace atómico todo el DDL de varias sentencias. Preparar precondiciones por objeto, lotes DML transaccionales separados, copia recuperable y postcondiciones antes de marcar cada fase completada. La atomicidad de una sentencia DDL no es atomicidad de toda la migración. Referencia técnica conservada: [MySQL, implicit commit](https://dev.mysql.com/doc/refman/8.0/en/implicit-commit.html).

No usar sync({alter:true}), sync({force:true}), db:migrate:undo:all ni seeders periódicos como recuperación. El sync({alter:false}) actual puede crear tablas ausentes: no es mecanismo de evolución de las columnas nuevas. Retirarlo o limitarlo en despliegue se tratará en la etapa de código autorizada.

Antes de habilitar RBAC: registro/evaluadores, escritores, alias, filtros y dependencias frontend de la unidad deben estar listos y probados. No elegir la autorización más permisiva entre roles viejos y RBAC mediante OR ni habilitar solo menús/middleware. Un rollback posterior a revocaciones debe respetar grants actuales; si una versión antigua los ignora, mantener operaciones afectadas cerradas y recuperar hacia adelante.

## 13. Verificaciones de aceptación previstas

No se ejecutaron pruebas que escriban en base. En implementación posterior, usar datos sintéticos y comprobar:

- PK/UQ/FK: rechazar duplicados/huérfanos sin borrar historia; preservar IDs y relaciones válidas; vigencia paranoid independiente de la FK.
- Políticas: NULL/desconocida/incompatible/no implementada deniega; GLOBAL conserva campos, cierres, costos/proveedores, cantidades y estados.
- Multirrol: consulta GLOBAL + edición LINKED_CLIENTS; AND de campos sensibles; OR completa de remitos y unión solo del mismo permiso.
- Administración: solo INGENIERO/CLIENTE, rechazo si cambian grants/scopes fuera del techo, cuenta privilegiada/custom/propia protegida, edición de email/credenciales sin toma indirecta de cuenta.
- Concurrencia: asignación frente a cambio de grants y bajas simultáneas de SA; locks comunes, recuento vigente, rollback/reintento completo.
- Catálogo e inicialización: 174 canónicos, 162 A/12 F, PC pendientes omitidos; conservar personalizados; migración registrada/reinicio no reponen revocaciones.
- Fallos parciales: DDL confirmado sin metadata, DML revertido, DML confirmado con metadata pendiente; no reabrir escritores ni repetir grants indiscriminadamente.
- AUDIT_READ: caso real y variantes solo nuevo/ambos/duplicados; conservar autorización, ID posible y revocación sin reentrada por alias.
- Cliente: conversión atómica/titularidad/comunicaciones tras commit; borrado conserva Users/UserRoles y retira acceso a eliminados; revisar el caso propietario Administrador sin vincular cuentas por inferencia.
- Compatibilidad: cargas auxiliares del frontend, múltiples roles, archivos directos y exports conservan alcance; no conceder usuarios.view para resolver selectores.

La única matriz de permisos sigue en 3.29. Estas pruebas no introducen funcionalidades ni capacidades adicionales.

## 14. Estado de preparación y decisiones del usuario tras M0

Antecedente de la fase documental: los párrafos siguientes describen la preparación previa a la expansión. Su ejecución y las verificaciones reales de etapa 2.1 se registran en sección 15.

**Modelo B definitivo aprobado y M0 completado.** Las diferencias estructurales/mapeos están identificados, con secuencia concreta para preparar la implementación futura.

**Bloqueos reales para integridad/despliegue completo:**

1. Decidir el tratamiento de 1 UserRole huérfano y 6 vínculos de ingenieros hacia 3 clientes inexistentes; resolverlos solo mediante una tarea posterior autorizada y evidencia del responsable de datos.
2. Adaptar escritores que todavía omiten codigo/scope_code antes de NOT NULL y activar las validaciones centrales. Es trabajo de implementación futuro, no una nueva decisión arquitectónica.
3. Mantener administración detenida durante DML inicial y registro en SequelizeMeta; definir ventana/recuperación para el despliegue.
4. Revisar titularidad/intención del cliente cuyo propietario es Administrador sin rol Cliente antes de una provisión/portal propios. No es un bloqueo de las dos columnas nuevas ni justifica modificar roles ahora.

Los 23 registros de metadata coinciden con los archivos; no hay bloqueo de compatibilidad CLI ni impedimento técnico detectado para B. Preparar la fila SUPERADMIN sin asignaciones no habilita su administración: la inicialización del primero seguirá siendo una etapa posterior separada y autorizada, previa a activar las funciones exclusivas de SA. Los 65 vínculos de Administradores en ClienteIngenieros no se consideran automáticamente inválidos ni conceden permisos por sí solos.

Puede prepararse la implementación **aditiva** de modelos/columnas con estas condiciones; **no se declara listo el cierre de constraints ni el despliegue RBAC completo mientras subsistan los bloqueos**. No se necesita volver a elegir arquitectura. Los permisos futuros y PC-3/4/AUX conservan su estado y requieren sus decisiones/entregas específicas.

Entrega documental: este modelo sustituye la recomendación anterior, sin añadir documentos. Las actualizaciones del diseño y decisiones registran B, la administración restringida y el resultado/alcance de M0. Se conserva el catálogo íntegro y las auditorías. No se modificó código fuente ni registros/esquema de base; no se ejecutaron migraciones/seeders, no se seleccionó Superadmin y no se comenzó la implementación estructural.

## 15. Etapa 2.1 — Expansión aditiva ejecutada el 2026-12-28

### 15.1. Archivos y ejecución

- src/models/roles.js: agregado codigo STRING(64), allowNull:true, sin default ni UNIQUE.
- src/models/role_permissions.js: scope_code STRING(64) nullable, sin default; role_id/permission_id declarados primaryKey:true; timestamps:false y nombres físicos conservados.
- src/migrations/20261228000001-expand-rbac-codigo-scope-code.cjs: creada y aplicada mediante Sequelize CLI con --env development --name y ese nombre exacto, sin ejecutar pendientes ajenos.
- src/models/rbacExpansion.test.js: 14 pruebas de modelos, SQL, recuperación parcial e invariantes del rollback, sin persistir datos de negocio.
- Este documento: resultados reales. UserRoles, Permissions, asociaciones, servidor, rutas, middleware, JWT, controladores y frontend no se modificaron. Los cambios documentales/ambientales previos a esta tarea se conservaron.

La conexión se verificó contra la configuración confirmada en M0 y contra la identidad de servidor/esquema capturada en el respaldo. Antes del DDL coincidían estructura, índices, roles, permiso y 23 registros de SequelizeMeta con M0. No se intervino en producción.

### 15.2. Respaldo y recuperación

Respaldo SQL privado de users, roles, permissions, user_roles, role_permissions y SequelizeMeta, generado con mysqldump 8.0.30, transacción consistente y sin bloqueo de tablas. Ubicación fuera del repositorio y del servidor web:

`%LOCALAPPDATA%\DonAsdrubal\Backups\rbac-stage21-2026-12-28T15-44-45-508Z-4ee07a43\rbac-before.sql`

Tamaño verificado: 40 793 bytes; seis definiciones de tabla y finalización del dump presentes. ACL restringida al usuario y SYSTEM. Las credenciales temporales del cliente se eliminaron. Se conserva manifest.json privado con metadata y controles de comparación; no se incluyen datos personales ni contenido del respaldo en el repositorio.

Se verificaron legibilidad/integridad del respaldo, estabilidad de la instantánea y disponibilidad del cliente mysql para recuperar. No se realizó una restauración real ni un down sobre desarrollo: habría deshecho deliberadamente la etapa o exigido otra base de ensayo. La restauración SQL es una operación de mantenimiento explícita que debe considerar referencias externas y escrituras posteriores; no se ejecuta automáticamente ante cualquier fallo.

### 15.3. Resultado físico y conservación de datos

| Elemento | Antes | Después |
|---|---|---|
| roles.codigo | Ausente | VARCHAR(64), ASCII/ascii_bin, nullable, default NULL implícito; todos sus valores NULL. |
| role_permissions.scope_code | Ausente | VARCHAR(64), ASCII/ascii_bin, nullable, default NULL implícito; todos sus valores NULL. |
| PK y UNIQUE/FK existentes | Esquema M0 | Conservados; ningún UNIQUE/FK/NOT NULL nuevo. |
| SequelizeMeta | 23 migraciones | 24; únicamente la migración aditiva nueva. |
| users | 153 | 153 |
| roles | 3 | 3 |
| permissions | 1 | 1 |
| user_roles | 154 | 154 |
| role_permissions | 1 | 1 |

Se compararon internamente todos los valores de las columnas anteriores, incluidos IDs y asignaciones, contra la instantánea privada: sin diferencias. AUDIT_READ mantiene ID 1 y su asignación a Administrador. No se cargó el catálogo de 174 ni se creó SUPERADMIN. La verificación final posterior al arranque/pruebas confirmó también que todas las demás columnas, tablas, índices y FK permanecieron iguales.

Las anomalías conocidas siguen sin reparación: 1 UserRole huérfano y 6 vínculos a 3 clientes inexistentes. El propietario comercial Administrador no se reasoció ni recibió Cliente. No bloquean esta expansión nullable; sí condicionan la integridad/provisión posterior.

### 15.4. Pruebas ejecutadas y límites

| Verificación | Resultado |
|---|---|
| node --test src/models/rbacExpansion.test.js | 14/14; tipos/defaults/nulabilidad, PK compuestas sin id artificial, asociaciones, SQL de escritores heredados, reintento y down parcial simulados. |
| npm.cmd test | 59/59 pruebas existentes. Se usó npm.cmd porque PowerShell bloquea npm.ps1; no se alteró la política de ejecución. |
| Consultas reales Sequelize | Usuarios con roles, roles con permisos, lectura de AUDIT_READ y búsqueda por ambas claves de UserRoles/RolePermissions correctas; sin consultar un id artificial. |
| Escritores sin campos nuevos | Validación de modelos, SQL generado sin codigo/scope_code y EXPLAIN de INSERT en MySQL correctos. No se ejecutaron altas ni asignaciones de negocio para probarlo; la nulabilidad/default físico conserva esa compatibilidad. |
| Repetición up | No intentó DDL, con barrera que rechaza escrituras inesperadas. |
| Repetición de CLI sobre el mismo nombre | No-op: migración ya registrada; datos conservados. |
| db.sync({alter:false}) | Ensayo con mutaciones interceptadas: 49 modelos, 99 consultas de inspección, cero tablas/columnas/índices pendientes; grafo sin ciclo que obligue a alter interno. |
| Arranque real del backend | Correcto en proceso/puerto de prueba; se invocó server.js y su sync actual con barrera de consultas de solo lectura. GET / respondió 200/ok. Proceso de prueba detenido al terminar. |
| Comparación posterior al arranque | Solo las dos columnas autorizadas y un registro de metadata nuevo; ninguna otra estructura o valor previo alterado. |
| Login, verify y HTTP de usuarios/roles/permisos/clientes/auditoría | No ejecutados: no había sesión/credenciales de prueba autorizadas. No se fabricó un JWT, reutilizó cuenta real ni modificaron asignaciones para completarlos. Las consultas ORM anteriores no equivalen a esas regresiones HTTP. |
| Rollback y fallo parcial de DDL | Probados en simulación, no provocados sobre la base real. |

No se usó el arranque como sustituto de la migración. El resultado de sync es específico del esquema actual: alter:false puede crear tablas o índices que falten en otra instalación, y Sequelize puede tomar una ruta de alter interno si hay ciclos; no se presume una garantía universal.

### 15.5. Rollback implementado y límites

up valida ambas columnas antes del primer ALTER y solo agrega las ausentes. Si confirma la primera y falla la segunda, la repetición reconoce la definición válida y continúa; una columna homónima incompatible bloquea en lugar de ser alterada.

down elimina exclusivamente scope_code y codigo, en ese orden, tolerando un DROP parcialmente confirmado. Antes de cualquier DROP valida las definiciones y exige que ambas columnas estén vacías de valores no NULL. Rechaza códigos/políticas ya poblados; nunca borra sus datos ni modifica asignaciones.

El operador debe detener escritores y revisar dependencias antes de un rollback: el chequeo y DROP no son atómicos frente a escrituras concurrentes, MySQL confirma DDL implícitamente y no existe rollback transaccional conjunto. No aplicar down automático tras futuras clasificaciones o integridad. La forma prevista, no ejecutada, es:

`node node_modules/sequelize-cli/lib/sequelize db:migrate:undo --env development --name 20261228000001-expand-rbac-codigo-scope-code.cjs`

### 15.6. Escritores pendientes y siguiente etapa

| Archivo y función | Adaptación posterior |
|---|---|
| src/controllers/roles.js: addRole / updateRole | Generación de codigo para nuevos roles e inmutabilidad administrativa; hoy la creación sin codigo sigue admitida como NULL. |
| src/controllers/role_permissions.js: addRolePermission / downRolePErmission | Nombres role_id/permission_id, scope_code central válido, clave completa y reglas de asignación/revocación; no corregidos en esta etapa. |
| src/controllers/user_roles.js: addUserRole / assignRoleToUser / downUserRole | Identidad correcta, clave compuesta y controles de asignación multirrol; permanecen las brechas previas. |
| src/controllers/users.js: addUser / updateUser | Separar perfil y roles, comprobar cuenta objetivo y multirrol; sin reemplazar autorización actual todavía. |
| src/controllers/clients.js: addClient | Resolver Cliente por codigo cuando se clasifiquen roles y conservar provisión fija/transacción según decisión aprobada. |
| src/scripts/createUsersForClientesSinUsuario.js: createUsersForClientesSinUsuario; src/scripts/importClientesFromCsv.js: importClients | Alinear búsquedas/provisión de roles con códigos y reglas autorizadas; no ejecutados ni modificados. |

**Etapa 2.1 completada en desarrollo. Puede iniciarse la etapa 2.2 de carga controlada del catálogo RBAC**, con plan versionado que preserve AUDIT_READ/asignaciones y respete F/PC pendientes. Esta entrega no ejecuta esa carga, el backfill de códigos/políticas, bootstrap, saneamiento, restricciones finales ni el nuevo enforcement. UNIQUE/FK/NOT NULL y habilitación RBAC completa siguen sujetos a sus precondiciones.

## 16. Etapa 2.2 — Clasificación y catálogo inicializados el 2026-12-29

### 16.1. Artefactos y migraciones aplicadas

Creaciones de esta etapa:

- src/authorization/rbac-catalog-v1.json: manifiesto derivado determinísticamente de 3.29; 174 códigos, descripciones, estado/origen, restricciones y asignaciones por rol.
- src/authorization/rbac-policy-registry-v1.json: 13 políticas definidas y compatibilidades declarativas. Todos los evaluadores constan como no implementados y todas las políticas como no habilitadas operativamente.
- src/authorization/build-rbac-v1.cjs y src/scripts/generateRbacCatalogV1.cjs: extracción/verificación reproducible desde 3.29. El generador no sobrescribe artefactos v1 diferentes; exige una nueva versión.
- src/authorization/rbac-initialization-v1.cjs: validación de artefactos congelados, normalización AUDIT_READ→audit.view, planificación y unidades transaccionales. No es middleware ni evaluador.
- src/authorization/rbacInitializationV1.test.js: 19 pruebas aisladas de datos, alias, recuperación y compatibilidad.
- src/migrations/20261229000001-classify-rbac-roles.cjs.
- src/migrations/20261229000002-initialize-rbac-catalog.cjs.

Ambas migraciones se ejecutaron exclusivamente en desarrollo, cada una con Sequelize CLI --env development --name y su nombre exacto. SequelizeMeta pasó de 24 a 26; las anteriores y sus archivos se conservaron. No hubo DDL ni migraciones ajenas. Este documento es el único modificado de los documentos de autorización en esta etapa; 3.29 y las decisiones funcionales permanecen intactas.

Las migraciones dependen de artefactos/versiones v1 congelados con comprobación de integridad, sin leer Markdown en ejecución. El generador y las pruebas sí contrastan con la tabla fuente. Una modificación futura del catálogo debe crear otra versión, no cambiar v1 ni sus migraciones.

### 16.2. Preflight, plan y ventana controlada

La identidad de instancia/esquema y la configuración coincidieron con el respaldo privado de etapa 2.1. Estructura, valores previos, columnas nullable y metadata estaban en el estado esperado: 153/3/1/154/1 y 24 migraciones. No se detectaron procesos Node del backend ni conexiones concurrentes a la base. Se usó un único ejecutor, con comprobaciones antes de cada unidad y lock de coordinación entre ejecutores; el lock no sustituye detener escritores ajenos.

El plan previo calculó 155/65/13 concesiones por rol, de las cuales 154/65/13 eran nuevas. Preveía actualizar los tres códigos, crear únicamente la identidad técnica SA, clasificar la concesión existente y reconciliar AUDIT_READ. No hubo traducciones ambiguas de concesiones aprobadas. Se verificaron cero colisiones de los 174 códigos mediante la collation física utf8mb3_general_ci.

Respaldo privado actualizado de las cinco tablas RBAC y SequelizeMeta, fuera del repositorio y del servidor web:

`%LOCALAPPDATA%\DonAsdrubal\Backups\rbac-stage22-2026-12-29T12-19-41-574Z-12b4f64b\rbac-before.sql`

41 020 bytes, seis tablas, dump consistente/finalizado e integridad verificada, con ACL para usuario y SYSTEM; credenciales temporales eliminadas y cliente de recuperación disponible. Se guardaron la instantánea y el plan en manifest.json privado. No se ejecutó una restauración real ni se publicaron datos personales/contenido del respaldo.

### 16.3. Resultados reales

| Tabla | Antes | Después |
|---|---:|---:|
| users | 153 | 153 |
| roles | 3 | 4 |
| permissions | 1 | 174 |
| user_roles | 154 | 154 |
| role_permissions | 1 | 233 |
| SequelizeMeta | 24 | 26 |

| ID de rol | Nombre conservado/nuevo | Código | Concesiones |
|---:|---|---|---:|
| 1 | Administrador | ADMINISTRADOR | 155 |
| 2 | Ingeniero | INGENIERO | 65 |
| 3 | Cliente | CLIENTE | 13 |
| 4 | Superadmin | SUPERADMIN | 0 |

El ID 4 fue autogenerado, no una constante de autorización. SA tiene cero usuarios, cero concesiones individuales y ningún bypass implementado. Los IDs, nombres, descripciones, vigencia y timestamps de los tres roles originales se conservaron; solo se clasificó codigo. Users y UserRoles se compararon íntegramente con el respaldo: sin cambios.

AUDIT_READ se reconcilió a audit.view conservando permission_id 1 y su concesión de Administrador, ahora GLOBAL. La descripción legacy conocida se alineó con la descripción de 3.29; una descripción personalizada/divergente habría bloqueado antes del DML. Se insertaron los otros 173 canónicos y 232 concesiones nuevas. No queda una fila AUDIT_READ ni dos capacidades independientes.

| scope_code | Concesiones |
|---|---:|
| GLOBAL | 103 |
| LINKED_CLIENTS | 42 |
| LINKED_CLIENT_NOTES | 2 |
| LINKED_CLIENT_PRICE_LISTS | 2 |
| LINKED_OR_OWN_INTERNAL_REMITOS | 4 |
| NOT_APPLICABLE | 63 |
| OWN_ALERTS | 2 |
| OWN_CLIENT | 11 |
| OWN_INTERNAL_REMITOS | 1 |
| OWN_RECEIVED_ALERTS | 2 |
| OWN_SENT_ALERTS | 1 |

OWN_USER y OWN_RECORDS tienen cero concesiones inicializadas. Las 233 tienen scope explícito compatible, sin NULL ni pares duplicados. Se verificó la correspondencia exacta con las asignaciones elegibles del manifiesto.

El catálogo contiene los 162 permisos asociados a endpoints existentes y los 12 futuros. Todos se registraron como catálogo; ningún futuro recibió concesiones iniciales. Las concesiones aprobadas activas sí se cargaron aunque los evaluadores aún no existan: carga y activación son etapas distintas.

### 16.4. Exclusiones y traducciones

Se excluyeron las asignaciones No, toda concesión individual SA y 14 positivos correspondientes a permisos F. También se excluyeron seis positivos PC-AUX: tipo_clientes.view para Ingeniero; autorizaciones.view para A/I/C; usuarios.selectors.view para A/I. Cinco de estos seis son además F; las exclusiones se solapan y no deben sumarse dos veces. No hay positivos PC-3/PC-4 aprobados que cargar. R-5/6/7 sí se incluyeron.

Los P/V se tradujeron por dominio: remitos normales frente a internos propios, alertas emitidas/recibidas, notas de cliente vinculado y listas asociadas, además de propiedad Cliente y vínculos técnicos. Archivos heredan el alcance del padre y conservan restricciones de estado/campos R-*; una política compuesta no habilita reemplazos, borrados o estados denegados.

El selector de usuarios de Ingeniero sigue con contrato/política pendiente en el manifiesto, marcado sin traducción operativa y excluido por PC-AUX/F; no se inventó otra política. No existe una concesión aprobada activa sin traducción. No se utilizó GLOBAL como fallback.

### 16.5. Pruebas y compatibilidad

Pasaron **92/92 pruebas**: 59 existentes, 14 de expansión y 19 nuevas. Se ejecutaron verificaciones MySQL de estado final, IDs, collation, scopes, duplicados, metadata y preservación de cuentas/UserRoles; consultas ORM de asociaciones y clave compuesta; repetición normal de ambas migraciones registradas como no-op.

La inspección de sync({alter:false}) no planificó DDL. El arranque real de server.js se verificó en proceso/puerto de prueba con barrera contra escrituras, GET / devolvió 200/ok y el proceso se detuvo. Después se comprobó que tablas, columnas, índices y FK seguían idénticos al preflight y que las 233 concesiones no cambiaron. El arranque no carga ni repone grants.

Consumidores legacy encontrados: migración histórica de auditoría y comentario del router; no había lector operativo frontend/script que dependiera del nombre antiguo. La autorización de GET /audit-logs sigue usando verifyRole(Administrador), sin leer RolePermissions. La compatibilidad se limitó a normalizar el alias a audit.view en el módulo v1; no se añadió una segunda fila ni unión de grants legacy/canónicos.

En pruebas aisladas se verificaron los cinco casos de alias, rechazo de estados reales alternativos no aprobados, rollback previo al commit, commit confirmado con metadata pendiente, no reposición de revocaciones, conservación/rechazo seguro de personalizaciones y down inseguro. No se revocaron permisos reales para probar recuperación. Login se simuló con usuario sintético y firma reemplazada por un marcador no válido como JWT; conservó su payload de rol. verifyRole conservó auditoría solo para Administrador y denegó el rol Superadmin sin bypass.

No se ejecutaron login ni HTTP autenticados sobre cuentas reales por falta de sesión/credenciales de prueba autorizadas. La continuidad HTTP autenticada no se presenta como probada; la evidencia es código sin cambios, pruebas aisladas y consultas ORM reales.

### 16.6. Recuperación y etapa 2.3

Cada unidad es DML transaccional, con validación de estado previo y postcondiciones dentro de la transacción. Si el DML confirma pero falla SequelizeMeta, mantener detenidos los escritores, comprobar estado exacto y completar una recuperación controlada; no ejecutar toda la carga para reponer ausencias. La unidad reconoce su postestado exacto para un no-op de recuperación. Si hubo revocación/personalización posterior o un estado ambiguo, se bloquea antes de modificarlo. Una ejecución normal registrada se omite por metadata.

Ambos down bloquean explícitamente la reversión automática. No se eliminan roles, códigos, permisos o grants potencialmente utilizados ni se restaura una instantánea sobre cambios posteriores. La recuperación administrativa exige respaldo, ventana y reconciliación de datos/metadata; no hay seeder de arranque.

**Etapa 2.2 completada en desarrollo**, sin activar RBAC ni Data Scoping. Para 2.3 quedan los escritores y controles pendientes de 15.6: generación/inmutabilidad de códigos, campos/PK de grants, validación central y protección de identidades/cuentas reservadas antes de cualquier bootstrap o bypass. Los escritores heredados todavía requieren proteger asignación, edición y borrado de SUPERADMIN; la fila sin usuarios no equivale a tener esos controles implementados.

Persisten sin reparación el UserRole huérfano, los seis vínculos ClienteIngenieros y el propietario comercial observado. UNIQUE/FK/NOT NULL, evaluadores, enforcement, bootstrap, cambios de UserRoles/frontend y producción permanecen fuera de esta entrega.

## 17. Etapa 2.3.A — Escritores y seguridad administrativa (2026-12-29)

### 17.1. Entrega y módulos operativos

Se implementaron los controles administrativos previos al bootstrap, manteniendo las cinco tablas y la alternativa B. Las secciones históricas anteriores describen sus respectivas entregas; las advertencias de 16.6 sobre escritores pendientes quedan resueltas por esta sección. La matriz funcional sigue siendo exclusivamente authorization-design.md, sección 3.29, sin modificaciones en esta etapa.

| Archivos creados | Responsabilidad |
|---|---|
| src/authorization/administrativePolicy.js | Identidades, formato canónico, alias, compatibilidad declarativa y techo conservador derivado de los datos V1 |
| src/services/AdministrativeSecurityService.js; src/services/administrativeSecurity.js | Servicio inyectable y composición con modelos/auditoría; lecturas vigentes, autorización administrativa, delegación y transacciones |
| src/services/CommercialAccountService.js; src/services/commercialAccounts.js | Provisión fija Cliente, conversión, cierre de vías alternativas de identidad y baja lógica |
| src/controllers/administrativeHttp.js | IDs consistentes, errores sin SQL/datos sensibles y auditoría de rechazos previos al servicio |
| src/authorization/administrativePolicy.test.js | Siete pruebas unitarias/contratos sin persistencia |
| src/authorization/administrativeSecurity.mysql.test.js | Veintiséis escenarios sintéticos de integración y HTTP |
| src/authorization/runAdministrativeMysqlTests.cjs | Verificación del destino, esquema desechable, comparación de contenido/DDL y limpieza |
| src/authorization/verifyAdministrativeStartup.js | Arranque real protegido por barrera de solo lectura e identidad verificada |

Archivos existentes modificados: src/controllers/{roles,permissions,role_permissions,user_roles,users,clients,prospectos}.js; src/routes/index.js; src/services/{AuditLogService,modelAuditHooks}.js; src/services/model/userService.js; src/scripts/{createUsersForClientesSinUsuario,importClientesFromCsv}.js; este documento. No se modificaron modelos, migraciones, dependencias, configuración, frontend ni los otros documentos durante esta etapa. Se conservaron sus cambios preexistentes.

El módulo operativo importa únicamente datos declarativos V1; no importa ni ejecuta los validadores/escritores históricos de inicialización. No impone cantidades de filas ni restaura concesiones revocadas. Admite roles personalizados, permisos nuevos como catálogo y subconjuntos revocados de concesiones. Un permiso nuevo necesita un contrato de compatibilidad incorporado por una entrega de código antes de recibir concesiones. Se distinguen permiso registrado en catálogo, contrato registrado, política definida, compatibilidad, evaluador implementado y habilitación operativa. Estos dos últimos permanecen desactivados para el enforcement general.

### 17.2. Escritores identificados y resultado

La búsqueda se limitó a escrituras directas, operaciones de instancia, helpers de asociaciones y SQL sobre identidades/cuentas y tablas RBAC. No constituye una nueva auditoría general.

| Escritor o entrada | Adecuación |
|---|---|
| roles.js: alta, edición, baja | Servicio central; solo SA; CUSTOM generado en backend con reintento y comprobación bajo collation física; codigo inmutable; baja paranoid sin cascadas y rechazo de relaciones |
| permissions.js: alta, edición, baja | Solo SA; nombre/descripcion correctos; permission_id correcto; identificador inmutable; formato/longitud/collation; alias AUDIT_READ no recreable; relaciones bloquean baja |
| role_permissions.js: alta, cambio de alcance, revocación | Par role_id/permission_id completo; scope explícito compatible; sin fallback GLOBAL, futuros ni grants SA; rutas continúan comentadas |
| user_roles.js: asignación y revocación | user_id real y par completo; sin sustitución implícita; duplicados rechazados; asignación común acotada; revocación solo SA |
| users.js: alta y edición | Actor autenticado vigente, capacidades actuales; cuenta+roles atómicos; edición no modifica roles; objetivos privilegiados protegidos; respuesta sin hashes/salts |
| clients.js: alta, edición y baja | Alta comercial central; edición rechaza campos de identidad/ciclo de vida y protege ingenieros/tipo/lista; baja lógica conserva cuenta, UserRoles y relaciones históricas |
| prospectos.js: conversión | Control vigente prospectos.convert; cuenta nueva y CLIENTE en la transacción; creador no tratado como titular; ingenieros conservados; invitaciones pendientes invalidadas |
| services/model/userService.js | Helper sin identidad administrativa verificable bloqueado; sin acceso a modelos ni contraseña fija |
| scripts/createUsersForClientesSinUsuario.js | Bloqueado antes de importar modelos o abrir conexiones; no ejecutado |
| scripts/importClientesFromCsv.js | Bloqueado antes de importar modelos o abrir conexiones; no ejecutado |
| Métodos internos de baja/restauración de Users | Servicio central, solo SA, bloqueo y auditoría; ningún nuevo endpoint habilitado |

No quedaron escritores operativos identificados que eludan estos controles. Los hooks de Users para bcrypt permanecen activos. Los otros consumidores de Users/Roles encontrados son consultas; los procesos históricos de migración no se alteraron ni ejecutaron. Las altas/ediciones de prospectos que solo escriben datos comerciales no se convierten en administradores de cuentas; no se amplió su autorización legacy.

### 17.3. Autorización, integridad y protocolo transaccional

La identidad del actor procede de req.user.id; cada operación resuelve todos sus roles vigentes desde la base por codigo. El JWT no determina los privilegios administrativos. SA se reconoce exclusivamente mediante su asignación vigente y su código inequívoco; no se creó el primero ni se incorporó su bypass de negocio.

Administrador requiere las capacidades actuales correspondientes y solo delega INGENIERO/CLIENTE. El techo se deriva de las asignaciones aprobadas activas de V1 y exige que cada concesión actual conserve exactamente su permiso y política permitidos; la revocación de concesiones es legítima. Además, el actor debe conservar la cobertura administrativa aprobada para cada permiso del resultado multirrol. No se comparan matemáticamente políticas ni se transfiere un alcance global entre permisos. Se deniegan autoasignación, roles personalizados/privilegiados y objetivos con cualquiera de esos roles; email y contraseña no permiten apropiarse de esas cuentas. Administrador no dispone de revocación o reemplazo genéricos.

Las mutaciones usan una transacción gestionada. Primero bloquean FOR UPDATE la única fila vigente codigo=SUPERADMIN; después leen/bloquean roles, usuarios afectados ordenados por ID, pares UserRoles, permisos y concesiones con orden estable, y los registros comerciales/referencias aplicables. Revalidan antes de escribir y registran la auditoría antes del commit. El mismo bloqueo serializa cambios de grants, delegaciones, altas, bajas/restauraciones y provisión comercial. No se usa en cada lectura de negocio.

El código SA no puede modificarse/eliminarse ni recibir grants individuales. Solo un SA vigente puede administrar esa identidad o sus asignaciones. Activo significa Users.deletedAt IS NULL, conforme al modelo paranoid; no existe un indicador adicional de activación. Se cuentan usuarios existentes no borrados con la asignación SA, no filas huérfanas ni cuentas soft-deleted. La última cuenta SA activa no puede eliminarse ni perder ese rol. Cero SA antes del bootstrap sigue siendo un estado permitido para administrar cuentas comunes.

Los nombres de roles reservados se mantienen durante la transición para no alterar verifyRole legacy basado en nombres; la nueva autorización usa codigo. Los permisos canónicos versionados no se borran por CRUD ordinario aunque no tengan grants: requieren mantenimiento versionado. Un permiso personalizado sin relaciones sí puede eliminarse. AUDIT_READ se normaliza solo como alias de audit.view, nunca como segunda capacidad.

AuditLogService ya propagaba fallos y aceptaba transaction. Se añadió la exclusión de claves hash. Los escritores centrales emiten eventos explícitos dentro de la transacción; una opción interna evita duplicarlos en hooks genéricos sin desactivar bcrypt. Se registra actor, objetivo, acción, código de rol/permiso y alcance cuando corresponden, y contexto HTTP mediante AsyncLocalStorage. Los cambios de credenciales se señalan sin guardar su contenido. Los rechazos se registran fuera del rollback, incluidos errores de validación HTTP; si no se puede auditar, la operación falla cerrada. No se registran contraseñas, hashes, salts, cookies ni JWT.

### 17.4. Provisión comercial y contratos pendientes

Alta directa: clientes.create y capacidades específicas para ingenieros, tipo o lista cuando se suministran; sin necesitar usuarios.create ni usuarios.roles.assign para la provisión fija. Se comprueban referencias vigentes, duplicados comerciales, identidad de ingenieros y techo seguro CLIENTE. Cliente, Users, UserRoles y vínculos se confirman juntos. Se generan contraseñas aleatorias fuertes, se conserva bcrypt y no se exponen credenciales.

DF-CONVERSION: solo la capacidad administrativa vigente prospectos.convert permite convertir. Clientes.user_id de un prospecto se trata como referencia al creador, nunca como prueba de titularidad. Se crea una cuenta nueva con email comercial no ocupado; si existe una cuenta con ese email, incluso soft-deleted, se devuelve 409 y no se reutiliza. La prueba inequívoca de titularidad para reutilización no tiene contrato implementado y queda bloqueada; tampoco se reasigna el caso real observado. La conversión conserva ClienteIngenieros e invalida invitaciones pendientes en la misma transacción.

DF-BORRADO: se conserva la validación de servicios asociados y se borra lógicamente solo Clientes. No se destruyen Users, UserRoles, ClienteIngenieros, notas ni alertas. El filtrado completo de recursos de clientes eliminados sigue dependiendo del Data Scoping posterior.

Las alertas y correos del alta se ejecutan después del commit. El resultado communications informa fallos de envío sin fingir un rollback de una cuenta ya confirmada. Las pruebas usan callbacks sintéticos, nunca canales reales. La conversión conserva su contrato sin envío nuevo; admite callback posterior al commit para integraciones autorizadas. No se diseñó un nuevo canal de activación, entrega o recuperación de credenciales en esta etapa.

Incompatibilidades frontend identificadas y no corregidas aquí: PUT /user que envía role_id recibe 400; la asignación explícita sigue en POST /user/role. El formulario de clientes reenvía el objeto completo con id/user_id/timestamps/objetos asociados: debe enviar solamente el contrato de datos editable; esos campos se rechazan, no se ignoran. Ingeniero no puede reenviar cambios de ingenieros/tipo/lista bajo la edición general. Los selectores administrativos de roles solo ofrecen los roles comunes seguros al Administrador. Se mantienen el login, verifyToken, la autorización legacy de auditoría y los selectores de negocio existentes; no hay un authorize general ni evaluadores de alcance nuevos.

### 17.5. Evidencia de pruebas y preservación

Pasaron las **92 pruebas anteriores** y **7 pruebas nuevas sin persistencia** (99/99 en la ejecución conjunta). Pasaron los **26 escenarios MySQL/HTTP** adicionales (27/27 en node:test contando el contenedor). Son 125 casos independientes; el contador agregado de node:test incluye además el contenedor MySQL.

Las pruebas nuevas de persistencia usaron exclusivamente esquemas aleatorios rbac_stage23a_test_<32 hex>, expresamente autorizados, con las 51 tablas clonadas vacías y datos sintéticos. Cada esquema fue eliminado y se verificó su ausencia. El archivo MySQL se omite si no recibe el marcador y destino sintéticos coincidentes. El runner verifica el hash del .env contra el manifiesto privado previo y UUID/versión/nombre real de la instancia; no confía en --env development ni imprime credenciales. No se ejecutaron migraciones, seeders históricos, bootstrap ni importadores masivos.

| Evidencia | Resultado y límite |
|---|---|
| Siete pruebas unitarias | Alias, separación de registro/habilitación, IDs, techos por operación, campos de cuenta, secretos y bloqueo estático de helpers/importadores |
| Veinticinco escenarios de servicio con MySQL real | Roles/grants/usuarios/comercial; collation física; multirrol; revocaciones legítimas; límites del actor; protección SA; atomicidad y auditoría |
| Carreras InnoDB con conexiones/transacciones distintas | Dos revocaciones simultáneas conservan un SA; delegación espera al cambio de alcance y lo rechaza tras revalidar; altas concurrentes no duplican email ni CUSTOM |
| Fallos inyectados con persistencia real | Fallo UserRoles y fallo de auditoría provocan rollback real; el rechazo permanece fuera de él. La causa se simula, no la transacción |
| Un escenario HTTP real | Cookies/JWT exclusivos de usuarios sintéticos; POST /user sin sesión devuelve 401; rol JWT manipulado no concede autoridad; Administrador vigente autorizado; SA por BD; permisos revocados efectivos en la siguiente solicitud; contexto HTTP auditado |
| Compatibilidad histórica | Las pruebas previas conservan login simulado y autorización legacy de auditoría; no se autenticó ninguna cuenta real |
| Arranque real server.js | Proceso aislado, puerto local efímero, conexión de solo lectura y barrera contra DML/DDL; sync({alter:false}) realizó 101 consultas de lectura incluyendo verificación UUID; GET / devolvió 200; cero DML/DDL |

La base original se consultó únicamente en modo de solo lectura. Se compararon hashes de contenido y SHOW CREATE TABLE de las **51 tablas** antes/después del ensayo y del arranque: sin cambios. Se conservan users=153, roles=4, permissions=174, user_roles=154, role_permissions=233 y SequelizeMeta=26. Permanecen cero SA activos, un UserRole huérfano, seis vínculos hacia tres clientes inexistentes y un propietario Administrador sin Cliente. No se reparó ni eliminó ninguno.

La comparación de archivos con el estado al iniciar la tarea conservó las migraciones históricas, todos los artefactos/dependencias V1, la matriz 3.29, los demás documentos, ambos .env y el frontend. No hubo acceso a producción, cambios de metadata de modelos ni instalación de dependencias.

### 17.6. Continuidad

La adecuación de escritores de 2.3.A queda completada; los importadores sin contexto confiable permanecen bloqueados. Puede prepararse **2.3.B**, con autorización específica, respaldo y conciliación de los huérfanos ya conocidos; este trabajo no la inicia. El caso de titularidad comercial exige decisión separada y no debe incluirse automáticamente en el saneamiento.

Para 2.3.C se requiere terminar y validar el saneamiento, repetir controles de duplicados/nulos/FK con el estado vigente y preparar restricciones versionadas reproducibles. Bootstrap, enforcement general, Data Scoping completo, adaptación frontend y producción siguen reservados para sus etapas. Los contratos de reutilización de cuentas y de activación/recuperación deben resolverse antes de habilitar esos flujos; su ausencia no deja un escritor alternativo abierto.

## 18. Etapa 2.3.B — Saneamiento autorizado ejecutado (2026-12-29)

**Estado: ejecutado y verificado en desarrollo.** La migración 20261229000003-cleanup-approved-orphans.cjs se ejecutó mediante Sequelize CLI y quedó registrada en SequelizeMeta. No se inicia 2.3.C ni se activan restricciones físicas, bootstrap, RBAC general o Data Scoping.

### 18.1. Autorización definitiva y mantenimiento

La primera preparación propuso retirar siete huérfanos. Durante su revisión se pidió conservar cliente_ingenieros(54,8), reduciendo provisionalmente el plan a seis. **La autorización posterior de ejecución revocó expresamente esa conservación y aprobó las siete claves originales**, solo mientras sus padres siguieran físicamente ausentes. El plan final incorpora (54,8) y contiene preservedOrphans=[]; las referencias a seis bajas y una excepción pertenecen a la preparación supersedida, no al estado actual.

Se trabajó en user-permission-v1. Antes de conectarse se verificó el hash del .env backend contra la referencia privada del desarrollo previamente confirmado; después se contrastaron UUID, versión MySQL y DATABASE(). La etiqueta --env development no fue la evidencia del destino. No se accedió a producción.

El diagnóstico previo confirmó exactamente los siete huérfanos y ninguna inconsistencia nueva; SequelizeMeta tenía 26 filas y la única migración pendiente era la autorizada. Se revalidaron las 51 tablas InnoDB, los puentes, scopes, duplicados y nulos. Los padres se consultaron sin filtrar deletedAt: soft-delete no se considera inexistencia física.

Para la ventana real de mantenimiento se comprobó que no hubiera servidor Node backend ni tareas programadas escritoras identificadas; el proceso Node de Codex era una herramienta, no el backend. SQLyog ya estaba cerrado. Se pausaron temporalmente dos procesos php-cgi y dos Nginx locales, sin cerrarlos, para impedir escrituras HTTP durante la operación. Antes y después de la CLI se verificaron cero sesiones MySQL ajenas, cero transacciones ajenas, cero eventos habilitados y cero canales de réplica escritores. Los cuatro procesos se reanudaron correctamente en finally tras la verificación; no se dejó un servicio detenido.

### 18.2. Siete registros eliminados y evidencia previa

| Tabla | Clave completa eliminada | Valores restantes respaldados | Evidencia física previa |
|---|---|---|---|
| user_roles | user_id=67, role_id=3 | Sin otras columnas | users.id=67 inexistente; roles.id=3 existente, codigo=CLIENTE |
| cliente_ingenieros | cliente_id=54, user_id=8 | es_principal=0 | clientes.id=54 inexistente; users.id=8 existente |
| cliente_ingenieros | cliente_id=54, user_id=9 | es_principal=1 | clientes.id=54 inexistente; users.id=9 existente |
| cliente_ingenieros | cliente_id=54, user_id=10 | es_principal=0 | clientes.id=54 inexistente; users.id=10 existente |
| cliente_ingenieros | cliente_id=100, user_id=9 | es_principal=1 | clientes.id=100 inexistente; users.id=9 existente |
| cliente_ingenieros | cliente_id=100, user_id=10 | es_principal=0 | clientes.id=100 inexistente; users.id=10 existente |
| cliente_ingenieros | cliente_id=112, user_id=119 | es_principal=1 | clientes.id=112 inexistente; users.id=119 existente |

Se retiró una fila de UserRoles y seis de ClienteIngenieros, incluida (54,8). No se eliminaron ni modificaron usuarios, clientes, roles, permisos, concesiones o relaciones válidas; tampoco se inventaron padres o concedieron roles.

De los 65 vínculos originales a Administradores sin Ingeniero, uno era precisamente el huérfano (54,8). Se conservaron íntegramente los **64 vínculos válidos restantes**, comparándolos por sus valores, no solamente por cantidad. El propietario comercial Administrador sin Cliente sigue sin cambios y requiere su decisión comercial independiente. Las relaciones históricas con padres soft-deleted se conservaron; en la base original el diagnóstico encontró cero casos de ese tipo y las pruebas sintéticas sí los ejercitaron.

### 18.3. Archivos modificados y ejecución selectiva

Solo se modificaron estos cinco archivos existentes durante esta ejecución:

| Archivo | Cambio |
|---|---|
| src/authorization/orphan-cleanup-plan-v1.json | Siete claves autorizadas; (54,8) incorporado; sin excepciones conservadas |
| src/authorization/orphanCleanup.test.cjs | Contrato definitivo de siete registros |
| src/authorization/orphanCleanup.mysql.test.cjs | Siete bajas, 64 vínculos válidos a Administradores y prueba real de CLI selectiva |
| src/scripts/prepareOrphanCleanup.cjs | Diagnóstico de migraciones pendientes y estado de mantenimiento mediante solo lectura |
| docs/authorization-data-model.md | Esta sección y estado general actualizado |

La migración CJS y el motor orphanCleanup.cjs existentes se reutilizaron sin modificar su código. No se crearon otras migraciones, servicios ni abstracciones; no se alteraron artefactos históricos V1, registro de políticas, matriz funcional, frontend o configuración. Se preservaron los cambios preexistentes.

La huella del plan ejecutado es c856fc0e29f50eb656f3b394fb5744b53e1cb6976593e123d97f0f3ea7b0be23. En el proceso exclusivo de CLI se suministraron RBAC_ORPHAN_CLEANUP_APPROVAL con esa huella, RBAC_ORPHAN_CLEANUP_MAINTENANCE=CONFIRMED_WRITERS_STOPPED y las rutas privadas del paquete/checksum nuevos. No se persistieron estas variables en .env.

Se ejecutó el equivalente a:

```text
node node_modules/sequelize-cli/lib/sequelize db:migrate --env development --name 20261229000003-cleanup-approved-orphans.cjs
```

--name seleccionó exclusivamente esa migración. La CLI terminó con código 0; no se ejecutaron otras migraciones ni eliminaciones manuales. La verificación completa finalizó el **2026-12-29 a las 17:07:52 UTC**. SequelizeMeta conserva las 26 entradas previas y agrega únicamente el nombre anterior.

La migración gestionó una transacción REPEATABLE READ: bloqueo FOR UPDATE inicial sobre la única fila vigente SUPERADMIN; lecturas/bloqueos ordenados de padres y puentes; validación del plan, identidad, respaldo y estado vigente; revalidación física inmediata del padre antes de cada DELETE por clave completa; exactamente una fila afectada por operación; postcondiciones y huellas antes del commit. Cualquier error revierte. No se utilizó LOCK TABLES ni DDL dentro de la migración.

El protocolo sigue bloqueando nuevos huérfanos no autorizados, nulos, duplicados, scopes inválidos, valores cambiados y padres recuperados, incluso soft-deleted. Un padre recuperado aborta todo antes de borrar. La reejecución con candidatos ya ausentes admite no-op y no repone relaciones.

**Congelación tras la ejecución:** la migración aplicada, orphanCleanup.cjs, orphan-cleanup-plan-v1.json y sus dependencias históricas ya no deben modificarse retroactivamente. Cualquier cambio posterior exige otra entrega/versionado; no reponer automáticamente concesiones o relaciones.

### 18.4. Respaldo nuevo, evidencia privada y recuperación

Se creó **otro paquete privado de siete registros**, después de abrir la ventana de mantenimiento, con nombre rbac-stage23b-execution-180ec8d8e664ddbbcb0d9f36ef419b02. No se reutilizó el paquete anterior de seis. Los respaldos anteriores permanecen conservados.

El paquete está fuera del workspace, bajo el directorio privado de respaldos del usuario. Su ACL se restringió y verificó para el SID del usuario y SYSTEM. records.json contiene las filas completas de los puentes, identidad, huella del plan y huellas de datos/esquema; records.sha256 se releyó y verificó antes de la CLI. No se almacenaron contraseñas ni filas completas de Users/Clientes; sus contenidos solo intervienen en huellas privadas. No se incorporó ningún respaldo real al repositorio.

Se conservaron además target-reference.json, execution-before.json, sequelize-cli.log, execution-observed.json y execution-verified.json. Estos últimos documentan metadata, conteos, claves eliminadas y controles antes/después. La ubicación local se entrega al responsable; la migración no depende de una ruta absoluta Windows ni del respaldo de esta máquina.

El down continúa bloqueado: no restaura automáticamente referencias inválidas. Una recuperación requiere autorización independiente, mantenimiento, identidad verificada, checksum íntegro, revisión de claves y valores completos y una transacción que no sobrescriba pares existentes. Antes de las FK podría reintroducirse conscientemente una relación original todavía huérfana únicamente con esa decisión expresa. Después de incorporar FK, restaurar una referencia aún inválida puede fallar: no desactivar foreign_key_checks ni inventar padres; conservar evidencia y resolver mediante recuperación legítima del padre o procedimiento excepcional versionado y autorizado.

En un destino futuro se exige preflight propio, referencia de identidad/configuración aprobada, nuevo respaldo local y autorización de despliegue para las claves exactas. No hay condiciones operativas basadas en la cantidad de usuarios/clientes de desarrollo. Padres recuperados, nuevos huérfanos o datos divergentes bloquean; no se remapean IDs ni se amplía la lista automáticamente. No se accedió a producción en esta entrega.

### 18.5. Pruebas previas aprobadas

- **106/106 pruebas sin persistencia:** 99 anteriores pertinentes y las siete unitarias de saneamiento adaptadas al plan definitivo.
- **19/19 escenarios MySQL reales:** 20/20 en node:test contando el contenedor. Eliminación exacta de siete; conservación de 64 vínculos válidos a Administradores, padres soft-deleted, propietario comercial e historial; 174 permisos y 233 concesiones; no-op, ausencia parcial, nuevos huérfanos/scopes inválidos, padres recuperados, valores cambiados, paquete/destino erróneos y falta de aprobación.
- La prueba de CLI ejecutó realmente db:migrate --name sobre datos sintéticos, comprobó que solo se agregara esa entrada a SequelizeMeta y luego verificó no-op por el motor. No se ejecutaron migraciones históricas para inicializar el ensayo.
- **Concurrencia InnoDB real:** dos saneamientos simultáneos producen siete bajas y luego no-op; un padre recuperado por otra conexión antes de su bloqueo se conserva y provoca rechazo seguro.
- **Fallos inyectados con transacciones reales:** fallo al tercer DELETE y recuento afectado inesperado provocan rollback íntegro. La causa se simula, no el rollback.
- Los ensayos persistentes utilizaron esquemas aleatorios desechables con las 51 tablas vacías y datos sintéticos; se eliminaron y se verificó su ausencia. Antes de la ejecución original, el runner confirmó que los ensayos no habían cambiado contenido ni DDL de desarrollo.

No se procedió hasta que todas las pruebas pasaron. No se enviaron comunicaciones ni se autenticaron cuentas reales. Los tests y diagnósticos no activan middleware general, Data Scoping o funcionalidades posteriores.

### 18.6. Resultados y validación posterior

| Tabla o indicador | Antes | Después verificado |
|---|---:|---:|
| users | 153 | 153 |
| roles | 4 | 4 |
| permissions | 174 | 174 |
| user_roles | 154 | 153 |
| role_permissions | 233 | 233 |
| clientes | 136 | 136 |
| cliente_ingenieros | 270 | **264** |
| SequelizeMeta | 26 | **27** |
| Vínculos válidos a Administradores sin Ingeniero | 64, más el huérfano (54,8) | 64 |
| Huérfanos físicos UserRoles / RolePermissions / ClienteIngenieros | 1 / 0 / 6 | **0 / 0 / 0** |

Dentro de la ventana se compararon las huellas de contenido y SHOW CREATE TABLE de las 51 tablas con el paquete previo. Para los dos puentes afectados se reconstruyeron únicamente en memoria las siete filas respaldadas, obteniendo exactamente las huellas previas; no hubo INSERT de recuperación. SequelizeMeta se contrastó por la lista completa de nombres: las 26 entradas anteriores más la única migración autorizada. El resto de datos, incluidos usuarios, catálogo, concesiones, clientes, auditoría e historial, permanece idéntico.

Las **51 definiciones físicas permanecen sin cambios**. No se agregaron FK, índices, UNIQUE ni NOT NULL. UserRoles/RolePermissions mantienen PK y UNIQUE redundantes; ClienteIngenieros mantiene su UNIQUE sin PK explícita. codigo y scope_code siguen nullable. La inspección final de las siete tablas relevantes conserva 53 columnas, 14 entradas de índices y cero FK salientes.

El diagnóstico final independiente, de solo lectura, confirmó metadata=27 y ninguna migración pendiente; cero huérfanos, nulos relevantes, pares duplicados y scopes incompatibles; cero referencias clientes.user_id a padres inexistentes. También se comprobaron ausencia de códigos de rol o nombres de permisos nulos/vacíos/duplicados bajo su collation. El único propietario comercial Administrador sin Cliente permanece sin modificación.

### 18.7. Condiciones para 2.3.C y límites de la entrega

**Las precondiciones de datos de este saneamiento están satisfechas para preparar 2.3.C.** La excepción (54,8) ya no queda pendiente ni bloquea por sí misma la FK ClienteIngenieros→Clientes. Antes de incorporar restricciones deben repetirse las comprobaciones con el estado vigente, preparar migraciones versionadas, respaldo y mantenimiento propios y obtener la autorización de esa etapa. No se añadieron restricciones en esta ejecución.

Los 64 vínculos a Administradores son relaciones físicas válidas y no requieren concederles Ingeniero ni borrarlos. El propietario comercial Administrador sin Cliente continúa como asunto funcional independiente; no es un huérfano físico ni justifica reasignar cuentas.

No se ejecutó bootstrap, no se activó RBAC general o Data Scoping, no se modificó el frontend ni se desplegó en producción. No se realizaron commit, push o merge automáticos.

## 19. Etapa 2.3.C — Integridad física ejecutada (2026-12-30)

**Estado: implementada, ejecutada y verificada exclusivamente en desarrollo.** Referencia de cierre de 2.3.B y HEAD inicial comprobado: a2ef2b658614f301a40f30d58ecc8a8866e0a448; rama user-permission-v1. No se inició 2.4 ni se activaron RBAC general o Data Scoping.

### 19.1. Diagnóstico, alcance y mantenimiento

Se verificaron el hash del .env backend contra la referencia privada de desarrollo previamente confirmada, UUID real del servidor, versión y DATABASE(). --env development no se utilizó como prueba suficiente del destino. MySQL 8.0.30, tablas InnoDB, IDs INT signed, 27 entradas previas en SequelizeMeta y ninguna migración pendiente antes de preparar esta etapa.

El preflight revalidó tipos, longitudes, nulabilidad, defaults, charsets, collations, índices completos/prefijos, PK/UQ y FK. Se comprobaron cero huérfanos físicos, duplicados relevantes, NULL en codigo/scope_code, identificadores inválidos/vacíos y scopes incompatibles con cada permiso. La comparación de unicidad utiliza GROUP BY bajo la collation física real, incluyendo roles soft-deleted. No se repararon ni reclasificaron datos.

Se conservaron los 64 vínculos válidos a Administradores sin Ingeniero y el único propietario comercial Administrador sin Cliente. Ese propietario es una cuestión funcional independiente, no un huérfano ni una razón para asignarle roles.

La ventana efectiva pausó temporalmente dos procesos php-cgi y dos Nginx, sin cerrarlos; no había backend Node ni SQLyog activos ni tareas programadas escritoras identificadas. Antes y después de la CLI se verificaron cero sesiones/transacciones MySQL ajenas, cero eventos habilitados y cero canales de réplica escritores. Los cuatro procesos se reanudaron correctamente en finally. foreign_key_checks permaneció en 1; no se desactivó tampoco en los ensayos.

Las siete tablas involucradas ocupaban aproximadamente 229.376 bytes de datos e índices según estadísticas InnoDB; no se usó TABLE_ROWS como conteo exacto. Había 781.886.582.784 bytes libres en la unidad del datadir y se reservó un margen mínimo de 64 MiB para copia/backup. Los ALTER podían reconstruir tablas y bloquear escritores. Las dos ejecuciones CLI duraron aproximadamente 3,501 s y 2,760 s; los tiempos son evidencia local, no una garantía para producción.

### 19.2. Columnas y unicidad incorporadas

| Objeto | Definición final | Nombre físico |
|---|---|---|
| roles.codigo | VARCHAR(64), CHARACTER SET ascii, COLLATE ascii_bin, NOT NULL, sin default, UNIQUE completo | rbac_uq_roles_codigo |
| permissions.nombre | UNIQUE completo; conserva VARCHAR(100), utf8mb3_general_ci, IDs y descripciones | rbac_uq_permissions_nombre |
| role_permissions.scope_code | VARCHAR(64), CHARACTER SET ascii, COLLATE ascii_bin, NOT NULL, sin default | Sin índice UNIQUE ni FK de política |

La unicidad de codigo incluye filas soft-deleted. No se agregó UNIQUE a roles.nombre ni clientes.user_id. No se recreó AUDIT_READ. No hay default GLOBAL/NOT_APPLICABLE, ENUM nuevo, tabla de políticas ni CHECK que duplique el registro backend. La compatibilidad del scope y la autorización funcional siguen dependiendo del backend.

### 19.3. Siete FK aprobadas

Todas utilizan **ON DELETE RESTRICT / ON UPDATE RESTRICT**, sin CASCADE ni SET NULL nuevos.

| Nombre físico | Referencia |
|---|---|
| rbac_fk_user_roles_user | user_roles.user_id → users.id |
| rbac_fk_user_roles_role | user_roles.role_id → roles.id |
| rbac_fk_role_permissions_role | role_permissions.role_id → roles.id |
| rbac_fk_role_permissions_permission | role_permissions.permission_id → permissions.id |
| rbac_fk_cliente_ingenieros_cliente | cliente_ingenieros.cliente_id → clientes.id |
| rbac_fk_cliente_ingenieros_user | cliente_ingenieros.user_id → users.id |
| rbac_fk_clientes_user | clientes.user_id → users.id |

clientes.user_id continúa nullable. Las FK validan existencia física, incluidos padres con deletedAt informado; no cambian cardinalidad ni permisos. Las FK preexistentes de otros módulos permanecen idénticas.

### 19.4. Índices y objetos preservados

| Nombre físico | Columnas | Resultado local |
|---|---|---|
| rbac_ix_user_roles_role_user | role_id, user_id | Creado, no único |
| rbac_ix_role_permissions_permission_role | permission_id, role_id | Creado, no único |
| rbac_ix_cliente_ingenieros_user_cliente | user_id, cliente_id | Creado, no único |
| rbac_ix_clientes_user_tipo_deleted | user_id, tipo_registro, deletedAt | Creado, no único |

Se crearon estos cuatro porque el diagnóstico no encontró equivalentes adecuados. La migración admite reutilizar índices equivalentes de otro nombre, sin duplicarlos ni apropiarse de ellos para down.

Se conservaron PK(user_id,role_id), PK(role_id,permission_id), sus UNIQUE redundantes y UNIQUE(cliente_id,user_id) de ClienteIngenieros. No se reconstruyeron PK ni se creó una PK o ID artificial para ClienteIngenieros. Las limpiezas opcionales propuestas históricamente en sección 3 no forman parte de esta entrega.

### 19.5. Migraciones y recuperación de DDL

| Archivo nuevo | Operación / estado |
|---|---|
| src/migrations/20261230000001-enforce-rbac-identifiers.cjs | Dos NOT NULL, dos UNIQUE y cuatro índices; ejecutada por CLI |
| src/migrations/20261230000002-enforce-rbac-foreign-keys.cjs | Siete FK RESTRICT; ejecutada por CLI |
| src/authorization/rbac-integrity-v1.cjs | Definiciones físicas, precondiciones, validación de objetos, up/down recuperables |
| src/authorization/rbacIntegrity.test.cjs | Siete pruebas unitarias de gates y contratos físicos |
| src/authorization/rbacIntegrity.mysql.test.cjs | Diecisiete escenarios MySQL y escritores/arranque |
| src/authorization/runRbacIntegrityTests.cjs | Destino verificado, clones vacíos, pruebas y preservación de desarrollo |

La CLI se ejecutó dos veces con db:migrate --env development --name <archivo>, seleccionando únicamente los archivos anteriores. Ambos terminaron con código 0; verificación completa al **2026-12-30 13:52:42 UTC**. No se ejecutaron migraciones ajenas a 2.3.C.

Las entradas se protegen mediante RBAC_INTEGRITY_APPROVAL —huella de las definiciones de esta versión—, RBAC_INTEGRITY_MAINTENANCE=CONFIRMED_WRITERS_STOPPED y RBAC_INTEGRITY_TARGET con la identidad verificada. Se suministraron solo a los procesos CLI, sin modificar .env. Los controles no sustituyen la detención real de escritores ni el respaldo.

Cada migración valida todos los objetos existentes y los datos antes del primer ALTER, verifica cada definición después de aplicarla y compara huellas de los siete modelos involucrados. Un objeto del nombre previsto con definición incompatible provoca rechazo; no se elimina ni reemplaza automáticamente. Los cambios ya compatibles se reconocen para reanudar una ejecución parcial. No se imponen cantidades globales de usuarios/clientes/roles.

**No existe una transacción global de DDL:** MySQL confirma ALTER TABLE implícitamente. Ante fallo, mantener mantenimiento, inspeccionar el estado físico y logs de cada paso y reejecutar controladamente la migración pendiente si los objetos son compatibles. La CLI podrá completar la metadata tras reconocer un postestado correcto; no editar SequelizeMeta manualmente para ocultar un fallo.

Los down retiran únicamente objetos con los nombres propios de esta entrega. Bajar primero la migración de FK y después la de columnas/índices; se rechaza el orden inverso o quitar un índice necesario sin cobertura preservada para una FK. Se preservan índices/FK equivalentes ajenos. Se restaura la nulabilidad anterior de codigo/scope_code, conservando VARCHAR(64), ascii/ascii_bin y sus valores; no se borran columnas ni filas, ni se recrean huérfanos. up/down y fallos intermedios se ensayaron solo en esquemas sintéticos; no se ejecutó down sobre desarrollo.

Las dos migraciones y rbac-integrity-v1.cjs quedan congelados tras su aplicación; futuras correcciones requieren nuevo versionado. Las migraciones previas, el plan de 2.3.B, orphanCleanup.cjs y los artefactos/registros V1 históricos conservaron sus hashes.

### 19.6. Modelos y arranque

| Archivo existente modificado | Adecuación |
|---|---|
| src/models/roles.js | codigo obligatorio y UNIQUE técnico nombrado |
| src/models/permissions.js | UNIQUE técnico nombrado de nombre |
| src/models/role_permissions.js | scope_code obligatorio e índice inverso |
| src/models/user_roles.js | Índice inverso, PK compuesta intacta |
| src/models/clientesIngenieros.js | Índice inverso, UNIQUE previo y ausencia de ID/PK artificial intactos |
| src/models/clientes.js | Índice compuesto de propietario/tipo/deletedAt, propietario nullable |
| server.js | Retirado db.sync del arranque; estructura exclusivamente por migraciones |
| src/authorization/verifyAdministrativeStartup.js | Exige cero llamadas a sync y barrera de solo lectura |
| src/models/rbacExpansion.test.js | Aserciones de modelos actuales adaptadas; pruebas de DDL histórico nullable intactas |
| docs/authorization-data-model.md | Esta sección y estado general |

Se conservaron aliases y asociaciones, constraints:false, timestamps, paranoid, hooks bcrypt/auditoría y serialización. No se activaron constraints:true indiscriminadamente ni cascadas ORM. Las collations por columna son responsabilidad de las migraciones, no de un sync regenerado desde modelos.

Retirar sync evita que la metadata de índices provoque DDL adicional al arrancar —por ejemplo, crear un índice duplicado cuando otra instancia reutiliza uno equivalente con distinto nombre—. El despliegue debe aplicar sus migraciones antes de iniciar la aplicación. No se introdujeron dependencias ni nuevas tablas.

### 19.7. Respaldo privado y límites de recuperación

Se creó el directorio privado rbac-stage23c-b23172a2c1feb6b19ddd474f1c772f82, fuera del repositorio y con ACL restringida al usuario y SYSTEM, reutilizando la preparación segura existente. Los respaldos previos permanecen conservados.

Se guardaron el esquema anterior completo por SHOW CREATE TABLE, metadata de las 51 tablas, huellas/conteos, 27 entradas previas de SequelizeMeta, estado de mantenimiento y un dump de datos de **5.250.279 bytes**. Se usó mysqldump 8.0.30 con snapshot transaccional, INSERT por fila y columnas completas. Se conciliaron los INSERTs de cada tabla con sus conteos exactos y se verificó SHA-256 releyendo el archivo.

El dump no contiene instrucciones para desactivar foreign_key_checks/unique_checks. La credencial temporal privada de conexión se eliminó al terminar la exportación. El respaldo de datos contiene valores reales sensibles necesarios para recuperar la base; no se imprimieron ni incorporaron al repositorio.

Se conservaron estados/logs de ambas CLI, esquema y huellas posteriores, prueba de arranque y execution-verified.json. Se comprobó que no existen vistas, triggers, eventos o rutinas adicionales que faltaran en la captura; auxiliary-schema.json lo registra. backup-manifest.json reúne y verifica checksums de 20 archivos privados. La ubicación local se entrega al responsable, no se convierte en una dependencia de las migraciones.

La comprobación del backup cubrió integridad, contenido por conteos y definiciones; **no se restauraron datos reales en los ensayos**. Para una recuperación catastrófica autorizada: preparar un entorno vacío, crear tablas/índices a partir del esquema respaldado posponiendo sus FK, cargar el dump y reinstalar las FK originales con checks activos, verificando huellas antes de usar esa instancia. No cargarlo indiscriminadamente sobre la base existente ni desactivar validaciones.

Si solamente se requiere recuperar un DDL parcial, la primera opción es continuar up desde el estado compatible inspeccionado; una reversión autorizada usa down en el orden indicado y no necesita modificar datos. Ningún mecanismo promete rollback atómico global de varios ALTER.

### 19.8. Pruebas y evidencia

- **113/113 pruebas sin persistencia:** 106 anteriores pertinentes más siete nuevas de integridad. Las pruebas históricas de las migraciones V1 y del saneamiento se conservaron; solo se actualizaron las expectativas de los modelos actuales de 2.1.
- **17/17 escenarios MySQL:** 18/18 en node:test contando el contenedor. Se ejecutaron antes de migrar desarrollo y se repitieron después, incluidos scope_code sin default y los siete errores FK con los otros padres existentes para aislar cada referencia.
- Rechazo de codigo NULL/duplicado, incluyendo soft-deleted, nombres de permisos duplicados bajo collation, scope NULL/omitido y todas las referencias inexistentes.
- RESTRICT ante eliminación física y cambio de claves padre; bajas lógicas e historia conservadas; clientes.user_id NULL y dos clientes por propietario permitidos.
- Escritores administrativos de 2.3.A, bcrypt, asignación de roles, permisos/roles personalizados y provisión/conversión comercial transaccional correctos con FK activas. Fallo intermedio de provisión revierte y no comunica antes de commit; último SA sigue protegido por backend.
- DDL parcial confirmado en fundamentos, FK y down: error inyectado, estado parcial real inspeccionado y reejecución sin pérdida de datos. Se probó reutilización de índice ajeno, orden seguro de down, rechazo de objeto incompatible y precondiciones fallidas sin reparación.
- CLI selectiva, dos entradas de metadata y correspondencia de modelos/esquema. Arranque real con barrera de lectura: HTTP 200, syncCalls=0, DDL=0, DML=0.
- Clones vacíos de las 51 tablas y datos exclusivamente sintéticos, sin usar foreign_key_checks=0. Se reconstruyeron fielmente las FK originales del fixture después de crear todos sus padres vacíos; no se cambiaron las FK originales. Los esquemas desechables se eliminaron y se verificó su ausencia.

Los fallos se simularon para probar recuperación, pero los ALTER y las transacciones comerciales fueron reales dentro del ensayo. No se fabricaron sesiones de usuarios reales ni se enviaron comunicaciones reales.

### 19.9. Resultados finales y continuación

| Tabla | Antes | Después |
|---|---:|---:|
| users | 153 | 153 |
| roles | 4 | 4 |
| permissions | 174 | 174 |
| user_roles | 153 | 153 |
| role_permissions | 233 | 233 |
| clientes | 136 | 136 |
| cliente_ingenieros | 264 | 264 |
| SequelizeMeta | 27 | **29** |

Las huellas del contenido de las 50 tablas funcionales permanecen idénticas; SequelizeMeta conserva exactamente sus 27 nombres anteriores y agrega solo los dos archivos de 2.3.C. No se eliminaron, insertaron ni modificaron datos funcionales durante la ejecución original.

Se contrastó toda la metadata de columnas, índices y constraints del esquema: únicamente las dos nulabilidades, los dos UNIQUE, los cuatro índices y las siete FK previstos. Los otros objetos permanecen idénticos; no se agregaron índices implícitos adicionales ni se alteraron las FK de otros módulos. Los 64 vínculos a Administradores y el propietario comercial observado conservan sus valores.

El diagnóstico final confirma cero huérfanos físicos, duplicados, NULL restringidos, identificadores inválidos y scopes incompatibles; siete FK RESTRICT, dos UNIQUE completos, dos NOT NULL sin default y cuatro índices válidos. No quedan migraciones pendientes. El arranque real del backend se verificó después de aplicar las restricciones y conservó datos/esquema.

**Están dadas las condiciones de integridad y escritores para preparar 2.4 — Bootstrap del primer Superadmin.** Esa etapa requiere su propia autorización y selección explícita de cuenta; no se creó ni asignó el primero aquí. La cuestión comercial del propietario Administrador sin Cliente continúa separada y no impide las FK.

No hubo acceso a producción, cambios frontend, bootstrap, RBAC general, Data Scoping, commit, push o merge. El futuro despliegue productivo exige identidad y compatibilidad verificadas, respaldo propio, pruebas, mantenimiento y autorización independientes; las migraciones no dependen de IDs globales, cantidades locales, rutas Windows o respaldos de desarrollo.

## 20. Etapa 2.4.A — Preparación del primer Superadmin (2026-12-30)

### 20.1. Resultado y alcance autorizado

Se implementó un procedimiento CLI explícito para preparar y, únicamente con autorización posterior específica de **2.4.B**, ejecutar el bootstrap inicial. **No se seleccionó, planificó ni promovió ninguna cuenta real.** En desarrollo se ejecutó solamente el diagnóstico global de lectura. Las asignaciones realizadas durante las pruebas pertenecen exclusivamente a usuarios sintéticos de esquemas desechables.

Esta sección concreta el bootstrap previsto en las secciones 7, 8 y 16, reutiliza los controles de 17 y conserva las restricciones físicas de 19. No modifica la matriz 3.29 del diseño, los 174 permisos, las 233 concesiones de desarrollo, los códigos reservados ni los acuerdos de `authorization-functional-decisions.md`. No incorpora migraciones, seeders, endpoints, recuperación excepcional, enforcement RBAC general ni Data Scoping.

### 20.2. Arquitectura y reutilización

| Archivo | Responsabilidad |
|---|---|
| `src/scripts/bootstrapSuperadmin.js` | CLI con comandos y parámetros explícitos; verificación de configuración y destino; conexiones de lectura para diagnóstico/plan. |
| `src/services/SuperadminBootstrapService.js` | Estado, elegibilidad, plan, escritura transaccional, recibo de éxito y cierre definitivo del bootstrap inicial. |
| `src/authorization/superadminBootstrapProtocol.js` | Contrato de plan, fechas, identificación del operador y autorización firmada con Ed25519 mediante `node:crypto`. |
| `src/authorization/bootstrapArtifacts.js` | Archivos externos al workspace, permisos privados, verificación de ACL y creación sin sobrescritura. |
| `src/authorization/administrativeTransaction.js` | Transacción y mutex comunes sobre la fila `SUPERADMIN`. |
| `src/services/AdministrativeSecurityService.js` | Único cambio: delega su transacción/mutex ya existente al helper común. Conserva sus verificaciones de actor, delegación, último Superadmin y auditoría. |
| `src/authorization/superadminBootstrap.test.js` | Pruebas del protocolo con claves efímeras sintéticas. |
| `src/authorization/superadminBootstrap.mysql.test.js` | Escenarios transaccionales, concurrencia real, HTTP existente, CLI y arranque en esquema sintético. |
| `src/authorization/runSuperadminBootstrapTests.cjs` | Verifica desarrollo en lectura, clona estructura vacía con FK activas, ejecuta ensayos, compara desarrollo y elimina el esquema desechable. |

Se reutilizan `validId`, `fields`, `fail`, validación de códigos, modelos vigentes y `AuditLogService`. El bootstrap tiene una autorización externa específica porque todavía no existe un Superadmin que pueda autorizar la primera asignación: no utiliza `assignRole` con un actor ficticio ni reduce las restricciones del Administrador. El helper común únicamente extrae el bloqueo; no confiere capacidades.

La cuenta vigente es una fila de `Users` existente con `deletedAt IS NULL`, conforme a `paranoid:true`. No se inventa un campo `activo`. El rol se resuelve exclusivamente mediante `codigo='SUPERADMIN'`, único y no eliminado, independientemente de su ID/nombre. Debe tener cero filas en `RolePermissions`.

### 20.3. CLI y separación de modalidades

Ejecutar desde el backend. La sintaxis es:

```text
node src/scripts/bootstrapSuperadmin.js
node src/scripts/bootstrapSuperadmin.js --help

node src/scripts/bootstrapSuperadmin.js status --reference REF [--config ENV]

node src/scripts/bootstrapSuperadmin.js plan --reference REF [--config ENV] --user-id ID --operator OPERADOR --out PLAN [--ttl-seconds 600]

node src/scripts/bootstrapSuperadmin.js approve --reference REF --plan PLAN --private-key CLAVE --approved-by RESPONSABLE --user-id ID --confirm-plan UUID --acknowledge-warnings CODIGOS --out APROBACION

node src/scripts/bootstrapSuperadmin.js execute --reference REF [--config ENV] --plan PLAN --approval APROBACION --user-id ID --operator OPERADOR --confirm-plan UUID
```

`REF`, `ENV`, `PLAN`, `APROBACION` y `CLAVE` representan rutas; `ID`, `UUID`, `OPERADOR` y `RESPONSABLE` son valores explícitos, no valores preseleccionados. Si se omite `--config`, se utiliza el `.env` del backend; la opción permite una configuración aislada para pruebas sin editar ese archivo. No se admite ejecución implícita, parámetros desconocidos ni combinaciones de opciones entre comandos. Sin argumentos o con `--help` solo se imprime ayuda, sin importar modelos ni conectar a MySQL.

- **status:** verifica configuración e identidad, estado del rol, concesiones, asignaciones totales/activas y evidencia previa. No enumera cuentas candidatas ni selecciona objetivo; informa `targetSelected:false` y `executionAuthorized:false`.
- **plan:** requiere `--user-id` explícito; consulta el objetivo incluyendo bajas lógicas, roles actuales, referencias en `Clientes.user_id` y vínculos en `ClienteIngenieros`. Escribe solamente un archivo privado externo al workspace. No escribe en la base ni audita el diagnóstico. El plan contiene identidad/configuración/autoridad, UUID, operador, objetivo, instantánea revisable, advertencias y vencimiento.
- **approve:** operación local sin conexión a la base. El responsable revisa el plan exacto, confirma UUID e ID y reconoce todos sus códigos de advertencia separados por coma. Si no hubiera advertencias, el valor literal es `none`. Firma la aprobación con su clave privada, correspondiente a la clave pública de la referencia confiable; crea otro archivo privado sin sobrescribir.
- **execute:** valida autorización y parámetros antes de conectar; revalida todo dentro de la transacción. Reservado a 2.4.B. El hecho de disponer del comando no constituye autorización para ejecutarlo en desarrollo.

En `status` y `plan`, cada conexión MySQL se inicia con `SET SESSION TRANSACTION READ ONLY`. Su código solo consulta: no realiza DML/DDL, ni auditorías de éxito/rechazo, ni crea tablas/migraciones. La creación de un archivo de plan es una escritura de filesystem, no de base de datos. Los resultados de diagnóstico son observaciones; no sustituyen la revalidación bloqueada de ejecución.

### 20.4. Destino, confianza y aprobación

Se valida el SHA-256 de los bytes exactos de la configuración contra una referencia confiable externa y se compara `@@server_uuid`, `VERSION()` y `DATABASE()` antes de operar y dentro de la transacción de escritura. Las variables DB se leen directamente del archivo verificado, incluyendo puerto; no se toma un `DB_NAME` heredado como permiso para cambiar el destino. `NODE_ENV`/`--env development` no prueban qué instancia está conectada.

La referencia privada para 2.4.B tendrá este contrato, con valores verificados por el responsable:

```json
{
  "identity": {
    "uuid": "UUID exacto de la instancia autorizada",
    "version": "versión exacta verificada",
    "database_name": "esquema autorizado"
  },
  "environmentDigest": "SHA-256 de los bytes de ENV, 64 caracteres hexadecimales",
  "bootstrapAuthority": {
    "id": "referencia estable del responsable",
    "publicKey": "clave pública Ed25519 PEM/SPKI verificada fuera de banda"
  }
}
```

El ejemplo es descriptivo y no es una referencia válida ejecutable. El manifiesto privado de respaldo previamente verificado puede utilizarse para `status` sin autoridad; **no habilita planificar, aprobar ni ejecutar**. No se modificó ese manifiesto ni se configuraron claves o autoridades reales en 2.4.A.

La firma usa primitivas estándar de Node; no hay criptografía propia. Vincula el contenido íntegro del plan, su UUID, instancia, configuración, autoridad, cuenta y operador. La aprobación requiere fase `2.4.B`, aceptación de bootstrap inicial, identificador propio, responsable y todas las advertencias. El plan dura 600 segundos por defecto, configurable entre 60 y 900; la aprobación dura como máximo 600 segundos y nunca más que el plan. Se rechazan fechas inválidas, futuras más allá del margen de cinco segundos, vencimientos y alteraciones. Una referencia o versión/configuración distinta exige revisión nueva.

El operador combina una referencia declarada con la cuenta real del sistema operativo y hostname capturados por la CLI; el ejecutor debe coincidir con el plan. La identidad del responsable es la declarada por quien custodia la clave de la autoridad registrada, no una identidad de usuario CRM inferida.

Referencia, plan, aprobación y clave permanecen fuera del workspace. En Windows se verifican ACL limitadas al SID del ejecutor y SYSTEM; los nuevos directorios privados retiran herencia. En Unix se exigen permisos sin acceso de grupo/otros. Se siguen rutas reales y los archivos de salida usan creación exclusiva. No se sobrescriben archivos existentes ni se cambian ACL de directorios preexistentes arbitrarios. Los planes contienen datos personales mínimos de revisión y requieren custodia privada; las claves privadas no se incorporan al repositorio, argumentos, plan, aprobación ni auditoría.

**Límite de confianza:** la referencia y su clave pública deben registrarse/verificarse por el responsable fuera de banda antes de planificar, y protegerse frente a sustitución por el ejecutor. Una clave autogenerada y una referencia reemplazada unilateralmente no acreditan autorización organizativa. La firma acredita posesión de la clave confiable, no valida por sí sola quién debía ser responsable. Los privilegios de DBA/OS o la capacidad de sustituir código/clave/referencia permiten eludir la herramienta por otras vías; esto no es protección frente a un administrador hostil de la infraestructura. No se ofrece autorización productiva con una referencia de desarrollo.

### 20.5. Selección y revisión de la cuenta

El responsable del sistema debe proporcionar un ID positivo exacto y revisar la identidad de la cuenta activa. No se busca el primer Administrador, un email fijo, coincidencias de nombre, orden de alta o propietario comercial; no se crea ni modifica ninguna cuenta. Se conservan todos los roles previos, incluso relaciones históricas con roles eliminados, y se informa esa condición. Códigos inválidos, identidades de rol ambiguas o referencias no resolubles impiden continuar.

Advertencias revisables y firmadas: `LEGACY_LOGIN_FIRST_ROLE`, `EXISTING_ROLES`, `INACTIVE_ROLE_LINKS`, `COMMERCIAL_RELATIONS` y `CLIENT_ENGINEER_RELATIONS`, según corresponda. Una relación comercial no demuestra autorización ni obliga a agregar Cliente. En prospectos, `Clientes.user_id` puede representar al creador; el diagnóstico no lo interpreta como prueba de titularidad. No se reasignan propietarios, ingenieros, cuentas ni contraseñas. Un cambio posterior en la cuenta, roles o relaciones incluidas en la instantánea invalida la ejecución de ese plan y requiere revisar uno nuevo, siempre que siga siendo un bootstrap inicial admisible.

### 20.6. Transacción, concurrencia y postcondiciones

La ejecución utiliza una transacción administrada de Sequelize:

1. Bloquea con `FOR UPDATE` la fila identificada por `roles.codigo='SUPERADMIN'` y revalida su unicidad/vigencia. Es exactamente el mismo mutex que utilizan los escritores administrativos de 2.3.A mediante el helper extraído.
2. Revalida la firma y vigencia después de esperar el mutex y verifica nuevamente la identidad de la conexión.
3. Consulta/bloquea roles, relaciones, usuarios relevantes, concesiones, evidencia de auditoría y relaciones comerciales del objetivo. Incluye registros soft-deleted y revalida objetivo, cero concesiones del rol y estado inicial.
4. Contrasta la instantánea y advertencias con el plan aprobado. Ningún permiso de un JWT interviene en esta autorización.
5. Inserta exclusivamente `{user_id, role_id}` en `UserRoles`, con `administrativeAuditHandled:true` para evitar un segundo evento genérico de hooks. No se desactivan hooks de contraseña ni se modifica al usuario.
6. Registra `SUPERADMIN_BOOTSTRAP/SUCCESS` mediante `AuditLogService` en **la misma transacción**.
7. Relee y exige conservación de los roles previos, exactamente la relación adicional prevista, un único miembro inicial, cero concesiones individuales y un único evento de éxito de bootstrap.
8. Confirma únicamente si todas las postcondiciones se cumplen. Cualquier excepción, incluido fallo de auditoría, revierte la inserción.

Dos bootstrap concurrentes sobre cuentas diferentes se serializan por el mismo rol; el segundo observa el cierre del primero. La PK compuesta evita duplicados pero no reemplaza el mutex ni la validación de estado. La protección posterior del último Superadmin sigue en `AdministrativeSecurityService`, incluyendo bajas lógicas y revocaciones concurrentes.

Los deadlocks/timeouts se devuelven como `BOOTSTRAP_RETRY_REQUIRED`, sin reintento automático. Tras un rollback comprobado puede reintentarse explícitamente el mismo plan/aprobación vigente. Una desconexión o timeout de conexión puede dejar resultado de COMMIT incierto (`BOOTSTRAP_OUTCOME_UNCERTAIN`): consultar estado y reintentar únicamente la misma operación autorizada; no elegir otra cuenta ni concluir rollback porque faltó respuesta. Otros errores se rechazan. Si también falla el registro del rechazo, `AUDIT_UNAVAILABLE` exige inspección; no afirma que la asignación no se haya confirmado.

### 20.7. Auditoría, idempotencia y cierre

La auditoría representa al operador externo como `actor_type='system'`, `user_id=NULL`, origen `explicit_cli`; no atribuye al usuario promovido la autorización. Registra UUID de operación, ID de aprobación, objetivo, código de rol, responsable/autoridad, referencia de operador, cuenta OS, host e identidad de instancia/esquema. No registra email del objetivo, contraseñas, hashes, salts, JWT, cookies, credenciales DB, claves, firmas ni el digest del plan/configuración.

El diagnóstico no genera eventos. Una ejecución con firma y destino válidos que se rechaza registra `SUPERADMIN_BOOTSTRAP_REJECT/FAILURE` **fuera de la transacción revertida**, con motivo seguro; no se usa como evidencia de cierre. Invocaciones incompletas, firma/plan inválidos o destino no verificado fallan antes de habilitar auditoría en la base. Un rechazo no se disfraza de éxito; el recibo de éxito permanece atómico con la relación.

El bootstrap inicial se cierra ante cualquier asignación previa a SUPERADMIN, incluso a usuarios eliminados lógicamente, o evidencia de una asignación/revocación previa en auditoría. Se consideran eventos específicos de bootstrap y eventos administrativos/genéricos de `user_roles` que identifican ese rol. Un evento de bootstrap previo sin miembros actuales exige revisión excepcional: no se vuelve a insertar automáticamente.

Una repetición del mismo plan/aprobación/cuenta/instancia devuelve `already_executed` solo si encuentra su único recibo exitoso y sigue existiendo la relación del objetivo. No inserta ni duplica la auditoría de éxito. Esto resuelve el COMMIT exitoso cuya respuesta se perdió. Si falta la relación, devuelve `BOOTSTRAP_RECOVERY_REQUIRED`; no restaura privilegios. Otra cuenta, otro recibo o evidencia adicional cierran el mecanismo. También se verifica la vigencia antes de reconocer una repetición: vencido el plan, consultar `status`/auditoría y revisar manualmente, sin fabricar un bootstrap nuevo.

**Retención obligatoria:** no purgar la evidencia de asignaciones privilegiadas ni el evento `SUPERADMIN_BOOTSTRAP`. Sin nueva tabla/marcador persistente, el cierre se fundamenta en `UserRoles` y auditoría; eliminar deliberadamente ambas evidencias destruye esa garantía. La herramienta no reconstruye historia eliminada ni implementa recuperación administrativa excepcional. Esa recuperación requiere otra etapa, procedimiento y autorización.

### 20.8. Pruebas y evidencia de preservación

Se ejecutaron 119/119 pruebas sin persistencia: las 113 anteriores pertinentes más seis de plan, firma, destino, cuenta, operador, vencimiento y advertencias. La regresión MySQL de 2.3.A pasó sus 26 escenarios (27 pruebas contando el contenedor), incluyendo concurrencia, bcrypt, delegación, último SA, provisión comercial, rollback, HTTP y reconocimiento de roles vigentes en DB.

La suite específica de bootstrap pasó **16/16 escenarios MySQL** (17/17 pruebas contando el contenedor): diagnóstico sin DML/DDL, falta de aprobación, destino incorrecto, rol ausente/soft-deleted/con concesiones, objetivo inexistente/soft-deleted, conservación de roles y relaciones comerciales, éxito auditado, rollback de auditoría, repetición idempotente, cierre y no recuperación, asignaciones a usuarios inactivos, evidencia histórica sin miembros, carrera real entre dos objetivos, último SA, HTTP ordinario, planes alterados/vencidos/otro objetivo, deriva del estado, errores transaccionales, respuesta perdida y CLI completo con archivos privados. Los deadlocks/timeouts, el fallo de auditoría y la respuesta perdida se inyectan; el rollback, COMMIT, bloqueo, concurrencia y escritura de auditoría se ejecutan en MySQL real sintético.

Comandos de validación, con `REF_RESPALDO` como manifiesto privado previamente verificado de desarrollo:

```text
node --test src/services/AuditLogService.test.js src/services/reportes/remitosFaltantesService.test.js src/services/pricingService.test.js src/services/disponiblePrefacturacionService.test.js src/services/facturacionPorItemService.test.js src/models/rbacExpansion.test.js src/authorization/rbacInitializationV1.test.js src/authorization/administrativePolicy.test.js src/authorization/orphanCleanup.test.cjs src/authorization/rbacIntegrity.test.cjs src/authorization/superadminBootstrap.test.js
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO
node src/authorization/runAdministrativeMysqlTests.cjs --authorized-disposable-schema REF_RESPALDO
node src/scripts/bootstrapSuperadmin.js status --reference REF_RESPALDO
git diff --check
```

El runner nuevo verifica primero la configuración e identidad autorizadas; la conexión al origen es de lectura. Compara contenido y DDL de las 51 tablas, con contenido de `SequelizeMeta` contrastado por separado. Crea un esquema de nombre aleatorio comprobado sin colisión, clona **solo estructura vacía**, reconstruye sus FK después de crear los padres sin desactivar `foreign_key_checks`, y utiliza exclusivamente fixtures sintéticos. La CLI de ensayo usa una configuración privada temporal que señala explícitamente ese esquema, sin alterar `.env`. Verifica identidad antes de escribir y elimina/verifica la ausencia del esquema y los archivos privados de ensayo. No restaura datos reales en pruebas.

Se verificó el arranque real con barrera de lectura, HTTP 200, `syncCalls=0`, DML=0 y DDL=0. El nuevo mecanismo no se importa ni invoca desde el arranque. La regresión previa utiliza su runner existente sin modificarlo.

El diagnóstico real global informó rol SUPERADMIN existente, único, vigente, sin concesiones individuales, cero miembros totales/activos y cero evidencias privilegiadas previas. `authorityConfigured:false`, `targetSelected:false`, `executionAuthorized:false`. Esta observación no selecciona cuentas ni constituye aprobación.

| Tabla de desarrollo | Antes | Después |
|---|---:|---:|
| users | 153 | 153 |
| roles | 4 | 4 |
| permissions | 174 | 174 |
| user_roles | 153 | 153 |
| role_permissions | 233 | 233 |
| clientes | 136 | 136 |
| cliente_ingenieros | 264 | 264 |
| SequelizeMeta | 29 | 29 |

Las comparaciones de los runners confirmaron ausencia de cambios de datos/DDL en desarrollo, incluida auditoría; el diagnóstico global no emitió DML/DDL. Permanecen las 64 relaciones a Administradores y el propietario Administrador sin rol Cliente, sin intervenciones comerciales. La comparación de huellas de los 465 archivos originales revisados de backend/frontend y sus `.env` encontró cambios solamente en este documento y `AdministrativeSecurityService.js`; se agregaron los ocho archivos listados en 20.2. No hubo acceso a producción, modificación de frontend, contratos de login/middleware, dependencias, migraciones/artefactos aplicados ni commit/push/merge.

### 20.9. Limitaciones y procedimiento concreto para 2.4.B

**El login heredado todavía utiliza el primer rol (`roles[0]`).** Añadir SUPERADMIN como rol adicional no cambia ese contrato ni activa enforcement general. Los servicios administrativos de 2.3.A sí reconocen asignaciones vigentes desde la base sin confiar en `rol` del JWT; no debe extrapolarse a todos los endpoints heredados. No existe bypass general en `verifyToken`/`verifyRole`; RBAC general y Data Scoping siguen pendientes.

Pendientes del responsable: selección expresa de cuenta, revisión de sus roles/referencias comerciales, identidad del operador/responsable, custodia/registro de la autoridad y autorización específica para desarrollo en 2.4.B. No se generó una clave de autoridad real ni un plan/aprobación para una cuenta real en esta etapa. No hay selección pendiente inferida a partir de los datos.

Procedimiento propuesto, **sin ejecutarlo en 2.4.A**:

1. Autorizar específicamente la preparación de 2.4.B en la instancia/esquema exactos y suministrar el `user_id` seleccionado por el responsable, con referencia del operador autorizado. Comprobar cuenta vigente y evitar procesos externos que alteren simultáneamente usuarios/roles/auditoría por fuera del mutex.
2. Verificar respaldo reciente y recuperable, configuración, integridad y diagnóstico global; conservar evidencias privilegiadas. Cualquier Superadmin previo, asignación inactiva, concesión indebida o historia inconsistente detiene el bootstrap; no repararlo con este comando.
3. Registrar una referencia privada nueva con identidad/configuración verificadas y la clave pública Ed25519 del responsable comprobada fuera de banda. Crear/custodiar la clave privada mediante el procedimiento seguro del responsable, fuera del workspace y separada del ejecutor cuando corresponda. No reutilizar las claves sintéticas ni editar el manifiesto histórico aplicado.
4. Ejecutar `plan` con ese ID y operador, revisar el archivo privado completo, identidad, cuenta, roles conservados, relaciones comerciales y todos los códigos de advertencia. La ventana es breve: si vence, replantear y revisar antes de aprobar, mientras el estado inicial siga siendo admisible.
5. Obtener autorización final explícita del responsable para **ese UUID de plan, ID de cuenta e identidad exacta**, incluyendo las advertencias reconocidas. El responsable ejecuta `approve` para producir la aprobación firmada vigente. No se considera una autorización genérica de pruebas como autorización de promoción.
6. Solo tras esa autorización posterior, ejecutar `execute` con los mismos REF/ENV/PLAN/APROBACION/ID/OPERADOR/UUID. Conservar salida, recibo y evidencia de auditoría. No incluir claves o credenciales en el informe.
7. Verificar un único primer miembro activo, conservación de roles anteriores/catálogos/concesiones/resto de datos y un evento de éxito `system` atómico. Verificar que la seguridad administrativa reconoce la asignación en DB. Documentar expresamente la limitación del primer rol en login.
8. Ante respuesta incierta, usar solo la repetición del mismo plan/aprobación vigente para reconocer su recibo; tras expiración, inspeccionar estado/auditoría sin abrir otro bootstrap. Un resultado inconsistente exige procedimiento excepcional distinto, nunca otra cuenta elegida automáticamente.

Formato mínimo de autorización final de ejecución futura: «Autorizo 2.4.B para la instancia UUID …, versión …, esquema …, cuenta `user_id=…`, plan UUID …, operador …; revisé la identidad de la cuenta, sus roles/referencias comerciales y las advertencias …; autorizo exclusivamente añadir la relación SUPERADMIN y su auditoría transaccional». Debe corresponder al plan vigente y complementarse con la aprobación firmada por la autoridad registrada. **No se solicita ni se presupone esa autorización al cerrar 2.4.A.**

## 21. Etapa 2.4.B — Primer Superadmin de desarrollo ejecutado (2026-12-31)

### 21.1. Selección expresa, entorno y autorización

El responsable identificó expresamente su cuenta mediante el email `articowh@hotmail.com`. La consulta exacta encontró una sola cuenta: **Pola, `user_id=1`**, vigente (`Users.deletedAt IS NULL`), con **ADMINISTRADOR** (`role_id=1`), sin SUPERADMIN ni referencias en `Clientes.user_id` o `ClienteIngenieros`. No se seleccionó el primer Administrador ni se creó una cuenta. Se decidió añadir un rol, conservando la asignación anterior.

Se trabajó exclusivamente en `user-permission-v1`. El repositorio estaba limpio al iniciar; se capturaron las huellas de 473 archivos de backend/frontend y sus `.env` para preservar el estado existente. Se revisaron las decisiones funcionales y los mecanismos de 2.4.A/seguridad administrativa; no se rediseñó ni duplicó el bootstrap.

Destino verificado contra la referencia privada de desarrollo y los bytes exactos de configuración:

| Dato | Valor verificado |
|---|---|
| Instancia MySQL (`@@server_uuid`) | `d3afc519-a86f-11f1-be65-c4da26039964` |
| Versión | `8.0.30` |
| Esquema | `donasdrubal` |
| Migraciones aplicadas / pendientes | 29 / 0 |
| Rol SUPERADMIN | `role_id=4`, código técnico único, vigente, sin concesiones individuales |
| Estado previo | Cero asignaciones, incluidas cuentas soft-deleted; cero evidencia privilegiada previa |

Se preparó una autoridad Ed25519 nueva del responsable, con clave privada y referencia fuera del workspace, bajo ACL de `dago_` y SYSTEM. La autoridad es `responsable-proyecto-2.4B-3d933bbe-f8c1-4325-97a0-790cf09066eb`; no se reutilizaron claves sintéticas ni se sustituyó el manifiesto histórico. El operador fue `codex-cli-2.4.B`, cuenta OS `dago_`, host `DESKTOP-KJ0P02C`.

Se presentó el plan **`71c6e7ac-a2a7-47c7-9070-4890e93f452e`**, creado a las 09:45:35 y vigente hasta las 10:00:35 del 31/12/2026, hora argentina (UTC−03). Incluía cuenta, roles, entorno, referencia/autoridad, operación y advertencias:

- `LEGACY_LOGIN_FIRST_ROLE`: login heredado usa el primer rol; asignar SUPERADMIN no activa enforcement general.
- `EXISTING_ROLES`: se conserva ADMINISTRADOR.

El responsable respondió afirmativamente a la solicitud específica de autorizar **ese plan, esa cuenta, esa instancia, las dos advertencias y la referencia/autoridad preparada**. Solo después se generó mediante `approve` la aprobación firmada **`15f4c0a9-c726-4956-8419-01571aad600c`**. La aprobación no se dedujo de la elección del email ni de la autorización de pruebas.

### 21.2. Respaldo y controles inmediatamente anteriores

Se creó un respaldo actualizado en `%LOCALAPPDATA%\DonAsdrubal\Backups\rbac-stage24b-58333081-ac24-4183-a2a9-df22d08e2909`, externo al repositorio y con ACL privada. Contiene referencia de destino, definiciones `SHOW CREATE TABLE` de las 51 tablas, snapshot de huellas/conteos, metadata completa y dump de datos de **5.249.650 bytes**, más manifiesto de verificación.

Se usó mysqldump 8.0.30 con snapshot transaccional, sin locks de tablas, sin DDL en origen, INSERT por fila, columnas completas y representación hexadecimal de binarios. Se verificaron los conteos de INSERTs de todas las tablas, integridad de los archivos mediante relectura y correspondencia de las definiciones. No hay instrucciones para desactivar `foreign_key_checks`/`unique_checks` en el dump. La credencial temporal privada se eliminó al terminar. No se mostraron registros sensibles, credenciales, claves o firmas ni se incorporaron al repositorio.

No había vistas, triggers, eventos o rutinas adicionales fuera de la captura. La comprobación de recuperabilidad cubre archivos, definiciones y conteos; **no se restauraron datos reales en esquemas de prueba**. Una recuperación catastrófica sigue requiriendo autorización independiente y el procedimiento de 19.7, adaptado al esquema actual respaldado; este respaldo no autoriza sobrescribir desarrollo.

Inmediatamente antes de firmar/ejecutar se verificaron otra vez identidad/configuración, integridad física, vigencia del plan, coincidencia exacta del operador y de la instantánea de la cuenta/roles/relaciones, estado inicial, cero concesiones individuales y conservación de las 51 tablas y metadata desde el respaldo. Todas las consultas de preparación utilizaron sesiones de lectura. Cualquier deriva habría detenido la ejecución; no se generó un plan sustituto ni se extendió el vencimiento aprobado.

### 21.3. Ejecución y auditoría confirmadas

Se utilizaron exclusivamente los comandos existentes `status`, `plan`, `approve` y `execute` de `src/scripts/bootstrapSuperadmin.js`, conforme a 20.3. Para `approve`/`execute` se suministraron el mismo plan y referencia, `--user-id 1`, `--confirm-plan 71c6e7ac-a2a7-47c7-9070-4890e93f452e`, el operador previsto y reconocimiento explícito de ambas advertencias. La CLI devolvió:

```json
{"result":"executed","operationId":"71c6e7ac-a2a7-47c7-9070-4890e93f452e","userId":1}
```

La ejecución se confirmó **antes del vencimiento**, a las **09:55:54.952** de Argentina (`2026-12-31T12:55:54.952Z`). Usó el mutex común `roles.codigo='SUPERADMIN'`, revalidaciones bloqueadas, inserción exclusiva de `{user_id:1, role_id:4}`, auditoría y postcondiciones en una misma transacción. No se hicieron INSERTs SQL manuales como alternativa, ni se utilizó una identidad ficticia de Superadmin.

Evidencia de auditoría real:

| Campo | Resultado |
|---|---|
| `audit_logs.id` | **1437** |
| Módulo / acción / resultado | `AUTH` / `SUPERADMIN_BOOTSTRAP` / `SUCCESS` |
| Actor | `actor_type=system`, `user_id=NULL` |
| Entidad / objetivo | `superadmin_bootstrap`, `entity_id=1`, `target_user_id=1` |
| Procedencia | `explicit_cli`, responsable `responsable-proyecto`, operador/cuenta OS/host e identidad exacta de instancia |
| Operación / aprobación | Los UUID del plan y aprobación indicados en 21.1 |

Hay **un único evento exitoso de bootstrap**, confirmado con la asignación. La operación no se atribuyó al usuario promovido como actor CRM. No contiene contraseñas, hashes, salts, JWT, cookies, credenciales DB, claves ni firmas. Los UUID y referencias son trazabilidad administrativa, no secretos de autorización.

La referencia, clave, plan, aprobación, constancia de autorización recibida, salida de CLI y evidencias posteriores permanecen en `%LOCALAPPDATA%\DonAsdrubal\Bootstrap\stage24b-3d933bbe-f8c1-4325-97a0-790cf09066eb`. No se copiaron al repositorio. Se debe conservar la evidencia de cierre y proteger estos archivos según 20.7; no purgar el evento de éxito ni tratar el mecanismo como recuperación de privilegios.

### 21.4. Postcondiciones y recuentos

La verificación posterior fue de lectura y confirmó:

- Exactamente **un Superadmin activo**, la cuenta elegida; roles posteriores **ADMINISTRADOR + SUPERADMIN**, conservando el enlace anterior.
- Los 153 usuarios completos permanecen idénticos, incluidas sus credenciales y timestamps. Tampoco cambiaron clientes, vínculos, catálogo, concesiones ni registros de otros módulos.
- Al retirar de la comparación únicamente el nuevo enlace, el contenido de `UserRoles` coincide exactamente con el respaldo. Al retirar únicamente el evento 1437, toda la auditoría anterior también coincide.
- Las otras **49 tablas** permanecen idénticas. Se contrastaron las 51 definiciones; no hubo DDL ni cambios estructurales. Solo avanza normalmente el contador AUTO_INCREMENT de auditoría al insertar su evento.
- `SequelizeMeta` conserva exactamente las mismas 29 entradas. Continúan las siete FK RESTRICT y demás restricciones/índices de 2.3.C.
- `AdministrativeSecurityService.snapshot(1)` leyó los roles vigentes desde DB y resolvió `isAdmin=true`, `isSA=true`; `requireSA()` aceptó esa condición sin usar JWT ni escribir auditorías adicionales.
- El estado global de bootstrap quedó cerrado: un miembro, una evidencia exitosa, cero concesiones individuales e `initialState=false`. La guardia `initial(state)` del servicio rechazó con `BOOTSTRAP_CLOSED`. No se eligió ni intentó promover una segunda cuenta real; los casos de otro objetivo y concurrencia se verifican en las pruebas sintéticas.

| Tabla | Antes | Después |
|---|---:|---:|
| users | 153 | 153 |
| roles | 4 | 4 |
| permissions | 174 | 174 |
| user_roles | 153 | **154** |
| role_permissions | 233 | 233 |
| clientes | 136 | 136 |
| cliente_ingenieros | 264 | 264 |
| SequelizeMeta | 29 | 29 |
| audit_logs | 1413 | **1414** |

La única modificación funcional real es **una relación UserRoles y su evento de auditoría transaccional**. Los 64 vínculos a Administradores y el propietario Administrador sin Cliente permanecen intactos; este bootstrap no modifica la cuestión comercial pendiente.

### 21.5. Pruebas, archivos y continuación

Antes de ejecutar pasaron **119/119 pruebas sin persistencia**, **16/16 escenarios MySQL de bootstrap** (17/17 contando el contenedor) y **26/26 escenarios administrativos** (27/27 contando el contenedor), con los comandos existentes de 20.8. Después del cambio se reejecutaron y volvieron a pasar **16/16 y 26/26**, respectivamente, utilizando el estado real posterior como origen de lectura y manteniendo las mutaciones de ensayo exclusivamente en esquemas sintéticos desechables. Ambos runners confirmaron contenido y DDL de desarrollo sin cambios adicionales y eliminaron/verificaron la ausencia de sus esquemas de ensayo. El arranque real volvió a responder HTTP 200, con `syncCalls=0`, DML=0 y DDL=0.

La entrega de esta etapa modifica solamente **`docs/authorization-data-model.md`**, incorporando esta sección 21. No se modificaron mecanismos de bootstrap, modelos, servicios, migraciones/seeders, matriz, frontend, contrato de login, middleware, dependencias ni `.env`. No hubo acceso a producción, nuevos endpoints, RBAC general, Data Scoping, commit, push o merge.

**Limitación vigente:** el login heredado continúa utilizando `roles[0]`. Se conserva ADMINISTRADOR y se añade SUPERADMIN; no se reordenan roles para alterar el contrato de login ni se introduce un bypass general. El reconocimiento de Superadmin comprobado corresponde a la seguridad administrativa ya implementada; no supone autorización general de todos los endpoints.

La siguiente etapa requiere su propio alcance y autorización, partir de este bootstrap cerrado, preservar la auditoría y la protección transaccional del último Superadmin, y verificar permisos vigentes/múltiples roles sin confiar en JWT. RBAC general, Data Scoping y adaptación de frontend siguen pendientes. **2.4.B finaliza sin implementar etapas posteriores.**

## 22. Etapa 3.1 — Infraestructura central RBAC preparada (2026-12-31)

### 22.1. Componentes implementados y reutilización

Se implementó la infraestructura central de identidad y concesiones de la alternativa B, **sin conectar los nuevos middleware a las rutas funcionales existentes**. Las decisiones funcionales, matriz 3.29, los 174 permisos y sus estados, el registro declarativo V1, concesiones y asignaciones permanecen intactos. Las referencias históricas a etapa 3.1 de diseño documental no equivalen a esta implementación operativa del 2026-12-31.

| Archivo nuevo | Responsabilidad |
|---|---|
| `src/authorization/readAuthorizationState.js` | Consulta compartida de roles, usuarios, enlaces, permisos y concesiones; resolución de roles activos. Reutilizada por seguridad administrativa e infraestructura nueva. |
| `src/authorization/sessionToken.js` | Extrae exactamente la llamada existente `jwt.verify(token, process.env.SECRET)` sin cambiar opciones, firma o expiración. |
| `src/services/AuthorizationService.js` | Snapshot consistente de lectura, contexto inmutable, acumulación multirrol y decisión funcional AND/OR con conservación de procedencia y scopes. |
| `src/services/authorization.js` | Composición del servicio con los modelos existentes; no agrega caché de permisos entre solicitudes. |
| `src/middlewares/rbac.js` | `authenticate`, `authorize` y fábrica inyectable para pruebas; contexto por petición y errores seguros. |
| `src/authorization/centralRbac.test.js` | Casos unitarios de identidad, concesiones, combinación, errores, revocación y aislamiento. |
| `src/authorization/centralRbac.mysql.test.js` | Integración HTTP/MySQL con datos exclusivamente sintéticos, cambios confirmados y arranque heredado. |

Archivos existentes modificados: este documento, `AdministrativeSecurityService.js`, `middlewares/auth.js` y `runSuperadminBootstrapTests.cjs`. En el servicio administrativo se extrajeron únicamente sus consultas/selección de roles activos: conserva el orden de lectura, atributos originales, `FOR UPDATE`, transacción, mutex, auditoría, techo de delegación, cuentas protegidas y protección del último SA. No se utilizó su método de autorización administrativa para conferir privilegios a usuarios de negocio ni se introdujo una identidad administrativa ficticia.

Se reutilizan `validId`, validación de identificadores/códigos, `canonicalPermission`, `policyState`, el manifiesto canónico y la compatibilidad del registro central. No se importan escritores de inicialización ni se reponen concesiones revocadas. El runner existente recibió únicamente la modalidad optativa `--central-rbac`, manteniendo su modalidad original y las verificaciones/limpieza del esquema sintético; no se duplicó la infraestructura de creación de fixtures.

### 22.2. Identidad y contexto de autorización

`AuthorizationService.resolve(actorId)` recibe una identidad backend previamente verificada, nunca un `user_id` solicitado por body/query como prueba de autenticación. Inicia una transacción de lectura con aislamiento `REPEATABLE READ` y obtiene las cinco colecciones compartidas sin `FOR UPDATE` ni mutex administrativo. La resolución usa un único snapshot consistente; un cambio confirmado de roles/grants se refleja en la siguiente petición. No hay Redis, TTL, caché persistente ni nuevas tablas.

Usuario vigente significa fila existente con `deletedAt IS NULL`. Se consultan explícitamente atributos seguros del usuario, excluyendo password/salt; no se alteran cuentas ni credenciales. Se resuelven **todos** los roles vinculados, se excluyen los eliminados lógicamente y se rechazan referencias/códigos ambiguos. Tener identidad sin roles o un rol sin grants es válido: no proporciona capacidades funcionales. No se agregan permisos implícitos por ser Administrador, Ingeniero o Cliente.

El contexto inmutable `req.auth` contiene:

- `user`: ID y datos básicos verificados desde DB, sin secretos.
- `roles`: todos los roles vigentes y sus códigos técnicos.
- `isSuperadmin`: únicamente desde un vínculo vigente a `roles.codigo='SUPERADMIN'` inequívoco.
- `permissions`: identificadores efectivos únicos, ordenados, de contratos canónicos ACTIVE presentes inequívocamente en DB.
- `grants` y `grantsFor(code)`: concesiones conservando ID del permiso, ID/código/nombre del rol de origen, `scope_code`, procedencia, referencia de restricciones y decisión funcional del catálogo, y estado de compatibilidad/política.
- `has(code)`: informa posesión funcional; **no demuestra autorización para un registro particular**.

Para roles comunes se acumulan todas las concesiones compatibles de sus roles, sin que la ausencia en otro rol anule una válida. Se deduplican los IDs efectivos sin perder concesiones del mismo permiso desde roles/scopes diferentes. Desconocidos, futuros, scopes incompatibles y referencias de permiso no resolubles no conceden. Una duplicidad de identidad canónica en el catálogo DB se deniega para ese permiso; el alias histórico `AUDIT_READ` se concilia en lectura a `audit.view`, sin crear filas ni aceptar ese alias como identificador de nueva declaración de ruta.

SUPERADMIN recibe concesiones derivadas globales para contratos **ACTIVE** presentes en DB, con origen `SUPERADMIN`, sin requerir `RolePermissions` individuales. No usa nombre visible, ID fijo ni orden de roles. El rol puede estar después de ADMINISTRADOR. La excepción global no habilita los 12 contratos FUTURE, identificadores desconocidos o nuevas rutas, ni elimina integridad, reglas de negocio, auditoría o controles administrativos reservados. Una concesión individual indebida al rol SA no se utiliza como fuente de su autoridad.

### 22.3. Interfaz de authenticate y compatibilidad temporal

```javascript
import { authenticate, authorize } from './middlewares/rbac.js';
```

`authenticate(req,res,next)` mantiene el transporte vigente mediante cookie `Token` y reutiliza la misma verificación JWT que `verifyToken`, incluyendo expiración y condiciones de firma. No agrega bearer tokens, issuer/audience, duración o algoritmos propios ni modifica login/cookies. Tras verificar JWT valida el ID y cuenta vigente y resuelve el contexto actual desde DB. Ausencia/token inválido o vencido/ID inválido/cuenta inexistente o soft-deleted: **401**.

Se conserva `req.user = { id, email, rol }`: ID/email provienen de la cuenta verificada y `rol` conserva el dato heredado del JWT exclusivamente para compatibilidad. **Ni `req.user.rol` ni permisos/roles de JWT son autoridad del nuevo middleware.** Los consumidores nuevos deben usar `req.auth` y `authorize`; no introducir `verifyRole(req.user.rol)` como sustituto de RBAC. No se reinterpretan ni sustituyen masivamente controles legacy. El login sigue emitiendo su primer rol conforme a 21.5.

El contexto se reutiliza mediante un `WeakMap` privado por petición, incluida la promesa de resolución concurrente. No se toma un `req.user`, `req.auth`, body o cookie modificados como concesión ya validada. `authorize` requiere autenticación producida por el mismo conjunto de middleware y comprueba que la cookie no haya cambiado; un `req.auth` inyectado no autentica. Dos peticiones con el mismo JWT consultan DB por separado. La resolución fallida no se reutiliza para dar acceso con datos anteriores.

La composición de modelos es diferida hasta utilizar la infraestructura nueva; no incorpora resolución RBAC a todas las solicitudes actuales. El único cambio al middleware heredado es sustituir su llamada JWT por el helper idéntico compartido. `verifyRole`, rutas, login y respuestas heredadas permanecen con su comportamiento anterior, verificado en regresión.

### 22.4. Interfaz de authorize y límite de Data Scoping

Declaraciones de ejemplo para una integración posterior, **no añadidas al router en esta etapa**:

```javascript
const lectura = [authenticate, authorize('clientes.view')];
const edicionEspecial = [
  authenticate,
  authorize(['clientes.update', 'clientes.price_list.assign'], { mode: 'AND' }),
];
const alternativa = [
  authenticate,
  authorize(['clientes.view', 'stock.view'], { mode: 'OR' }),
];
```

Un string declara un permiso individual. Un array requiere `mode:'AND'` o `mode:'OR'` explícito, incluso si contiene un único elemento. Vacíos, tipos/opciones/modos inválidos e identificadores sin contrato canónico provocan `TypeError` al declarar, antes de atender solicitudes. Un permiso FUTURE conocido puede declararse pero no autoriza a nadie, incluido SA. Autenticado sin capacidad funcional: **403/PERMISSION_DENIED**. Error de consulta/estado de autorización no resoluble: **503/AUTHORIZATION_UNAVAILABLE**, sin SQL, credenciales o detalles internos y sin continuar al handler. La infraestructura no escribe auditorías durante estas consultas de identidad/concesiones.

Una decisión satisfactoria queda en `req.authorization`, con modo, permisos exigidos, concesiones de cada permiso y alternativas utilizables. AND exige una concesión completa por cada permiso; OR acepta al menos una rama completa. Se conserva `recordAuthorized:false`: el resultado funcional **no declara validados un registro, proyección de campos, estado, destinatario ni regla de negocio**.

Separación de alcances en esta preparación:

- `GLOBAL` y `NOT_APPLICABLE` no requieren resolver pertenencia; pueden superar la puerta funcional si su compatibilidad es válida. GLOBAL sigue siendo específico del permiso; NOT_APPLICABLE no se convierte en GLOBAL sobre otro dominio. Las restricciones/proyecciones y servicios administrativos siguen siendo obligatorios.
- Todos los alcances de pertenencia, como `LINKED_CLIENTS`, `OWN_CLIENT`, `OWN_USER` y los específicos de remitos/alertas/notas/precios, quedan **sin evaluador**. Aunque exista concesión funcional válida, `authorize` responde **403/DATA_SCOPING_REQUIRED** si no hay una alternativa completa que no necesite ese evaluador. No existe opción `functionalOnly`, callback o flag de caller que suprima esta protección.
- Los estados declarativos V1 `evaluatorImplemented:false` y `operationallyEnabled:false` se conservan como metadata histórica; no se editaron ni se activaron evaluadores desde JSON. La infraestructura actual únicamente distingue las dos primitivas sin pertenencia de las políticas que necesitan Data Scoping; no implementa búsquedas/predicados de clientes, remitos, facturas o servicios.
- Superadmin utiliza su alcance global automático para permisos activos; ello no resuelve restricciones ajenas a pertenencia ni elimina los controles reservados ya implementados.

Caso obligatorio verificado: un rol concede `clientes.view/GLOBAL` y otro `clientes.update/LINKED_CLIENTS`. La consulta funcional puede autorizarse; actualización queda funcionalmente concedida pero bloqueada operativamente hasta implementar/validar su pertenencia. En AND no se toma el GLOBAL de lectura para cumplir actualización. En OR con `stock.view/NOT_APPLICABLE`, solo la rama stock es utilizable; no se entrega actualización vinculada como alternativa global.

La activación por módulos deberá incorporar evaluación real antes del acceso al recurso. Obtener `grantsFor()`/`has()` y filtrar después de consultar datos sin alcance no es una alternativa autorizada. No se resolvieron PC-3, PC-4 o PC-AUX ni se habilitaron funciones futuras.

### 22.5. Pruebas, preservación y continuación

Se verificaron **142 casos sin persistencia**: las **119 pruebas anteriores pertinentes** y las **23 nuevas** de infraestructura central; la suite nueva final pasó 23/23. Se cubren los 22 requisitos de la solicitud con casos unitarios, integración y regresión: JWT ausente/inválido/vencido, cuentas no vigentes, roles/grants vacíos, multirrol, duplicación, procedencia, AND/OR, desconocidos/incompatibles/futuros, ausencia de poderes implícitos de Administrador, SA con/sin otros roles, revocación con JWT anterior, error DB, scopes cerrados, retirada de sesión, propagación de errores del handler y comportamiento heredado.

La suite MySQL nueva pasó **9/9 escenarios** (10/10 contando contenedor). Realizó HTTP real y transacciones de fixtures sintéticos, comprobando revocaciones y cambios de scope confirmados antes de la siguiente solicitud con el mismo JWT, revocación de SUPERADMIN, fallo de repositorio, una carga por petición, ausencia de DML/FOR UPDATE/auditoría durante resolución, y arranque sin activación. La regresión administrativa pasó **26/26 escenarios** (27/27 con contenedor), incluyendo HTTP heredado, delegación, concurrencia, último SA, bcrypt y provisión comercial. La modalidad original del runner y la regresión de bootstrap pasaron **16/16 escenarios** (17/17 con contenedor). Todos los esquemas de ensayo fueron eliminados y se comprobó su ausencia. El arranque real respondió HTTP 200, `syncCalls=0`, DML=0 y DDL=0.

Comandos ejecutados desde backend, usando `REF_RESPALDO` como referencia privada verificada de desarrollo:

```text
node --test src/services/AuditLogService.test.js src/services/reportes/remitosFaltantesService.test.js src/services/pricingService.test.js src/services/disponiblePrefacturacionService.test.js src/services/facturacionPorItemService.test.js src/models/rbacExpansion.test.js src/authorization/rbacInitializationV1.test.js src/authorization/administrativePolicy.test.js src/authorization/orphanCleanup.test.cjs src/authorization/rbacIntegrity.test.cjs src/authorization/superadminBootstrap.test.js src/authorization/centralRbac.test.js
node --test src/authorization/centralRbac.test.js
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO --central-rbac
node src/authorization/runAdministrativeMysqlTests.cjs --authorized-disposable-schema REF_RESPALDO
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO
git diff --check
```

Los runners identifican exactamente la instancia y la configuración antes de clonar estructura vacía; la base de origen permanece en lectura. No se restauraron datos reales ni se fabricaron sesiones de cuentas reales para revocar/escalar. Se comparó contenido/DDL de las 51 tablas y metadata antes/después de los ensayos; las cuentas, asignaciones, catálogo, concesiones y auditoría de desarrollo permanecieron intactos. Se mantienen users=153, roles=4, permissions=174, user_roles=154, role_permissions=233, clientes=136, cliente_ingenieros=264 y SequelizeMeta=29, con un Superadmin activo y cero concesiones individuales a SUPERADMIN. No se ejecutaron migraciones ni DDL/DML sobre desarrollo.

No se cambiaron frontend, modelos, login, rutas, migraciones/seeders, manifiesto/registro V1, dependencias o configuración; no hubo producción, commit, push o merge. La modificación de `auth.js` reutiliza el helper JWT sin activar `authenticate/authorize` globalmente; el refactor administrativo no modifica sus garantías.

**Para iniciar 3.2:** definir y autorizar el alcance del primer módulo, implementar/verificar sus evaluadores y proyecciones antes de habilitar datos vinculados/propios, preservar restricciones/AND/OR por concesión y las invariantes administrativas, declarar explícitamente cada ruta y probar accesos directos, archivos y efectos secundarios. La nueva infraestructura por sí sola no convierte el frontend ni los endpoints heredados en RBAC. **La etapa 3.1 termina con infraestructura preparada y sin enforcement general activado.**

## 23. Etapa 3.2 — Data Scoping central y dominio comercial preparado (2026-12-31)

### 23.1. Alcance y componentes

Se prepararon evaluadores de registros comerciales sobre el modelo real `Clientes`, con `tipo_registro='cliente'` para el dominio `clientes` y `'prospecto'` para `prospectos`. **No se incorporó enforcement al router funcional, no se reemplazaron controladores ni se alteraron datos reales.** La autenticación, RBAC, pertenencia, reglas de negocio y auditoría conservan responsabilidades separadas.

| Archivo nuevo | Responsabilidad |
|---|---|
| `src/authorization/scopeRuntime.js` | Correspondencia cerrada entre primitivas, disponibilidad de código y dominio. Reutiliza `policyState`/compatibilidad V1 y conserva contratos intrínsecos para concesiones virtuales de SA. |
| `src/services/DataScopingService.js` | Predicados SQL parametrizados, consultas acotadas, pruebas de pertenencia por ID, requisitos de campos y preparación de actualización de cliente bajo bloqueo. |
| `src/services/dataScoping.js` | Composición con modelos y Sequelize existentes; sin caché de vínculos ni nueva tabla. |
| `src/authorization/dataScoping.test.js` | Pruebas unitarias de compatibilidad, contexto necesario, filtros, proyección, campos y transacción. |
| `src/authorization/dataScoping.mysql.test.js` | Consultas/HTTP, revocaciones, actualización sintética, rollback y concurrencia InnoDB real. |

Modificados: `AuthorizationService.js`, `middlewares/rbac.js`, `administrativeTransaction.js`, `runSuperadminBootstrapTests.cjs` y este documento. Se reutilizan el contexto inmutable de 3.1, `permissionRequirements`, validadores centrales, `CommercialAccountService.data`, la transacción/mutex común y el runner MySQL existente, ahora con modalidad optativa `--data-scoping`. No se duplicaron provisión, conversión, asignación comercial o auditoría de negocio.

Los artefactos V1 permanecen intactos: no se cambiaron sus flags históricos para aparentar implementación. `scopeRuntimeState(permission,scope,domain,source)` informa por separado compatibilidad ordinaria, disponibilidad del evaluador y disponibilidad operativa en el dominio declarado. No es otra matriz de roles/grants ni permite cargar SQL, funciones, expresiones o JSON ejecutable desde frontend. La existencia de un evaluador nunca crea nuevas compatibilidades.

### 23.2. Primitivas y pertenencia real

- **GLOBAL:** universo del permiso dentro del tipo de registro declarado y con `deletedAt IS NULL`; no omite proyección, campos, reglas de negocio, identidad vigente o grant actual.
- **NOT_APPLICABLE:** primitiva sin pertenencia ya reconocida por la puerta funcional de 3.1. No es un permiso para consultar clientes/prospectos: el contrato comercial no admite ese scope. No se implementó el dominio completo de stock/catálogos para justificar un acceso comercial.
- **LINKED_CLIENTS:** pertenencia mediante `cliente_ingenieros.user_id` del sujeto y `cliente_id` real. No utiliza nombre del rol Ingeniero, JWT, autoría, IDs coincidentes o `Clientes.user_id` de prospectos. Un rol personalizado con concesión compatible funciona igual. La vigencia/tipo del registro se aplica en la consulta raíz.
- **OWN_CLIENT:** `Clientes.user_id` del sujeto, cliente definitivo vigente y una identidad técnica CLIENTE inequívoca y vigente. Se verifica también el vínculo actual a ese rol en SQL, conforme al contrato 5.1 que impide interpretar a un propietario no Cliente como portal propio. Nunca se utiliza el primer cliente, email como prueba de titularidad ni creador de prospecto.

Si varias filas definitivas vigentes comparten legítimamente el mismo propietario acreditado, se trabaja con **todo su conjunto real**; la cardinalidad múltiple no se declara ambigua por sí sola. Se prueban varios clientes propios y exclusión de sus prospectos/filas eliminadas. Una identidad CLIENTE ausente/ambigua no permite la rama OWN_CLIENT; se deniega sin asignar roles ni reasociar cuentas. Una rama GLOBAL independiente y válida conserva su autorización propia, sin transformar OWN_CLIENT en global.

El caso documentado del propietario Administrador sin Cliente permanece sin modificar: no se infiere titularidad para OWN_CLIENT a partir del email o su registro comercial. El modelo no dispone de una marca adicional de conciliación que pruebe por sí misma la corrección semántica de una asociación histórica; no se inventó. Una inconsistencia conocida de titularidad requiere conciliación autorizada antes de exponerla, nunca reparación automática o búsqueda aproximada de cuentas.

Los scopes de remitos, alertas, notas, listas de precios, servicios y otros dominios siguen pendientes. GLOBAL/NA como primitivas no materializan esos dominios ni endpoints. Las creaciones/provisiones no son consultas sobre un registro existente: no se habilitan mediante este compilador para eludir sus transacciones y reglas específicas.

### 23.3. Predicados, combinaciones y revocación

Cada operación conserva las concesiones originales de `req.auth`; no vuelve a resolver todos los roles/permisos desde el evaluador o controlador. El compilador privado construye condiciones Sequelize y subconsultas fijas con parámetros nombrados del backend. No entrega SQL/where/replacements al solicitante ni recibe condiciones ejecutables de este.

Para cada concesión se confirma en SQL la vigencia del usuario/rol, vínculo UserRoles, permiso y `RolePermissions.scope_code` actuales. En SA se comprueban su asignación técnica y la existencia del permiso canónico, sin requerir grants individuales. Esto revalida **las concesiones concretas consideradas**, sin recargar inventarios RBAC completos, y evita conservar acceso por un vínculo/grant revocado entre resolución y consulta. Las revocaciones dejan de producir filas incluso con un contexto previamente resuelto; la siguiente petición vuelve a resolver RBAC conforme a 3.1.

Las ramas de un mismo permiso se unen con OR. Para AND se intersectan los predicados completos de todos los permisos sobre la **misma fila comercial**; para OR se acepta una alternativa completa, sin tomar alcance de otra rama. Fuera de esas condiciones se añade siempre el filtro común de tipo y vigencia. El caso lectura GLOBAL/actualización LINKED_CLIENTS y el permiso específico GLOBAL combinado con actualización LINKED se probaron sin ampliación cruzada.

Un conjunto vinculado vacío sigue siendo una subconsulta sin resultados, no un where vacío. Usuario sin capacidad funcional: `PERMISSION_DENIED` (403). Dominio, recurso, evaluador o identidad de pertenencia necesarios ausentes: `DATA_SCOPING_REQUIRED` (403). Registro inexistente, eliminado, de otro tipo o fuera del conjunto autorizado: `RESOURCE_NOT_FOUND` (404), sin distinguir su existencia. Error de consulta: 503 seguro en middleware, sin SQL ni credenciales.

### 23.4. Interfaz de consultas y composición

La composición `dataScoping` ofrece:

```javascript
const requirements = permissionRequirements('clientes.view');
const page = await dataScoping.list(req.auth, requirements, {
  domain: 'clientes', filters: { search: 'texto', ciudad: 'Ciudad', limit: 20, offset: 0 },
});
const detail = await dataScoping.get(req.auth, requirements, {
  domain: 'clientes', id: req.params.cliente_id,
});
```

`list` utiliza `findAndCountAll`, con el mismo alcance en conteo y resultados, orden por ID y snapshot consistente de lectura. `get` incorpora el ID solicitado mediante AND: el ID selecciona un candidato, no demuestra pertenencia. La búsqueda por razón social/CUIT/email se combina con AND respecto del alcance y no se filtran posteriormente listas globales en JavaScript. `limit` por defecto 50, entre 1 y 100; `offset` entre 0 y 1.000.000. Los filtros admitidos son únicamente `id`, `search`, `ciudad`, `limit` y `offset`; no aceptan `where`, operadores, cuentas, scopes, includes, atributos, `paranoid` o replacements de solicitante.

Las consultas públicas preparadas exigen `.view` del dominio correspondiente. La proyección mínima común contiene ID/tipo, razón social, domicilio fiscal, CUIT, IVA, teléfono, email, domicilio/ciudad/provincia/país y timestamps. No incorpora cuenta asociada, relaciones de ingenieros, notas, categoría/estado/configuración comercial o IDs de tipo/lista. Tampoco admite filtrar/contar por esos campos ocultos para inferirlos. Es una proyección conservadora de esta API preparada; no redefine la matriz ni altera respuestas legacy. Antes de ampliar campos al integrar una pantalla debe verificarse su publicación por contrato; no se declaró público un campo ambiguo solo porque el endpoint antiguo lo entregue.

`checkRecord(context,requirements,{domain,id})` ejecuta una consulta acotada que solo obtiene el ID y devuelve prueba de pertenencia para los permisos declarados, sin publicar el registro completo. Sirve para contrastar un contexto contractual y AND/OR; **no es una autorización duradera para una escritura posterior ni valida su payload/reglas de negocio**. No se usa como sustituto del bloqueo transaccional.

La nueva composición de middleware comparte la autenticación privada de 3.1:

```javascript
const listadoPreparado = [
  authenticate,
  authorizeCommercial('clientes.view', { domain: 'clientes', operation: 'list' }),
];
const detallePreparado = [
  authenticate,
  authorizeCommercial('prospectos.view', {
    domain: 'prospectos', operation: 'detail', param: 'prospecto_id',
  }),
];
// El handler futuro consume req.scoped; estas cadenas no se añadieron al router.
```

La configuración es estática de servidor, solo `list/detail` y `.view` del dominio. `authorizeCommercial` ejecuta realmente la consulta y solo después coloca resultado y evidencia en `req.scoped`/`req.authorization`. Un listado queda con `queryAuthorized:true`, `evaluated:true`, `recordAuthorized:false`; el detalle encontrado acredita el ID concreto con `recordAuthorized:true`. `concessionsConsidered` conserva procedencias consideradas, no afirma que cada rama haya coincidido por separado. La evidencia es interna: el handler debe serializar únicamente filas/registro, conteo y paginación del contrato; no se habilita un endpoint de introspección de autorizaciones. No existe opción para omitir la consulta y marcarla como evaluada.

`authenticate` elimina resultados scoped anteriores. Ni `req.user`, un `req.auth` externo ni IDs de body/query sustituyen el contexto privado o la comprobación SQL. Para detalle solo se admite el parámetro declarado y query vacía. El middleware `authorize` ordinario mantiene su comportamiento: una concesión LINKED/OWN por sí sola continúa devolviendo `DATA_SCOPING_REQUIRED`, aunque haya código evaluador disponible. `has()` y `recordAuthorized:false` nunca acreditan acceso al recurso.

### 23.5. Campos y futuras escrituras atómicas

`clientUpdateRequirements(payload)` reutiliza `CommercialAccountService.data`, incluidos los nombres/normalizaciones actuales, y construye siempre un AND:

- Base obligatoria: `clientes.update`.
- `ingenieros`: añade `clientes.engineers.assign`.
- `tipo_cliente_id` o alias heredado `tipoCliente`: añade `clientes.type.update`.
- `price_list_id`: añade `clientes.price_list.assign`.

Si aparecen varios grupos se exigen todos; cada permiso conserva su propio scope sobre el mismo cliente. No se acepta una autorización OR para satisfacer un payload mixto. `user_id`, ID, timestamps, `tipo_registro`, bajas y demás campos no permitidos se rechazan, también para Superadmin. No se concilian cuentas ni se reimplementan asignaciones de ingenieros/precios/provisión.

Para futura actualización, `lockClientForUpdate(context,{id,payload,transaction})` exige una transacción vigente que esté **dentro del callback del `administrativeTransaction` común**. Un WeakSet privado registra únicamente los callbacks que adquirieron realmente el mutex SUPERADMIN; el caller no puede sustituirlo por un flag o una transacción cualquiera. La marca se retira al finalizar el callback y no cambia las autorizaciones administrativas existentes.

Dentro de esa transacción, el método genera el AND completo, revalida concesiones actuales y obtiene la fila con `FOR UPDATE`, incluyendo bloqueos de las relaciones/grants usados por sus subconsultas. No consulta un cliente sin alcance para validarlo luego. Devuelve la instancia bloqueada, datos normalizados, requisitos y entrada de ingenieros para que el servicio de negocio existente complete sus validaciones. **No ejecuta por sí mismo el update, reemplazo de ingenieros ni auditoría**; no se debe serializar esa instancia interna al frontend.

Procedimiento de integración de escritura: iniciar el mutex común, obtener la fila por `lockClientForUpdate` con el payload completo, validar referencias/ingenieros/estados usando los servicios existentes, modificar solo los datos autorizados y registrar auditoría en la **misma transacción**, antes del commit. No liberar la transacción entre comprobar y escribir ni reutilizar `checkRecord`, una instancia o un booleano de una petición anterior. Los errores revierten la transacción; no justifican reutilizar un permiso retirado o cambiar de identidad. Otros escritores deben respetar el mismo protocolo y los bloqueos de relaciones.

Se probaron actualización general sintética con auditoría, denegación de grupos incompletos, AND de alcances distintos, revocación previa, rollback y una desvinculación concurrente real que esperó al commit protegido. Los procesos de escritura de prospectos/conversión/invitación siguen en sus servicios/controladores existentes; al integrarlos deben aplicar el predicado de prospecto y las validaciones en su propia transacción, sin usar una prueba de lectura previa como autorización de escritura. Esta etapa no ejecuta ni duplica esos flujos.

### 23.6. Superadmin, restricciones y brechas verificadas

Las concesiones virtuales se distinguen por origen `SUPERADMIN`; no se validan como una asignación ordinaria GLOBAL cuando el contrato requiere otra semántica. `virtualScopeFor` conserva `OWN_USER` para contratos intrínsecamente propios, en lugar de convertirlos en globales. Sus capacidades actuales siguen FUTURE y no se habilitan endpoints/evaluadores de autoservicio. Para el dominio comercial activo SA mantiene alcance global, pero conserva tipo de registro, paranoid, proyección y requisitos de payload. No se modificaron el último SA, techo de delegación, controles de cuentas o auditoría.

Brecha heredada verificada: `crearProspecto` escribe `Clientes.user_id` como creador y no incorpora en esa operación un vínculo ClienteIngenieros/transacción de alta. El evaluador **no compensa esa brecha usando al creador como vínculo**. La aprobación funcional exige crear el vínculo del Ingeniero en la misma transacción del alta; deberá adecuarse ese flujo antes de activar las rutas correspondientes, sin inferir ni reconstruir asignaciones históricas. No se modificó el controlador en esta etapa.

También permanecen pendientes la clasificación/ampliación de campos de consulta y la adaptación de payloads/frontend cuando se integren las pantallas. Las concesiones no validan por sí mismas precios, tipo, estado, conversión o referencias; las reglas de negocio existentes siguen siendo necesarias. No se resolvieron PC-3, PC-4 o PC-AUX ni se implementaron los dominios completos de stock, remitos, facturación, alertas, notas, dashboards o servicios técnicos.

### 23.7. Pruebas, preservación y próxima integración

Se verificaron **154/154 pruebas sin persistencia**: 142 anteriores más 12 nuevas. La suite Data Scoping pasó **18/18 escenarios MySQL** (19/19 con contenedor), cubriendo los 26 casos solicitados mediante escenarios combinados: GLOBAL/LINKED/OWN, vacíos, bajas, acceso directo, tipo comercial, creador de prospecto, titularidad no acreditada y múltiple válida, unión/AND/OR, revocaciones, manipulación de IDs/filtros, búsqueda, paginación/conteo, evaluadores ausentes, SA, campos, bloqueo, concurrencia y rollback. Las mutaciones y los tokens pertenecieron exclusivamente a fixtures sintéticos.

Pasaron también la regresión RBAC **9/9 escenarios** (10/10 con contenedor), la administrativa **26/26** (27/27 con contenedor) y bootstrap **16/16** (17/17 con contenedor), incluidos HTTP legacy, cuentas privilegiadas, techo de delegación y último SA. El arranque real siguió respondiendo HTTP 200, con `syncCalls=0`, DML=0 y DDL=0.

Se reutilizaron los comandos de 22.5, añadiendo `src/authorization/dataScoping.test.js` a las pruebas unitarias y esta modalidad del runner existente:

```text
node --test src/authorization/dataScoping.test.js
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO --data-scoping
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO --central-rbac
node src/authorization/runAdministrativeMysqlTests.cjs --authorized-disposable-schema REF_RESPALDO
node src/authorization/runSuperadminBootstrapTests.cjs --authorized-disposable-schema REF_RESPALDO
git diff --check
```

Los esquemas de ensayo contienen solo estructura clonada vacía y datos sintéticos; no se copiaron datos reales. El origen fue la instancia de desarrollo previamente verificada, en lectura. Los runners compararon contenido/DDL de las 51 tablas y entradas de metadata, sin alteraciones de desarrollo, y eliminaron los esquemas desechables. Persisten users=153, roles=4, permissions=174, user_roles=154, role_permissions=233, clientes=136, cliente_ingenieros=264, SequelizeMeta=29 y un Superadmin activo sin concesiones individuales. Las relaciones reales, incluido el propietario Administrador sin Cliente y los vínculos a Administradores, no se tocaron.

No se modificaron modelos/esquema físico, migraciones/seeders, catálogo/registro V1, decisiones funcionales, login, rutas, controladores, frontend, dependencias o `.env`. No hubo producción, commit, push ni merge. La siguiente integración deberá autorizar rutas concretas, declarar dominio/operación/recurso, consumir únicamente resultados scoped, aplicar validaciones/auditoría transaccionales y corregir la vinculación de alta de prospectos antes de habilitarla. **3.2 finaliza sin enforcement general activado.**
