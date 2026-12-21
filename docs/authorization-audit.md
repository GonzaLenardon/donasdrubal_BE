# Auditoría del sistema de autorización RBAC

**Proyecto:** Don Asdrúbal CRM  
**Fecha:** 2026-12-21  
**Alcance:** backend Node.js + Express + Sequelize + MySQL  
**Estado:** auditoría inicial; no se modificó código

## 1. Resumen ejecutivo

El backend tiene una estructura de datos compatible con RBAC:

`users -> user_roles -> roles -> role_permissions -> permissions`

Sin embargo, esa estructura **no participa en la autorización de endpoints**. El mecanismo activo compara el nombre de un único rol incluido en el JWT (`req.user.rol`) contra constantes de texto. Los permisos existentes solamente se usan para una operación concreta de auditoría y no se consultan por el middleware de autorización.

Hallazgos principales:

1. `verifyToken` decodifica el JWT y crea `req.user` con `id`, `email` y `rol`.
2. `verifyRole` compara `req.user.rol` contra nombres de roles.
3. El login carga todos los roles del usuario, pero el JWT conserva solamente `roles[0]?.nombre`.
4. La base contiene 154 usuarios con rol: 8 Administradores, 10 Ingenieros y 136 Clientes. Ningún usuario tiene actualmente varios roles.
5. La tabla `permissions` existe, pero contiene solamente `AUDIT_READ`.
6. `role_permissions` contiene solamente la asignación `Administrador -> AUDIT_READ`.
7. Las tablas intermedias existen y tienen clave primaria compuesta, pero no tienen claves foráneas reales.
8. Los permisos no tienen restricción UNIQUE en `nombre`.
9. Las rutas están protegidas por autenticación global, pero muchas operaciones están abiertas a cualquier usuario autenticado.
10. Existen controles directos de rol dentro de controladores para alcance de datos y excepciones de negocio.
11. Algunos controladores y rutas de administración están incompletos o tienen errores de nombres de campos.
12. `db.sync({ alter: false })` sigue creando/confirmando tablas durante el arranque, aunque las migraciones existentes no crean la estructura RBAC.

## 2. Método de auditoría

Se inspeccionaron:

- modelos Sequelize de usuarios, roles, permisos y tablas intermedias;
- asociaciones en `src/models/index.js`;
- middleware `src/middlewares/auth.js`;
- login y administración de usuarios;
- rutas completas en `src/routes/index.js`;
- controladores con comparaciones de rol;
- migraciones y mecanismos de inicialización;
- estructura real de MySQL mediante `SHOW COLUMNS`, `SHOW INDEX`, `SHOW CREATE TABLE` y consultas de datos.

No se modificaron usuarios, roles, permisos ni asignaciones.

## 3. Autenticación y autorización actuales

### 3.1. Flujo de login

`src/controllers/users.js -> login`:

1. Busca el usuario por email.
2. Incluye `Roles` mediante la asociación `Users.belongsToMany(Roles, { as: 'roles' })`.
3. Valida la contraseña.
4. Construye el payload con:
   - `id`
   - `email`
   - `rol: user.roles[0]?.nombre`
5. Firma el JWT con vigencia de 8 horas.
6. Guarda el token en la cookie `Token`.

El login carga roles, pero el JWT conserva solamente el primer rol. El código no carga permisos.

### 3.2. Flujo de autenticación

`src/middlewares/auth.js -> verifyToken`:

1. Lee `req.cookies.Token`.
2. Verifica el JWT con `process.env.SECRET`.
3. Construye `req.user` con `id`, `email` y `rol`.
4. Continúa a la ruta.

Comportamiento de errores:

- sin token: 401;
- JWT expirado: 401;
- JWT inválido: 401;
- otros errores: 500.

El middleware no consulta la base de datos ni valida que el usuario siga existiendo o tenga el rol almacenado.

### 3.3. Flujo de autorización

`src/middlewares/auth.js -> verifyRole(rolesPermitidos)`:

1. Requiere `req.user`.
2. Compara `rolesPermitidos.includes(req.user.rol)`.
3. Responde 403 si no coincide.

No hay `authorize(permission)` y no se consultan permisos. La autorización está distribuida en:

- `verifyRole` en rutas;
- comparaciones directas en controladores;
- alcance de datos implementado con `req.user.rol`.

### 3.4. Diferencias entre JWT y base de datos

El JWT contiene una instantánea del primer rol al momento del login. Si el usuario pierde o cambia de rol, el token puede conservar el rol anterior hasta su expiración.

El token no contiene permisos. La autorización no puede invalidar cambios de roles o permisos sin esperar a que expire el JWT.

## 4. Modelo Sequelize y estructura real de MySQL

### 4.1. Relaciones

Las asociaciones están definidas en `src/models/index.js`:

- `Users.belongsToMany(Roles, { through: UserRoles, as: 'roles' })`
- `Roles.belongsToMany(Users, { through: UserRoles, as: 'usuarios' })`
- `Roles.belongsToMany(Permissions, { through: RolePermissions, as: 'permisos' })`
- `Permissions.belongsToMany(Roles, { through: RolePermissions, as: 'roles' })`

Todas usan `constraints: false`.

La relación usuarios-roles es conceptualmente muchos a muchos. La tabla `user_roles` tiene clave primaria compuesta `(user_id, role_id)`.

### 4.2. Tablas reales

#### `users`

Campos reales:

- `id` PK autoincremental;
- `nombre`, `email`, `telefono`, `password`, `salt`;
- `createdAt`, `updatedAt`, `deletedAt`.

El modelo `users.js` coincide con la estructura general.

#### `user_roles`

Campos reales:

- `user_id` NOT NULL;
- `role_id` NOT NULL;
- PK compuesta `(user_id, role_id)`;
- UNIQUE adicional `(user_id, role_id)`.

No existen claves foráneas.

#### `roles`

Campos reales:

- `id` PK autoincremental;
- `nombre` varchar(100) NOT NULL;
- `descripcion` varchar(255);
- `deletedAt`;
- `createdAt`, `updatedAt`.

No existe UNIQUE sobre `nombre`.

#### `permissions`

Campos reales:

- `id` PK autoincremental;
- `nombre` varchar(100) NOT NULL;
- `descripcion` varchar(255);
- `createdAt`, `updatedAt`.

No existe UNIQUE sobre `nombre`. El modelo Sequelize tampoco define `unique`.

#### `role_permissions`

Campos reales:

- `role_id` NOT NULL;
- `permission_id` NOT NULL;
- PK compuesta `(role_id, permission_id)`;
- UNIQUE adicional `(role_id, permission_id)`.

No existen claves foráneas.

El modelo `src/models/role_permissions.js` define ambas columnas, pero no define `primaryKey` ni `unique` en el modelo. La estructura real sí tiene PK/UNIQUE.

### 4.3. Integridad referencial

Las asociaciones usan `constraints: false`, y `SHOW CREATE TABLE` confirma que no hay FKs en `user_roles` ni `role_permissions`.

Consecuencias:

- pueden quedar asignaciones huérfanas;
- la eliminación de roles o permisos no se propaga;
- Sequelize no puede confiar en integridad referencial;
- los controladores deben validar IDs manualmente.

### 4.4. Datos actuales

Roles reales:

| ID | Nombre | Usuarios |
|---:|---|---:|
| 1 | Administrador | 8 |
| 2 | Ingeniero | 10 |
| 3 | Cliente | 136 |

Hay 154 usuarios con asignación de rol. Ningún usuario tiene múltiples roles actualmente.

Permisos reales:

| ID | Nombre | Descripción |
|---:|---|---|
| 1 | AUDIT_READ | Consultar el historial de auditoría |

Asignaciones reales:

| Rol | Permiso |
|---|---|
| Administrador | AUDIT_READ |

La constante `ROLES.OPERADOR` existe en código, pero no existe un rol Operador en la base actual.

### 4.5. Migraciones y sincronización

`src/migrations/20261028000001-create-audit-logs.cjs`:

- crea `audit_logs`;
- busca/crea `permissions.nombre = 'AUDIT_READ'`;
- busca el rol `Administrador`;
- crea la asignación `role_permissions`.

Esta migración es el único mecanismo de seed relacionado con permisos. No crea `permissions` ni `role_permissions`; supone que esas tablas ya existen.

`SequelizeMeta` contiene esta migración, pero no existe una migración histórica que cree las tablas RBAC. Las tablas fueron creadas por `db.sync`.

`server.js` ejecuta `db.sync({ alter: false })` al arrancar. Esto puede crear tablas ausentes, pero no es una estrategia reproducible de cambios estructurales.

No existe un directorio de seeds ni un script general de inicialización de permisos.

## 5. Inventario de restricciones actuales

### 5.1. Middleware de roles

El middleware `verifyRole` se usa en las rutas de:

- auditoría;
- asignación de rol;
- conversión de prospecto;
- alta y borrado de clientes;
- borrado de máquinas;
- borrado de calibraciones;
- administración de roles;
- administración de permisos;
- borrado de tipos de máquinas;
- borrado de pozos;
- borrado de muestras;
- borrado de jornadas;
- faltantes de remitos;
- facturas y prefacturas;
- alícuotas;
- listas de precios;
- descuentos de cliente.

Todas estas verificaciones comparan nombres de roles.

### 5.2. Restricciones dentro de controladores

#### `controllers/remitos.js`

- `allRemitos`: si el rol no es Administrador, limita por vínculos `ClienteIngenieros` y por remitos creados por el usuario.
- `responderFaltantes`: usa `req.user.rol === Administrador` para definir si el informe es global.

Estas reglas son de alcance de datos, no una autorización funcional pura.

#### `controllers/prospectos.js`

- permite Administrador o Ingeniero;
- usa comparación directa de `req.user.rol`;
- aplica alcance por `ClienteIngenieros` a Ingenieros;
- un control adicional exige Administrador para conversión.

#### `controllers/clients.js`

- `allClientes` usa `req.user.rol === Ingeniero` para filtrar a los clientes asociados al usuario.

Es una regla de data scoping.

#### `controllers/userDashboard.js`

- `allServicesToClients` y `getDashboardTotals` aceptan Administrador o Ingeniero;
- Administrador obtiene todos los clientes;
- Ingeniero obtiene solo clientes vinculados;
- otros roles reciben 403.

#### `controllers/facturas.js` y `prefacturas.js`

- usan `esAdmin` para decidir si el usuario puede ver todos los clientes o solamente los vinculados.
- las rutas de escritura están protegidas por `verifyRole([Administrador])`.

#### `controllers/users.js`

- el login toma el primer rol y lo coloca en el JWT;
- `allIngenieros` filtra por `Roles.nombre = 'Ingeniero'`.

### 5.3. Restricciones de propiedad y aislamiento

Se encontraron reglas de alcance que deben conservarse:

- remitos: Administrador ve todo; otros usuarios reciben solo clientes vinculados y remitos de depósito creados por ellos;
- prospectos: Ingeniero recibe solo prospectos vinculados por `ClienteIngenieros`;
- clientes: Ingeniero recibe solo clientes vinculados;
- dashboard: Administrador ve todo; Ingeniero solo sus clientes;
- facturas/prefacturas: el alcance depende de `esAdmin` y vínculos de clientes;
- información asociada a clientes en rutas de máquinas, pozos, jornadas y muestras debe conservarse aunque no haya una verificación centralizada evidente.

Estas reglas no deben convertirse automáticamente en permisos RBAC.

## 6. Inventario de endpoints

El prefijo de Express es `/`. Todas las rutas siguientes al `router.use(verifyToken)` requieren autenticación. Las rutas anteriores son públicas.

### 6.1. Rutas públicas

| Módulo | Endpoint | Método | Restricción actual | Ubicación |
|---|---|---|---|---|
| Sistema | `/` | GET | Pública | `src/routes/index.js` |
| Auth | `/login` | POST | Pública | `src/routes/index.js` |
| Usuarios | `/user` | POST | Pública; crea usuario sin rol administrativo | `src/routes/index.js` |
| Prospectos | `/registro-prospecto/:token` | GET | Pública por token | `src/routes/index.js` |
| Prospectos | `/registro-prospecto/:token` | PUT | Pública por token | `src/routes/index.js` |
| Ubicaciones | `/paises` | GET | Pública | `src/routes/index.js` |
| Ubicaciones | `/paises/:pais_id/provincias` | GET | Pública | `src/routes/index.js` |
| Ubicaciones | `/provincias/:provincia_id/ciudades` | GET | Pública | `src/routes/index.js` |
| Informes | `/informes/resumen` | GET | Pública; endpoint externo/cron | `src/routes/index.js` |
| Informes | `/informes/resumennew` | GET | Pública; endpoint externo/cron | `src/routes/index.js` |
| Informes | `/informes/resumen-crm/send` | GET | Pública; endpoint externo/cron | `src/routes/index.js` |
| Calibraciones | `/calibraciones/:id/preview-pdf` | GET | Pública aunque el comentario dice Private | `src/routes/index.js` |

`POST /user` tiene una ruta pública antes de `router.use(verifyToken)`. La ruta protegida posterior con el mismo método/path es inalcanzable.

### 6.2. Rutas protegidas por autenticación

| Módulo | Endpoint | Método | Restricción actual | Ubicación |
|---|---|---|---|---|
| Auditoría | `/audit-logs` | GET | `verifyRole([Administrador])` | `src/routes/index.js` |
| Auth | `/auth/verify` | GET | Autenticación por JWT | `src/routes/index.js` |
| Usuarios | `/user` | POST | Autenticación; ruta duplicada inalcanzable | `src/routes/index.js` |
| Usuarios | `/user/logout` | POST | Autenticación | `src/routes/index.js` |
| Usuarios | `/user` | GET | Autenticación solamente | `src/routes/index.js` |
| Usuarios | `/user/ingenieros` | GET | Autenticación solamente | `src/routes/index.js` |
| Usuarios | `/user` | PUT | Autenticación solamente | `src/routes/index.js` |
| Usuarios | `/user/:user_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Usuarios | `/user/role` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Usuarios | `/user/:user_id/roles` | GET | Autenticación solamente | `src/routes/index.js` |
| Prospectos | `/prospectos` | POST | Autenticación; controlador exige Admin/Ingeniero | `src/routes/index.js`, `controllers/prospectos.js` |
| Prospectos | `/prospectos` | GET | Autenticación; controlador exige Admin/Ingeniero | `src/routes/index.js`, `controllers/prospectos.js` |
| Prospectos | `/prospectos/:id` | GET | Autenticación; controlador exige Admin/Ingeniero | `src/routes/index.js`, `controllers/prospectos.js` |
| Prospectos | `/prospectos/:id` | PUT | Autenticación; controlador exige Admin/Ingeniero | `src/routes/index.js`, `controllers/prospectos.js` |
| Prospectos | `/prospectos/:id/convertir` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Prospectos | `/prospectos/:id/invitacion` | POST | Autenticación; controlador exige Admin/Ingeniero | `src/routes/index.js`, `controllers/prospectos.js` |
| Clientes | `/clientes` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Clientes | `/clientes` | GET | Autenticación; alcance por rol en controlador | `src/routes/index.js`, `controllers/clients.js` |
| Clientes | `/clientes/:cliente_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Clientes | `/clientes/:cliente_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Clientes | `/clientes/:cliente_id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Máquinas | `/maquinas` | GET | Autenticación solamente | `src/routes/index.js` |
| Máquinas | `/maquinas/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Máquinas | `/clientes/:cliente_id/maquinas` | GET | Autenticación solamente | `src/routes/index.js` |
| Máquinas | `/clientes/:cliente_id/maquinas` | POST | Autenticación solamente | `src/routes/index.js` |
| Máquinas | `/clientes/:cliente_id/maquinas/:maquina_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones` | POST | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/clientes/:cliente_id/maquinas/:maquina_id/calibraciones` | GET | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/:calibracion_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/close/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/open/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Calibraciones | `/calibraciones/upload` | POST | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestrasAgua/upload` | POST | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas/upload` | POST | Autenticación solamente | `src/routes/index.js` |
| Roles | `/roles/:role_id` | GET | `verifyRole([Administrador])` | `src/routes/index.js` |
| Roles | `/roles` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Roles | `/roles` | GET | `verifyRole([Administrador])` | `src/routes/index.js` |
| Roles | `/roles/:role_id` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Roles | `/roles/:role_id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Permisos | `/permissions/:permission_id` | GET | `verifyRole([Administrador])` | `src/routes/index.js` |
| Permisos | `/permissions` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Permisos | `/permissions` | GET | `verifyRole([Administrador])` | `src/routes/index.js` |
| Permisos | `/permissions/:permission_id` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Permisos | `/permissions/:permission_id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Tipos de máquina | `/maquinas_tipos` | GET | Autenticación solamente | `src/routes/index.js` |
| Tipos de máquina | `/maquina_tipo` | POST | Autenticación solamente | `src/routes/index.js` |
| Tipos de máquina | `/maquina_tipo/:maquina_tipo_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Tipos de máquina | `/maquina_tipo` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Tipos de máquina | `/maquina_tipo/:maquina_tipo_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Pozos | `/pozos` | GET | Autenticación solamente | `src/routes/index.js` |
| Pozos | `/pozos/:pozo_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Pozos | `/pozos/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Pozos | `/clientes/:cliente_id/pozos` | GET | Autenticación solamente | `src/routes/index.js` |
| Pozos | `/clientes/:cliente_id/pozos` | POST | Autenticación solamente | `src/routes/index.js` |
| Pozos | `/clientes/:cliente_id/pozos/:pozo_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua` | GET | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua/:muestra_agua_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua` | POST | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua/:muestra_agua_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua/close/:muestra_agua_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua/open/:muestra_agua_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/muestras_agua` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Muestras | `/pozos/:pozo_id/muestras_agua` | GET | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/pozos/:pozo_id/muestras_agua/:muestra_agua_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/clientes/:cliente_id/pozos/:pozo_id/muestras_agua` | GET | Autenticación solamente | `src/routes/index.js` |
| Muestras | `/clientes/:cliente_id/pozos/:pozo_id/muestras_agua/:muestra_agua_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas` | GET | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas/:jornada_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/clientes/:cliente_id/jornadas` | GET | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/clientes/:cliente_id/jornadas` | POST | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas/close/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas/open/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Jornadas | `/jornadas/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Jornadas | `/clientes/:cliente_id/jornadas/:jornada_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Catálogos | `/tipoclientes` | GET | Autenticación solamente | `src/routes/index.js` |
| Catálogos | `/tiposervicios` | POST | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertas` | POST | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertas/:alerta_id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertas/:alerta_id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertaservicios` | POST | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertas/to_user/:to_user_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Alertas | `/alertas/from_user/:from_user_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Informes | `/informes/pozos_ok` | POST | Autenticación solamente | `src/routes/index.js` |
| Informes | `/informes/pozos` | POST | Autenticación solamente | `src/routes/index.js` |
| Informes | `/informes/muestra/:muestra_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/:id/pdf` | GET | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/:id/email-pdf` | POST | Autenticación solamente | `src/routes/index.js` |
| Calibraciones | `/calibraciones/pdfs/cleanup` | DELETE | Autenticación solamente; comentario indica admin | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/stats` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/analisis-chart` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/calibraciones-chart` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/jornadas-chart` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/services-chart` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/machines-chart` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard cliente | `/clientes/:cliente_id/upcoming-services` | GET | Autenticación solamente | `src/routes/index.js` |
| Dashboard usuario | `/dashboard/user/services` | POST | Autenticación; controlador aplica rol | `src/routes/index.js`, `controllers/userDashboard.js` |
| Dashboard usuario | `/dashboard/user/machines` | POST | Autenticación; controlador aplica rol | `src/routes/index.js`, `controllers/userDashboard.js` |
| Dashboard usuario | `/dashboard/user/servicesToClients` | GET | Autenticación; controlador aplica rol | `src/routes/index.js`, `controllers/userDashboard.js` |
| Dashboard usuario | `/dashboard/services/totales` | GET | Autenticación; controlador aplica rol | `src/routes/index.js`, `controllers/userDashboard.js` |
| Notas | `/clientes/:cliente_id/notas` | GET | Autenticación solamente | `src/routes/index.js` |
| Notas | `/clientes/:cliente_id/notas` | POST | Autenticación solamente | `src/routes/index.js` |
| Notas | `/clientes/:cliente_id/notas/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Notas | `/clientes/:cliente_id/notas/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Notas | `/user/:usuario_id/notas` | GET | Autenticación solamente | `src/routes/index.js` |
| Reportes | `/informes/resumen/rango` | POST | Autenticación solamente | `src/routes/index.js` |
| Reportes | `/reportes-crm/informe` | POST | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products` | GET | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products` | POST | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products/:id/image` | PUT | Autenticación solamente | `src/routes/index.js` |
| Productos | `/stock/products/:id/image` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Marcas | `/stock/product-brands` | GET | Autenticación solamente | `src/routes/index.js` |
| Marcas | `/stock/product-brands` | POST | Autenticación solamente | `src/routes/index.js` |
| Marcas | `/stock/product-brands/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Marcas | `/stock/product-brands/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Presentaciones | `/stock/presentations` | GET | Autenticación solamente | `src/routes/index.js` |
| Presentaciones | `/stock/presentations` | POST | Autenticación solamente | `src/routes/index.js` |
| Presentaciones | `/stock/presentations/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Presentaciones | `/stock/presentations/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Depósitos | `/stock/warehouses` | GET | Autenticación solamente | `src/routes/index.js` |
| Depósitos | `/stock/warehouses` | POST | Autenticación solamente | `src/routes/index.js` |
| Depósitos | `/stock/warehouses/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Depósitos | `/stock/warehouses/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Proveedores | `/stock/providers` | GET | Autenticación solamente | `src/routes/index.js` |
| Proveedores | `/stock/providers` | POST | Autenticación solamente | `src/routes/index.js` |
| Proveedores | `/stock/providers/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Proveedores | `/stock/providers/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Compras | `/stock/purchases` | GET | Autenticación solamente | `src/routes/index.js` |
| Compras | `/stock/purchases` | POST | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos` | GET | Autenticación; alcance por rol en controlador | `src/routes/index.js`, `controllers/remitos.js` |
| Remitos | `/stock/remitos/catalogo/:warehouse_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes/agrupados` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes/deposito/:deposito_id` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes/deposito/:deposito_id/agrupados` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes/ingeniero/:ingeniero_id` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/faltantes/ingeniero/:ingeniero_id/agrupados` | GET | `verifyRole([Administrador, Ingeniero])` | `src/routes/index.js` |
| Remitos | `/stock/remitos/:id` | GET | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos` | POST | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/internos` | POST | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:id/photo` | PUT | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:id/confirm` | PUT | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:id/cancel` | PUT | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:remitoId/archivos` | GET | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:remitoId/archivos` | POST | Autenticación solamente | `src/routes/index.js` |
| Remitos | `/stock/remitos/:remitoId/archivos/:archivoId` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Facturas | `/stock/facturas` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/facturas.js` |
| Facturas | `/stock/facturas/remitos-disponibles` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/facturas.js` |
| Facturas | `/stock/facturas/disponible` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/facturas.js` |
| Facturas | `/stock/facturas/cotizar` | POST | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/facturas.js` |
| Facturas | `/stock/facturas/:id` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/facturas.js` |
| Facturas | `/stock/facturas` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Facturas | `/stock/facturas/:id/datos` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Facturas | `/stock/facturas/:id/anular` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Prefacturas | `/stock/prefacturas` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/prefacturas.js` |
| Prefacturas | `/stock/prefacturas/:id` | GET | Autenticación; alcance por rol | `src/routes/index.js`, `controllers/prefacturas.js` |
| Prefacturas | `/stock/prefacturas` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Prefacturas | `/stock/prefacturas/:id/reservar` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Prefacturas | `/stock/prefacturas/:id/liberar` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Prefacturas | `/stock/prefacturas/:id/convertir` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/alicuotas` | GET | Autenticación solamente | `src/routes/index.js` |
| Listas de precios | `/stock/alicuotas` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/alicuotas/:id` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/alicuotas/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios` | GET | Autenticación solamente | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id/items` | GET | Autenticación solamente | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id/items` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id/items/:itemId` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Listas de precios | `/stock/listas-precios/:id/items/:itemId` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente` | GET | Autenticación solamente | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente/lista` | GET | Autenticación solamente | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente/masivo` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente` | POST | `verifyRole([Administrador])` | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente/:id` | PUT | `verifyRole([Administrador])` | `src/routes/index.js` |
| Descuentos | `/stock/descuentos-cliente/:id` | DELETE | `verifyRole([Administrador])` | `src/routes/index.js` |
| Rubros | `/stock/rubros` | GET | Autenticación solamente | `src/routes/index.js` |
| Rubros | `/stock/rubros` | POST | Autenticación solamente | `src/routes/index.js` |
| Rubros | `/stock/rubros/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Rubros | `/stock/rubros/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Subrubros | `/stock/subrubros` | GET | Autenticación solamente | `src/routes/index.js` |
| Subrubros | `/stock/subrubros` | POST | Autenticación solamente | `src/routes/index.js` |
| Subrubros | `/stock/subrubros/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Subrubros | `/stock/subrubros/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants` | GET | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants/full` | GET | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants` | POST | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants/:id` | PUT | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants/:id` | DELETE | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants/:id/ranking` | PUT | Autenticación solamente | `src/routes/index.js` |
| Variantes | `/stock/product-variants/:id/activo` | PUT | Autenticación solamente | `src/routes/index.js` |
| Stock | `/stock/warehouse/:warehouse_id` | GET | Autenticación solamente | `src/routes/index.js` |
| Stock | `/stock/all` | GET | Autenticación solamente | `src/routes/index.js` |
| Movimientos | `/stock/movements` | GET | Autenticación solamente | `src/routes/index.js` |
| Movimientos | `/stock/movements/warehouse/:warehouse_id` | GET | Autenticación solamente | `src/routes/index.js` |

## 7. Funcionalidades sin protección funcional

Estas rutas tienen autenticación, pero no tienen restricción de rol o permiso:

- administración de usuarios (`GET /user`, `PUT /user`, `GET /user/:user_id`);
- creación de usuarios por la ruta protegida duplicada (inalcanzable);
- mayoría de operaciones de clientes, máquinas, calibraciones, pozos, muestras y jornadas;
- alta/edición/borrado de catálogos de productos, marcas, presentaciones, depósitos, proveedores y rubros;
- creación/confirmación/cancelación de remitos;
- operaciones de alertas y notas;
- operaciones de dashboard;
- generación de informes;
- limpieza de PDFs;
- operaciones de stock y movimientos.

La protección por autenticación no determina qué acción puede realizar un usuario.

## 8. Inconsistencias y problemas detectados

### 8.1. Seguridad

1. El rol proviene del JWT y no se vuelve a validar contra la base.
2. El JWT conserva solamente el primer rol.
3. Los cambios de rol no revocan acceso hasta que expire el token.
4. Las rutas de escritura de stock están abiertas a cualquier usuario autenticado.
5. `POST /user` es público y la ruta protegida con el mismo path es inalcanzable.
6. `/calibraciones/:id/preview-pdf` está antes de `router.use(verifyToken)` y es pública.
7. Los comentarios de `authMiddleware` y `adminMiddleware` están desactivados en rutas PDF; la autenticación global sí aplica a esas rutas.
8. `/calibraciones/pdfs/cleanup` dice Admin only en comentario, pero no tiene `verifyRole`.
9. Los controladores utilizan nombres de rol distribuidos, dificultando cambios de nomenclatura.
10. Los permisos no pueden invalidar un token antiguo.

### 8.2. Modelo de datos

1. `permissions.nombre` no tiene UNIQUE.
2. `roles.nombre` no tiene UNIQUE.
3. `role_permissions` no tiene FKs reales.
4. `user_roles` no tiene FKs reales.
5. `RolePermissions` no declara PK/UNIQUE en el modelo.
6. Las asociaciones usan `constraints: false`.
7. `permissions` no tiene `paranoid`; el borrado físico puede romper asignaciones.
8. `role_permissions` no tiene timestamps.

### 8.3. Administración

1. `controllers/permissions.js -> updatePermission` usa `name`/`description`, pero el modelo usa `nombre`/`descripcion`; además usa `nombre` sin declararlo.
2. Las rutas de permisos usan `:permission_id`, pero el controlador destructura `id`.
3. `controllers/role_permissions.js` usa `roleId`/`permissionId`, mientras el modelo usa `role_id`/`permission_id`.
4. `RolePermissions.findByPk(id)` no es válido para una tabla con PK compuesta.
5. Las rutas de `role_permissions` están comentadas.
6. `controllers/user_roles.js -> assignRoleToUser` crea `{ user_id: role_id, role_id }`, intercambiando el ID de usuario.
7. `controllers/user_roles.js` usa `UserRole.findByPk(user_id)` sobre una PK compuesta.
8. `controllers/users.js -> updateUser` puede reemplazar el rol del usuario sin una autorización específica en el controlador.
9. No existe un endpoint para consultar permisos de un rol.

### 8.4. Inicialización

1. No existe seed general de permisos.
2. La migración de auditoría supone tablas RBAC creadas por `db.sync`.
3. La migración usa nombre de rol literal `Administrador`.
4. No existe una asignación inicial reproducible para Ingeniero o Cliente.
5. No existe una estrategia de actualización de permisos sin sobrescribir asignaciones personalizadas.

## 9. Recomendaciones para la refactorización

### 9.1. Arquitectura

Mantener las tablas existentes:

`users -> user_roles -> roles -> role_permissions -> permissions`

Implementar:

- `authenticate`: valida JWT y carga el usuario;
- `authorize(...permissions)`: verifica permisos;
- una política explícita AND/OR cuando se requieran varios permisos;
- consultas de permisos desde la base en cada petición o con caché invalidable;
- separación estricta entre autenticación, autorización y data scoping.

### 9.2. Identidad y JWT

No confiar en roles/permisos incluidos en el JWT como fuente de autorización. Opciones:

- mantener solo `id` y `email` en el JWT;
- consultar roles/permisos al autenticar;
- cargar permisos en `req.user` desde la base;
- invalidar inmediatamente cambios de permisos al modificar `role_permissions`.

El requerimiento de cambios inmediatos hace preferible una consulta por petición o una caché con invalidación controlada.

### 9.3. Modelo de permisos

Usar nombres funcionales `recurso.accion`, por ejemplo:

- `clientes.view`, `clientes.create`, `clientes.update`, `clientes.delete`;
- `productos.view`, `productos.create`, `productos.update`, `productos.delete`;
- `remitos.view`, `remitos.create`, `remitos.confirm`, `remitos.cancel`;
- `facturas.view`, `facturas.create`, `facturas.cancel`;
- `usuarios.view`, `usuarios.create`, `usuarios.update`, `usuarios.delete`;
- `roles.view`, `roles.manage`;
- `permissions.manage`.

El catálogo definitivo debe surgir del inventario real de operaciones.

### 9.4. Integridad

Antes de implementar la autorización:

- agregar UNIQUE sobre `permissions.nombre`;
- definir PK/UNIQUE en el modelo `RolePermissions`;
- evaluar migraciones para FKs de `user_roles` y `role_permissions`;
- evitar `sequelize.sync({ alter: true })`;
- no eliminar usuarios, roles, permisos o asignaciones existentes.

### 9.5. Administración

Crear o corregir endpoints para:

- listar permisos;
- consultar permisos de un rol;
- asignar/revocar permisos;
- administrar roles;
- impedir que un usuario se asigna permisos sin autorización.

Los endpoints de administración deben usar permisos específicos (`roles.manage`, `permissions.manage`) y no `verifyRole`.

### 9.6. Orden de implementación

1. Corregir el modelo de `RolePermissions` y el catálogo de permisos.
2. Implementar `authorize` sin retirar controles existentes.
3. Cargar permisos desde la base.
4. Migrar rutas críticas por módulo.
5. Conservar reglas de data scoping.
6. Crear seeds idempotentes.
7. Agregar pruebas de 401, 403, permisos múltiples, revocación y aislamiento.
8. Retirar `verifyRole` solamente después de validar el nuevo sistema.

## 10. Decisiones de seguridad que deben resolverse antes de implementar

1. ¿`POST /user` debe ser público o solo Admin?
2. ¿`/calibraciones/:id/preview-pdf` debe ser público?
3. ¿Qué rol puede administrar usuarios y asignar roles?
4. ¿Qué permisos deben tener Administrador, Ingeniero y Cliente?
5. ¿El rol Cliente debe tener permisos de lectura de dashboard o solo acceso a datos propios?
6. ¿Las operaciones de stock deben ser exclusivas de Administrador o requieren permisos separados?
7. ¿La revocación de permisos debe ser inmediata aun si existe un JWT vigente?
8. ¿Los permisos de una ruta deben combinarse con AND u OR?

Estas decisiones afectan seguridad y no deben asumirse por nombre de rol.

## 11. Criterio de aceptación para la siguiente etapa

La siguiente etapa puede comenzar cuando:

- exista un catálogo de permisos confirmado;
- se haya definido la asignación inicial por rol;
- se haya decidido la estrategia de carga/invalidation;
- se haya corregido el modelo de `RolePermissions`;
- se haya acordado el tratamiento de rutas públicas y rutas duplicadas.

La implementación deberá preservar todas las reglas de data scoping y las excepciones de negocio identificadas.
