// models/index.js
import db from '../config/database.js';
import Users from './users.js';
import Roles from './roles.js';
import Permissions from './permissions.js';
import UserRoles from './user_roles.js';
import RolePermissions from './role_permissions.js';
import Maquinas from './maquinas.js';
import Calibraciones from './calibraciones.js';
import Clientes from './clientes.js';
import ClienteIngenieros from './clientesIngenieros.js';
import MaquinaTipo from './maquina_tipo.js';
import Pozo from './pozo.js';
import MuestraAgua from './muestra_agua.js';
import Jornada from './jornada.js';
import TipoClientes from './tipoClientes.js';
import Alertas from './alertas.js';
import TipoServicios from './tiposServicios.js';
import Pais from './paises.js';
import Provincia from './provincias.js';
import Ciudad from './ciudades.js';

import Notas from './notas.js';
import Products from './products.js';
import ProductBrands from './productBrands.js';
import ProductPresentations from './productPresentations.js';
import ProductLots from './productLots.js';
import Warehouses from './warehouses.js';
import Providers from './providers.js';
import WarehouseStock from './warehouseStock.js';
import Purchases from './purchases.js';
import PurchaseItems from './purchaseItems.js';
import PurchaseItemLots from './purchaseItemLots.js';
import Remitos from './remitos.js';
import RemitoItems from './remitoItems.js';
import RemitoItemLots from './remitoItemLots.js';
import StockMovements from './stockMovements.js';
import PurchaseItemDestinations from './purchaseItemDestinations.js';
import Rubros from './rubros.js';
import Subrubros from './subrubros.js';
import ProductVariants from './productVariants.js';
import RemitoArchivos from './remitoArchivos.js';
import Facturas from './facturas.js';
import FacturaItems from './facturaItems.js';
import Prefacturas from './prefacturas.js';
import PrefacturaItems from './prefacturaItems.js';
import PriceLists from './priceLists.js';
import PriceListItems from './priceListItems.js';
import CustomerProductDiscounts from './customerProductDiscounts.js';
import TaxRates from './taxRates.js';
import ClienteInvitaciones from './clienteInvitaciones.js';
import AuditLogs from './auditLogs.js';
import { registerModelAuditHooks } from '../services/modelAuditHooks.js';

// ============================================================================
// ASOCIACIONES GEOGRÁFICAS
// ============================================================================
Pais.hasMany(Provincia, {
  foreignKey: 'pais_id',
  as: 'provincias',
  constraints: false,
});

Provincia.belongsTo(Pais, {
  foreignKey: 'pais_id',
  as: 'pais',
  constraints: false,
});

Provincia.hasMany(Ciudad, {
  foreignKey: 'provincia_id',
  as: 'ciudades',
  constraints: false,
});

Ciudad.belongsTo(Provincia, {
  foreignKey: 'provincia_id',
  as: 'provincia',
  constraints: false,
});

// ============================================================================
// ASOCIACIONES USERS - ROLES - PERMISSIONS
// ============================================================================
Users.belongsToMany(Roles, {
  through: UserRoles,
  foreignKey: 'user_id',
  otherKey: 'role_id',
  as: 'roles',
  constraints: false, // ✅ AGREGAR
});

Roles.belongsToMany(Users, {
  through: UserRoles,
  foreignKey: 'role_id',
  otherKey: 'user_id',
  as: 'usuarios',
  constraints: false, // ✅ AGREGAR
});

Roles.belongsToMany(Permissions, {
  through: RolePermissions,
  foreignKey: 'role_id',
  otherKey: 'permission_id',
  as: 'permisos',
  constraints: false, // ✅ AGREGAR
});

Permissions.belongsToMany(Roles, {
  through: RolePermissions,
  foreignKey: 'permission_id',
  otherKey: 'role_id',
  as: 'roles',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES USERS - CLIENTES
// ============================================================================

// User → Cliente (One-to-One)
Users.hasOne(Clientes, {
  foreignKey: 'user_id',
  as: 'clienteInfo',
  constraints: false, // ✅ AGREGAR
});

Clientes.belongsTo(Users, {
  foreignKey: 'user_id',
  as: 'user',
  constraints: false, // ✅ AGREGAR
});

Clientes.hasMany(ClienteInvitaciones, {
  foreignKey: 'cliente_id',
  as: 'invitaciones',
  constraints: false,
});
ClienteInvitaciones.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'prospecto',
  constraints: false,
});
Users.hasMany(ClienteInvitaciones, {
  foreignKey: 'creado_por',
  as: 'invitacionesProspectosCreadas',
  constraints: false,
});
ClienteInvitaciones.belongsTo(Users, {
  foreignKey: 'creado_por',
  as: 'creador',
  constraints: false,
});

// Clientes ↔ Ingenieros (Many-to-Many)
Clientes.belongsToMany(Users, {
  through: ClienteIngenieros,
  foreignKey: 'cliente_id',
  otherKey: 'user_id',
  as: 'ingenieros',
  constraints: false, // ✅ AGREGAR
});

Users.belongsToMany(Clientes, {
  through: ClienteIngenieros,
  foreignKey: 'user_id',
  otherKey: 'cliente_id',
  as: 'clientesAsignados',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES CLIENTES - TIPO CLIENTES
// ============================================================================

Clientes.belongsTo(TipoClientes, {
  foreignKey: 'tipo_cliente_id',
  as: 'tipoCliente',
  constraints: false, // ✅ AGREGAR
});

TipoClientes.hasMany(Clientes, {
  foreignKey: 'tipo_cliente_id',
  as: 'clientes',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES CLIENTES - ENTIDADES RELACIONADAS
// ============================================================================

Clientes.hasMany(Maquinas, {
  foreignKey: 'cliente_id',
  as: 'maquinas',
  constraints: false, // ✅ AGREGAR
});

Maquinas.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
  constraints: false, // ✅ AGREGAR
});

Clientes.hasMany(Pozo, {
  foreignKey: 'cliente_id',
  as: 'pozos',
  constraints: false, // ✅ AGREGAR
});

Pozo.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
  constraints: false, // ✅ AGREGAR
});

Clientes.hasMany(Jornada, {
  foreignKey: 'cliente_id',
  as: 'jornadas',
  constraints: false, // ✅ AGREGAR
});

Jornada.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES MAQUINAS
// ============================================================================

Maquinas.belongsTo(MaquinaTipo, {
  foreignKey: 'tipo_maquina',
  as: 'tipo',
  constraints: false, // ✅ AGREGAR
});

MaquinaTipo.hasMany(Maquinas, {
  foreignKey: 'tipo_maquina',
  as: 'maquinas',
  constraints: false, // ✅ AGREGAR
});

Maquinas.hasMany(Calibraciones, {
  foreignKey: 'maquina_id',
  as: 'calibracionesmaquina',
  constraints: false, // ✅ AGREGAR
});

Calibraciones.belongsTo(Maquinas, {
  foreignKey: 'maquina_id',
  as: 'maquina',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES CALIBRACIONES - USUARIO INGENIERO
// ============================================================================
Users.hasMany(Calibraciones, {
  foreignKey: 'responsable_id',
  as: 'calibraciones',
  constraints: false, // ✅ AGREGAR
});

Calibraciones.belongsTo(Users, {
  foreignKey: 'responsable_id',
  as: 'ingenieroResponsable',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES POZOS - MUESTRAS DE AGUA
// ============================================================================

Pozo.hasMany(MuestraAgua, {
  foreignKey: 'pozo_id',
  as: 'muestrasAgua',
  constraints: false, // ✅ AGREGAR
});

MuestraAgua.belongsTo(Pozo, {
  foreignKey: 'pozo_id',
  as: 'pozo',
  constraints: false, // ✅ AGREGAR
});

// ============================================================================
// ASOCIACIONES Alertas  <==> TiposAlertas
// ============================================================================

// Cliente -> Alertas
Clientes.hasMany(Alertas, {
  foreignKey: 'usuario_to_id',
  as: 'alertas',
});

Alertas.belongsTo(Clientes, {
  foreignKey: 'usuario_to_id',
  as: 'cliente',
});

// TipoServicio -> Alertas
TipoServicios.hasMany(Alertas, {
  foreignKey: 'tipo_servicio_id',
  as: 'alertas',
});

Alertas.belongsTo(TipoServicios, {
  foreignKey: 'tipo_servicio_id',
  as: 'tipoServicio',
});

// ===============================================
// ASOCIACIONES POLIMÓRFICAS Alertas
// ===============================================

/* 
NO pongas belongsTo porque no hay FK real.
¿Qué hace scope? 
Le dice a Sequelize:
Solo unir donde entidad_tipo = 'muestra_agua'
*/

// MuestraAgua -> Alertas
MuestraAgua.hasMany(Alertas, {
  foreignKey: 'entidad_id',
  constraints: false,
  scope: {
    entidad_tipo: 'muestra_agua',
  },
  as: 'alertas',
});

// Calibracion -> Alertas
Calibraciones.hasMany(Alertas, {
  foreignKey: 'entidad_id',
  constraints: false,
  scope: {
    entidad_tipo: 'calibracion',
  },
  as: 'alertas',
});
//================================================
// ASOCIAcion NOTAS - USERS 
// ===============================================

Notas.belongsTo(Users, {
  foreignKey: 'usuario_id',
  as: 'usuario',
});

Users.hasMany(Notas, {
  foreignKey: 'usuario_id',
  as: 'notas',
});
// ===============================================
// ASOCIACIONES Clientes - Notas
// ===============================================

Notas.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
});

Clientes.hasMany(Notas, {
  foreignKey: 'cliente_id',
  as: 'notasCliente',
});

// ===============================================
// ASOCIACIONES  USERS => MuestraAgua / Jornadas
// ===============================================

MuestraAgua.belongsTo(Users, {
  foreignKey: 'responsable_id',
  as: 'responsable',
});

Jornada.belongsTo(Users, {
  foreignKey: 'responsable_id',
  as: 'responsable',
});

Users.hasMany(MuestraAgua, {
  foreignKey: 'responsable_id',
  as: 'muestrasResponsables',
});

Users.hasMany(Jornada, {
  foreignKey: 'responsable_id',
  as: 'jornadasResponsables',
});

// ===============================================
// ASOCIACIONES Alertas  <==> MUESTRAS DE AGUA
// ===============================================

// // 🔹 UNA alerta puede generar MUCHAS muestras
// Alertas.hasMany(MuestraAgua, {
//   foreignKey: 'id_alerta_origen',
//   as: 'alertaMuestras',
// });

// // 🔹 UNA muestra pertenece a UNA alerta (opcional)
// MuestraAgua.belongsTo(Alertas, {
//   foreignKey: 'id_alerta_origen',
//   as: 'muestrasAlerta',
// });

// ===============================================
// ASOCIACIONES Alertas  <==> CALIBRACIONES
// ===============================================

// // 🔹 UNA alerta puede generar MUCHAS muestras
// Alertas.hasMany(Calibraciones, {
//   foreignKey: 'id_alerta_origen',
//   as: 'calibracionesAlerta',
// });

// // 🔹 UNA muestra pertenece a UNA alerta (opcional)
// Calibraciones.belongsTo(Alertas, {
//   foreignKey: 'id_alerta_origen',
//   as: 'alertaCalibraciones',
// });

// ===============================================
// ASOCIACIONES Alertas  <==> JORNADAS
// ===============================================

// // 🔹 UNA alerta puede generar MUCHAS muestras
// Alertas.hasMany(Jornada, {
//   foreignKey: 'id_alerta_origen',
//   as: 'jornadaAlerta',
// });

// // 🔹 UNA muestra pertenece a UNA alerta (opcional)
// Jornada.belongsTo(Alertas, {
//   foreignKey: 'id_alerta_origen',
//   as: 'alertaJornada',
// });

// ============================================================================
// ASOCIACIONES REMITOS MODULE
// ============================================================================

// ProductPresentations self-referencing (unidad base)
ProductPresentations.belongsTo(ProductPresentations, {
  foreignKey: 'unidad_base_id',
  as: 'unidadBase',
});

// ProductLots → ProductVariants (Many-to-One)
ProductLots.belongsTo(ProductVariants, {
  foreignKey: 'product_variant_id',
  as: 'variante',
});
ProductVariants.hasMany(ProductLots, {
  foreignKey: 'product_variant_id',
  as: 'lotes',
});

// ProductVariants → Products (Many-to-One)
ProductVariants.belongsTo(Products, {
  foreignKey: 'product_id',
  as: 'producto',
});
Products.hasMany(ProductVariants, {
  foreignKey: 'product_id',
  as: 'variantes',
});

// ProductVariants → ProductPresentations (Many-to-One)
ProductVariants.belongsTo(ProductPresentations, {
  foreignKey: 'presentation_id',
  as: 'presentacion',
});
ProductPresentations.hasMany(ProductVariants, {
  foreignKey: 'presentation_id',
  as: 'variantes',
});

// Products → Rubros (Many-to-One)
Products.belongsTo(ProductBrands, {
  foreignKey: 'brand_id',
  as: 'brand',
});
ProductBrands.hasMany(Products, {
  foreignKey: 'brand_id',
  as: 'products',
});

Products.belongsTo(Rubros, {
  foreignKey: 'rubro_id',
  as: 'rubro',
});
Rubros.hasMany(Products, {
  foreignKey: 'rubro_id',
  as: 'productos',
});

// Products → Subrubros (Many-to-One)
Products.belongsTo(Subrubros, {
  foreignKey: 'subrubro_id',
  as: 'subrubro',
});
Subrubros.hasMany(Products, {
  foreignKey: 'subrubro_id',
  as: 'productos',
});

// Subrubros → Rubros (Many-to-One)
Subrubros.belongsTo(Rubros, {
  foreignKey: 'rubro_id',
  as: 'rubro',
});
Rubros.hasMany(Subrubros, {
  foreignKey: 'rubro_id',
  as: 'subrubros',
});

// WarehouseStock → Warehouses
WarehouseStock.belongsTo(Warehouses, {
  foreignKey: 'warehouse_id',
  as: 'deposito',
});
Warehouses.hasMany(WarehouseStock, {
  foreignKey: 'warehouse_id',
  as: 'stock',
});

// WarehouseStock → ProductLots
WarehouseStock.belongsTo(ProductLots, {
  foreignKey: 'product_lot_id',
  as: 'lote',
});

// Purchases → Providers
Purchases.belongsTo(Providers, {
  foreignKey: 'provider_id',
  as: 'proveedor',
});
Providers.hasMany(Purchases, {
  foreignKey: 'provider_id',
  as: 'compras',
});

// Purchases → Warehouses
Purchases.belongsTo(Warehouses, {
  foreignKey: 'warehouse_id',
  as: 'deposito',
});

// Purchases → Users (created_by)
Purchases.belongsTo(Users, {
  foreignKey: 'created_by',
  as: 'creadoPor',
});

// Purchases → PurchaseItems
Purchases.hasMany(PurchaseItems, {
  foreignKey: 'purchase_id',
  as: 'items',
});
PurchaseItems.belongsTo(Purchases, {
  foreignKey: 'purchase_id',
  as: 'compra',
});

// PurchaseItems → ProductVariants
PurchaseItems.belongsTo(ProductVariants, {
  foreignKey: 'product_variant_id',
  as: 'variante',
});

// PurchaseItems → PurchaseItemLots
PurchaseItems.hasMany(PurchaseItemLots, {
  foreignKey: 'purchase_item_id',
  as: 'lotes',
});
PurchaseItemLots.belongsTo(PurchaseItems, {
  foreignKey: 'purchase_item_id',
  as: 'itemCompra',
});

// PurchaseItemLots → ProductLots
PurchaseItemLots.belongsTo(ProductLots, {
  foreignKey: 'product_lot_id',
  as: 'lote',
});

// PurchaseItems → PurchaseItemDestinations
PurchaseItems.hasMany(PurchaseItemDestinations, {
  foreignKey: 'purchase_item_id',
  as: 'destinos',
});
PurchaseItemDestinations.belongsTo(PurchaseItems, {
  foreignKey: 'purchase_item_id',
  as: 'itemCompra',
});

// PurchaseItemDestinations → Warehouses
PurchaseItemDestinations.belongsTo(Warehouses, {
  foreignKey: 'warehouse_id',
  as: 'deposito',
});

// Remitos → Warehouses (origin)
Remitos.belongsTo(Warehouses, {
  foreignKey: 'origin_warehouse_id',
  as: 'depositoOrigen',
});

Remitos.belongsTo(Warehouses, {
  foreignKey: 'destination_warehouse_id',
  as: 'depositoDestino',
});

// Remitos → Clientes (destination)
Remitos.belongsTo(Clientes, {
  foreignKey: 'destination_client_id',
  as: 'cliente',
});

// Remitos → Users (created_by)
Remitos.belongsTo(Users, {
  foreignKey: 'created_by',
  as: 'creadoPor',
});

// Remitos → Users (confirmed_by)
Remitos.belongsTo(Users, {
  foreignKey: 'confirmed_by',
  as: 'confirmadoPor',
});

// Remitos → Users (cancelled_by)
Remitos.belongsTo(Users, {
  foreignKey: 'cancelled_by',
  as: 'canceladoPor',
});

// Remitos → RemitoItems
Remitos.hasMany(RemitoItems, {
  foreignKey: 'remito_id',
  as: 'items',
});
RemitoItems.belongsTo(Remitos, {
  foreignKey: 'remito_id',
  as: 'remito',
});

// Remitos → RemitoArchivos
Remitos.hasMany(RemitoArchivos, {
  foreignKey: 'remito_id',
  as: 'archivos',
});
RemitoArchivos.belongsTo(Remitos, {
  foreignKey: 'remito_id',
  as: 'remito',
});

// RemitoArchivos → Users (uploaded_by)
RemitoArchivos.belongsTo(Users, {
  foreignKey: 'uploaded_by',
  as: 'subidoPor',
});

// Facturas → Clientes (facturación / anticipo de un cliente)
Facturas.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
});

// Facturas → Users (created_by)
Facturas.belongsTo(Users, {
  foreignKey: 'created_by',
  as: 'creadoPor',
});

// Facturas → FacturaItems (1 factura → N líneas por ítem de remito).
// Ojo: el alias 'remitos' es de compatibilidad con la UI actual, que
// lee factura.remitos[].cantidad_facturada. La migración de datos
// crea una fila por remito (remito_item_id NULL); la facturación nueva
// pasa a ser por ítem. Se renombra en la reescritura de la UI.
Facturas.hasMany(FacturaItems, {
  foreignKey: 'factura_id',
  as: 'remitos',
});
FacturaItems.belongsTo(Facturas, {
  foreignKey: 'factura_id',
  as: 'factura',
});

// Remitos → FacturaItems (1 remito → N facturas parciales / líneas)
Remitos.hasMany(FacturaItems, {
  foreignKey: 'remito_id',
  as: 'facturaciones',
});
FacturaItems.belongsTo(Remitos, {
  foreignKey: 'remito_id',
  as: 'remito',
});

// FacturaItems → RemitoItems / PrefacturaItems
FacturaItems.belongsTo(RemitoItems, {
  foreignKey: 'remito_item_id',
  as: 'itemRemito',
});
FacturaItems.belongsTo(PrefacturaItems, {
  foreignKey: 'prefactura_item_id',
  as: 'prefacturaItem',
});

// Prefacturas → Clientes / Users / PrefacturaItems
Prefacturas.belongsTo(Clientes, {
  foreignKey: 'cliente_id',
  as: 'cliente',
});
Prefacturas.belongsTo(Users, {
  foreignKey: 'created_by',
  as: 'creadoPor',
});
Prefacturas.hasMany(PrefacturaItems, {
  foreignKey: 'prefactura_id',
  as: 'items',
});
PrefacturaItems.belongsTo(Prefacturas, {
  foreignKey: 'prefactura_id',
  as: 'prefactura',
});
PrefacturaItems.belongsTo(RemitoItems, {
  foreignKey: 'remito_item_id',
  as: 'itemRemito',
});
PrefacturaItems.belongsTo(PriceLists, {
  foreignKey: 'price_list_id',
  as: 'listaPrecio',
});

// PriceListItems → PriceLists / ProductVariants
PriceLists.hasMany(PriceListItems, {
  foreignKey: 'price_list_id',
  as: 'items',
});
PriceListItems.belongsTo(PriceLists, {
  foreignKey: 'price_list_id',
  as: 'listaPrecio',
});
PriceListItems.belongsTo(ProductVariants, {
  foreignKey: 'product_variant_id',
  as: 'variante',
});

// CustomerProductDiscounts → Clientes / Products (descuento particular
// por cliente sobre el producto; alcanza a todas sus variantes)
Clientes.hasMany(CustomerProductDiscounts, {
  foreignKey: 'customer_id',
  as: 'descuentos',
  onDelete: 'CASCADE',
});
CustomerProductDiscounts.belongsTo(Clientes, {
  foreignKey: 'customer_id',
  as: 'cliente',
});
Products.hasMany(CustomerProductDiscounts, {
  foreignKey: 'product_id',
  as: 'descuentosClientes',
  onDelete: 'RESTRICT',
});
CustomerProductDiscounts.belongsTo(Products, {
  foreignKey: 'product_id',
  as: 'producto',
});

// RemitoItems → ProductVariants
RemitoItems.belongsTo(ProductVariants, {
  foreignKey: 'product_variant_id',
  as: 'variante',
});

// RemitoItems → RemitoItemLots
RemitoItems.hasMany(RemitoItemLots, {
  foreignKey: 'remito_item_id',
  as: 'lotes',
});
RemitoItemLots.belongsTo(RemitoItems, {
  foreignKey: 'remito_item_id',
  as: 'itemRemito',
});

// RemitoItemLots → ProductLots
RemitoItemLots.belongsTo(ProductLots, {
  foreignKey: 'product_lot_id',
  as: 'lote',
});

// StockMovements → Warehouses
StockMovements.belongsTo(Warehouses, {
  foreignKey: 'warehouse_id',
  as: 'deposito',
});

// StockMovements → ProductLots
StockMovements.belongsTo(ProductLots, {
  foreignKey: 'product_lot_id',
  as: 'lote',
});

// StockMovements → Remitos
StockMovements.belongsTo(Remitos, {
  foreignKey: 'remito_id',
  as: 'remito',
});

// StockMovements → Users (created_by)
StockMovements.belongsTo(Users, {
  foreignKey: 'created_by',
  as: 'creadoPor',
});

Users.hasMany(AuditLogs, { foreignKey: 'user_id', as: 'auditLogs', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
AuditLogs.belongsTo(Users, { foreignKey: 'user_id', as: 'actor', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
registerModelAuditHooks(db);

// ============================================================================
// EXPORTAR TODO
// ============================================================================
export { db };
export {
  Users,
  Roles,
  Permissions,
  UserRoles,
  RolePermissions,
  Clientes,
  ClienteIngenieros,
  Maquinas,
  Calibraciones,
  MaquinaTipo,
  Pozo,
  MuestraAgua,
  Jornada,
  TipoClientes,
  TipoServicios,
  Alertas,
  Notas,
  Pais,
  Provincia,
  Ciudad,
  Products,
  ProductBrands,
  ProductPresentations,
  ProductLots,
  ProductVariants,
  Rubros,
  Subrubros,
  Warehouses,
  Providers,
  WarehouseStock,
  Purchases,
  PurchaseItems,
  PurchaseItemLots,
  PurchaseItemDestinations,
  Remitos,
  RemitoItems,
  RemitoItemLots,
  RemitoArchivos,
  Facturas,
  FacturaItems,
  Prefacturas,
  PrefacturaItems,
  PriceLists,
  PriceListItems,
  CustomerProductDiscounts,
  TaxRates,
  StockMovements,
  ClienteInvitaciones,
  AuditLogs,
};
