import express from 'express';
import { ROLES } from '../config/constants/roles.js';
import { verifyToken, verifyRole } from '../middlewares/auth.js';
import {
  addUser,
  allUsers,
  updateUser,
  getUser,
  login,
  verify,
  logout,
  allIngenieros,
} from '../controllers/users.js';
import {
  addRole,
  allRoles,
  updateRole,
  getRole,
  deleteRole,
} from '../controllers/roles.js';
import {
  addPermission,
  allPermissions,
  downPermission,
  updatePermission,
  getPermissionById,
} from '../controllers/permissions.js';
import {
  allUserRoles,
  addUserRole,
  downUserRole,
  assignRoleToUser,
  getUserRoles,
} from '../controllers/user_roles.js';
import {
  allRolePermissions,
  addRolePermission,
  downRolePErmission,
} from '../controllers/role_permissions.js';
import {
  addClient,
  allClientes,
  upCliente,
  getCliente,
  deleteClient,
} from '../controllers/clients.js';
import {
  allMaquinas,
  addMaquina,
  maquinasUser,
  updateMaquina,
  maquinasCliente,
  delMaquina,
} from '../controllers/maquinas.js';
// import {
//   addCalibraciones,
//   calibracionesMaquinas,
//   updateCalibraciones,
//   uploadArchivoCalibracion,
//   generarPDF,
//   previsualizarPDF,
//   enviarPDFPorEmail,
//   limpiarPDFsAntiguos,
// } from '../controllers/calibraciones.js';
import * as calibracionController from '../controllers/calibraciones.js';
import { allTipoClientes } from '../controllers/tipoClientes.js';

import { uploadCalibraciones } from '../middlewares/uploadCalibraciones.js';
import { uploadMuestrasAgua } from '../middlewares/uploadMuestras.js';
import { uploadJornadas } from '../middlewares/uploadMuestras.js';
import { uploadRemitos } from '../middlewares/uploadRemitos.js';
import { uploadProductos } from '../middlewares/uploadProductos.js';

import * as maquinaTipoController from '../controllers/maquinas_tipos.js';
import * as pozoController from '../controllers/pozos.js';
import * as muestrasAguaController from '../controllers/muestras_agua.js';
import * as jornadaController from '../controllers/jornadas.js';
import controllersTipoServicios from '../controllers/tipoServicios.js';
import controllersAlertas from '../controllers/alertas.js';
import * as clientDashboardController from '../controllers/clienteDashboard.js';
import * as userDashboard from '../controllers/userDashboard.js';
import * as ubicacionesController from '../controllers/ubicaciones.js';

import pdfMuetraAguaService from '../services/pdf/pdfMuestraAguaService.js';
import { uploadArchivo } from '../utils/files/uploadFiles.js';
import InformesPdf from '../controllers/informesPdf.js';
import * as notas from '../controllers/notas.js';
import * as productsController from '../controllers/products.js';
import * as productPresentationsController from '../controllers/productPresentations.js';
import * as productBrandsController from '../controllers/productBrands.js';
import * as warehousesController from '../controllers/warehouses.js';
import * as providersController from '../controllers/providers.js';
import * as purchasesController from '../controllers/purchases.js';
import * as remitosController from '../controllers/remitos.js';
import * as remitoArchivosController from '../controllers/remitoArchivos.js';
import * as facturasController from '../controllers/facturas.js';
import * as prefacturasController from '../controllers/prefacturas.js';
import * as listasPreciosController from '../controllers/listasPrecios.js';
import * as descuentosClienteController from '../controllers/descuentosCliente.js';
import * as warehouseStockController from '../controllers/warehouseStock.js';
import * as stockMovementsController from '../controllers/stockMovements.js';
import * as rubrosController from '../controllers/rubros.js';
import * as subrubrosController from '../controllers/subrubros.js';
import * as productVariantsController from '../controllers/productVariants.js';
import { listAuditLogs } from '../controllers/auditLogs.js';
import {
  crearProspecto,
  listarProspectos,
  obtenerProspecto,
  actualizarProspecto,
  convertirProspecto,
  crearInvitacion,
  consultarInvitacion,
  completarProspecto,
} from '../controllers/prospectos.js';

import resumenSemanalPdf from '../controllers/resumenSemanalPdf.js';
import resumenCrmPdf from '../controllers/resumenCrmPdf.js';
import informeCrm from '../controllers/informeCrm.js';
import iniciarResumenSemanalCron from '../cron/resumenSemanalCron.js';
import { ejecutarResumenSemanal } from '../jobs/enviarResumenSemanal.js';
import { ejecutarResumenCrm } from '../jobs/enviarResumenCrm.js';

const router = express.Router();

// ========================================
// RUTAS PÚBLICAS (sin autenticación)
// ========================================

router.get('/', (req, res) => {
  res.json({
    ok: true,
    mensaje: '¡Hola DON ASDRUBAL! 🚀',
    version: '1.0.2',
  });
});

router.post('/login', login);
router.post('/user', addUser);
// ========================================
// RUTAS  - PROSPECTO CLIENTE
// ========================================
router.get('/registro-prospecto/:token', consultarInvitacion);
router.put('/registro-prospecto/:token', completarProspecto);

// ========================================
// RUTAS  - UBICACIONES
// ========================================
router.get('/paises', ubicacionesController.getPaises);
router.get(
  '/paises/:pais_id/provincias',
  ubicacionesController.getProvinciasPorPais,
);
router.get(
  '/provincias/:provincia_id/ciudades',
  ubicacionesController.getCiudadesPorProvincia,
);

router.get('/informes/resumen', ejecutarResumenSemanal); // Endpoint para cron externo

router.get('/informes/resumennew', ejecutarResumenCrm); // Endpoint para cron externo

router.get('/informes/resumen-crm/send', ejecutarResumenCrm); // Endpoint para enviar Resumen CRM por email

/**
 * @route   GET /api/calibraciones/:id/preview-pdf
 * @desc    Visualiza el PDF en el navegador
 * @access  Private
 */
router.get(
  '/calibraciones/:id/preview-pdf',
  // authMiddleware,
  calibracionController.previsualizarPDF,
);

// ========================================
// APLICAR MIDDLEWARE A TODAS LAS RUTAS SIGUIENTES
// ========================================

router.use(verifyToken); // 👈 A partir de aquí, todas requieren token

// This backend currently authorizes through roles; the migration also creates
// AUDIT_READ and assigns it to the Administrator role for the permissions model.
router.get('/audit-logs', verifyRole([ROLES.ADMIN]), listAuditLogs);

router.get('/auth/verify', verify);

// ========================================
// RUTAS PROTEGIDAS - USUARIOS
// ========================================

/* router.post('/user', verifyRole([ROLES.ADMIN]), addUser); */ // Solo admin puede crear usuarios
router.post('/user', addUser); // Solo admin puede crear usuarios
router.post('/user/logout', logout);
router.get('/user', allUsers);
router.get('/user/ingenieros', allIngenieros);
router.put('/user', updateUser);
router.get('/user/:user_id', getUser);
router.post('/user/role', verifyRole([ROLES.ADMIN]), assignRoleToUser);
router.get('/user/:user_id/roles', getUserRoles);

// ========================================
// RUTAS PROTEGIDAS - PROSPECTO CLIENTES
// ========================================

router.post('/prospectos', crearProspecto);
router.get('/prospectos', listarProspectos);
router.get('/prospectos/:id', obtenerProspecto);
router.put('/prospectos/:id', actualizarProspecto);
router.post(
  '/prospectos/:id/convertir',
  verifyRole([ROLES.ADMIN]),
  convertirProspecto,
);
router.post('/prospectos/:id/invitacion', crearInvitacion);

// ========================================
// RUTAS PROTEGIDAS - CLIENTES
// ========================================

router.post('/clientes', verifyRole([ROLES.ADMIN]), addClient);
router.get('/clientes', allClientes);
router.put('/clientes/:cliente_id', upCliente);
router.get('/clientes/:cliente_id', getCliente);
router.delete('/clientes/:cliente_id', verifyRole([ROLES.ADMIN]), deleteClient);

// ========================================
// RUTAS PROTEGIDAS - MÁQUINAS
// ========================================

router.get('/maquinas', allMaquinas);
router.delete('/maquinas/:id', verifyRole([ROLES.ADMIN]), delMaquina);

/* router.get('/clientes/:cliente_id/maquinas', maquinasUser); */
router.get('/clientes/:cliente_id/maquinas/', maquinasCliente);
router.post('/clientes/:cliente_id/maquinas', addMaquina);
router.put('/clientes/:cliente_id/maquinas/:maquina_id', updateMaquina);

// ========================================
// RUTAS PROTEGIDAS - CALIBRACIONES
// ========================================

router.post('/calibraciones', calibracionController.addCalibraciones);
router.get(
  '/clientes/:cliente_id/maquinas/:maquina_id/calibraciones/',
  calibracionController.calibracionesMaquinas,
);
router.put(
  '/calibraciones/:calibracion_id',
  calibracionController.updateCalibraciones,
);

router.put(
  '/calibraciones/close/:id',
  calibracionController.closeCalibraciones,
);

router.put('/calibraciones/open/:id', calibracionController.openCalibraciones);
router.delete(
  '/calibraciones',
  verifyRole([ROLES.ADMIN]),
  calibracionController.delCalibraciones,
);

/*router.post(
  '/calibraciones/upload',
  (req, res, next) => {
    console.log('Request de upload recibida');
    next();
  },
  uploadCalibraciones.single('file'),
  uploadArchivoCalibracion,
); */

router.post(
  '/calibraciones/upload',
  uploadCalibraciones.single('file'),
  uploadArchivo,
);

router.post(
  '/muestrasAgua/upload',
  uploadMuestrasAgua.single('file'),
  uploadArchivo,
);

router.post('/jornadas/upload', uploadJornadas.single('file'), uploadArchivo);

// ========================================
// RUTAS PROTEGIDAS - ROLES (Solo Admin)
// ========================================

router.get('/roles/:role_id', verifyRole([ROLES.ADMIN]), getRole);
router.post('/roles', verifyRole([ROLES.ADMIN]), addRole);
router.get('/roles', verifyRole([ROLES.ADMIN]), allRoles);
router.put('/roles/:role_id', verifyRole([ROLES.ADMIN]), updateRole);
router.delete('/roles/:role_id', verifyRole([ROLES.ADMIN]), deleteRole);
// ========================================
// RUTAS PROTEGIDAS - PERMISOS (Solo Admin)
// ========================================

router.get(
  '/permissions/:permission_id',
  verifyRole([ROLES.ADMIN]),
  getPermissionById,
);
router.post('/permissions', verifyRole([ROLES.ADMIN]), addPermission);
router.get('/permissions', verifyRole([ROLES.ADMIN]), allPermissions);
router.put(
  '/permissions/:permission_id',
  verifyRole([ROLES.ADMIN]),
  updatePermission,
);
router.delete(
  '/permissions/:permission_id',
  verifyRole([ROLES.ADMIN]),
  downPermission,
);

// ========================================
// RUTAS PROTEGIDAS - USER_ROLES (Solo Admin)
// ========================================

// router.get('/user_roles', verifyRole([ROLES.ADMIN]), allUserRoles);
// router.get('/user_roles/:user_id', verifyRole([ROLES.ADMIN]), getUserRoles);
// router.post('/user_roles', verifyRole([ROLES.ADMIN]), addUserRole);
// router.delete('/user_roles/:user_id', verifyRole([ROLES.ADMIN]), downUserRole);

// ========================================
// RUTAS PROTEGIDAS - ROLE_PERMISSIONS (Solo Admin)
// ========================================

// router.get('/role_permissions', verifyRole([ROLES.ADMIN]), allRolePermissions);
// router.post('/role_permissions', verifyRole([ROLES.ADMIN]), addRolePermission);
// router.delete('/role_permissions', verifyRole([ROLES.ADMIN]), downRolePErmission);

// // ========================================
// // RUTAS PROTEGIDAS - ROLE_PERMISSIONS (Solo Admin)
// // ========================================

// router.get('/role_permission', verifyRole([ROLES.ADMIN]), allRolePermissions);
// router.post('/role_permission', verifyRole([ROLES.ADMIN]), addRolePermission);
// router.delete('/role_permission', verifyRole([ROLES.ADMIN]), downRolePErmission);

// ========================================
// RUTAS PROTEGIDAS - MAQUINAS TIPOS (Solo Admin)
// ========================================

router.get('/maquinas_tipos', maquinaTipoController.allMaquinaTipo);
router.post('/maquina_tipo', maquinaTipoController.addMaquinaTipo);
router.put(
  '/maquina_tipo/:maquina_tipo_id',
  maquinaTipoController.updateMaquinaTipo,
);
router.delete(
  '/maquina_tipo',
  verifyRole([ROLES.ADMIN]),
  maquinaTipoController.downMaquinaTipo,
);
router.get(
  '/maquina_tipo/:maquina_tipo_id',
  maquinaTipoController.getMaquinaTipo,
);

// ========================================
// RUTAS PROTEGIDAS - POZOS
// ========================================

router.get('/pozos', pozoController.allPozos);
router.get('/pozos/:pozo_id', pozoController.getPozo);
router.delete('/pozos/:id', verifyRole([ROLES.ADMIN]), pozoController.delPozo);
router.get('/clientes/:cliente_id/pozos', pozoController.pozosCliente);
router.post('/clientes/:cliente_id/pozos', pozoController.addPozo);
router.put('/clientes/:cliente_id/pozos/:pozo_id', pozoController.updatePozo);

// ========================================
// RUTAS PROTEGIDAS - MUESTRAS AGUA
// ========================================

router.get('/muestras_agua', muestrasAguaController.allMuestrasAgua);
router.get(
  '/muestras_agua/:muestra_agua_id',
  muestrasAguaController.getMuestrasAgua,
);
router.post('/muestras_agua', muestrasAguaController.addMuestraAgua);
router.put(
  '/muestras_agua/:muestra_agua_id',
  muestrasAguaController.updateMuestraAgua,
);

router.put(
  '/muestras_agua/close/:muestra_agua_id',
  muestrasAguaController.closeMuestraAgua,
);

router.put(
  '/muestras_agua/open/:muestra_agua_id',
  muestrasAguaController.openMuestraAgua,
);

router.delete(
  '/muestras_agua',
  verifyRole([ROLES.ADMIN]),
  muestrasAguaController.delMuestrasAgua,
);

router.get(
  '/pozos/:pozo_id/muestras_agua',
  muestrasAguaController.getMuestrasAguaPozo,
);
router.get(
  '/pozos/:pozo_id/muestras_agua/:muestra_agua_id',
  muestrasAguaController.getMuestraAguaPozo,
);
router.get(
  '/clientes/:cliente_id/pozos/:pozo_id/muestras_agua',
  muestrasAguaController.getMuestrasAguaPozoCliente,
);
router.get(
  '/clientes/:cliente_id/pozos/:pozo_id/muestras_agua/:muestra_agua_id',
  muestrasAguaController.getMuestraAguaPozoCliente,
);

// ========================================
// RUTAS PROTEGIDAS - JORNADAS
// ========================================

router.get('/jornadas', jornadaController.allJornadas);
router.get('/jornadas/:jornada_id', jornadaController.getJornada);
router.get('/clientes/:cliente_id/jornadas', jornadaController.jornadasCliente);
router.post('/clientes/:cliente_id/jornadas', jornadaController.addJornada);
router.put('/jornadas/close/:id', jornadaController.closeJornada);
router.put('/jornadas/open/:id', jornadaController.openJornada);
router.delete(
  '/jornadas/:id',
  verifyRole([ROLES.ADMIN]),
  jornadaController.delJornada,
);

router.put(
  '/clientes/:cliente_id/jornadas/:jornada_id',
  jornadaController.updateJornada,
);

// ========================================
// RUTAS PROTEGIDAS - TIPO CLIENTES
// ========================================

router.get('/tipoclientes', allTipoClientes);

// ========================================
// RUTAS PROTEGIDAS - TIPOS DE SERVICIOS
// ========================================

router.post('/tiposervicios', controllersTipoServicios.add);

// ========================================
// RUTAS PROTEGIDAS - ALERTAS SERVICIOS
// ========================================

router.post('/alertas', controllersAlertas.add);
router.put('/alertas/:alerta_id', controllersAlertas.update);
router.delete('/alertas/:alerta_id', controllersAlertas.deleteAlerta);
router.post('/alertaservicios', controllersAlertas.addAllService);
router.get('/alertas/to_user/:to_user_id', controllersAlertas.getByUserToId);
router.get(
  '/alertas/from_user/:from_user_id',
  controllersAlertas.getByUserFromId,
);
// =============================================================
// RUTAS PROTEGIDAS - GENERACION INFORMES PDF MUESTRAS DE AGUA
// =============================================================
/**
 * @route   POST /informes/pozos
 * @desc    Genera y descarga el PDF de una calibración
 * @access  Private
 * @query   download=true (opcional) - fuerza descarga vs retornar info
 */
router.post(
  '/informes/pozos_ok',
  // authMiddleware, // Descomentar si usas autenticación
  muestrasAguaController.previssualizarPdf,
);

router.post('/informes/pozos', InformesPdf.muestraPozos);

router.get('/informes/muestra/:muestra_id', InformesPdf.muestraAgua);

// =============================================================
// RUTAS PROTEGIDAS - GENERACION INFORMES PDF CALIBRACIONES
// =============================================================

/**
 * @route   GET /api/calibraciones/:id/pdf
 * @desc    Genera y descarga el PDF de una calibración
 * @access  Private
 * @query   download=true (opcional) - fuerza descarga vs retornar info
 */
router.get(
  '/calibraciones/:id/pdf',
  // authMiddleware, // Descomentar si usas autenticación
  calibracionController.generarPDF,
);

/**
 * @route   GET /api/calibraciones/:id/preview-pdf
 * @desc    Visualiza el PDF en el navegador
 * @access  Private
 */

// router.get(
//   '/calibraciones/:id/preview-pdf',
//   // authMiddleware,
//   previsualizarPDF
// );

/**
 * @route   POST /api/calibraciones/:id/email-pdf
 * @desc    Genera y envía el PDF por email
 * @access  Private
 * @body    { email: string }
 */
router.post(
  '/calibraciones/:id/email-pdf',
  // authMiddleware,
  calibracionController.enviarPDFPorEmail,
);

/**
 * @route   DELETE /api/calibraciones/pdfs/cleanup
 * @desc    Limpia PDFs antiguos del servidor
 * @access  Admin only
 * @query   dias=30 (opcional) - días de retención
 */
router.delete(
  '/calibraciones/pdfs/cleanup',
  // authMiddleware,
  // adminMiddleware, // Solo administradores
  calibracionController.limpiarPDFsAntiguos,
);

/*=========================================
  RUTAS PROTEGIDAS - DASHBOARD clientes
=========================================*/

router.get(
  '/clientes/:cliente_id/stats',
  clientDashboardController.getClienteStats,
);

router.get(
  '/clientes/:cliente_id/analisis-chart',
  clientDashboardController.getClienteAnalisisChart,
);
router.get(
  '/clientes/:cliente_id/calibraciones-chart',
  clientDashboardController.getClienteCalibracionesChart,
);
router.get(
  '/clientes/:cliente_id/jornadas-chart',
  clientDashboardController.getClienteJornadasChart,
);

router.get(
  '/clientes/:cliente_id/services-chart',
  clientDashboardController.getClienteServicesChart,
);

router.get(
  '/clientes/:cliente_id/machines-chart',
  clientDashboardController.getClienteMachinesChart,
);

router.get(
  '/clientes/:cliente_id/upcoming-services',
  clientDashboardController.getClienteUpcomingServices,
);

// router.post('/informes/pozos', pozoController.multiInformesPozos);

router.post('/dashboard/user/services', userDashboard.getUserServices);

router.post('/dashboard/user/machines', userDashboard.getUserMachine);

/* router.post('/dashboard/user/all', userDashboard.allServicesToClients); */

router.get(
  '/dashboard/user/servicesToClients',
  userDashboard.allServicesToClients,
);
router.get('/dashboard/services/totales', userDashboard.getDashboardTotals);

router.get('/clientes/:cliente_id/notas', notas.allNotas);
router.post('/clientes/:cliente_id/notas', notas.addNotas);
router.delete('/clientes/:cliente_id/notas/:id', notas.deleteNota);
router.put(`/clientes/:cliente_id/notas/:id`, notas.updateNota);
router.get('/user/:usuario_id/notas', notas.allNotasUser);

// Modo automático / cron — GET con ?semana= opcional

// Modo manual / form — POST con body { fechaInicio, fechaFin }
/* router.post('/informes/resumen/rango', resumenSemanalPdf.reportePorRango); */

router.post('/informes/resumen/rango', resumenCrmPdf.reportePorRango);

// Informe CRM configurable (filtros recibidos en body JSON).
router.post('/reportes-crm/informe', informeCrm.generar);

/* router.get('/informes/resumen-crm', resumenCrmPdf.reporteCrm); */

/* router.post('/informes/resumen-crm/rango', resumenCrmPdf.reportePorRango); */

/*=========================================
  FIN RUTAS PROTEGIDAS - DASHBOARD CLIENTE
=========================================*/

// ========================================
// RUTAS PROTEGIDAS - PRODUCTOS
// ========================================

router.get('/stock/products', productsController.allProducts);
router.post('/stock/products', productsController.addProduct);
router.put('/stock/products/:id', productsController.updateProduct);
router.delete('/stock/products/:id', productsController.deleteProduct);
router.put(
  '/stock/products/:id/image',
  uploadProductos.single('image'),
  productsController.uploadProductImage,
);
router.delete(
  '/stock/products/:id/image',
  productsController.deleteProductImage,
);

// ========================================
// RUTAS PROTEGIDAS - MARCAS DE PRODUCTOS
// ========================================

router.get('/stock/product-brands', productBrandsController.allProductBrands);
router.post('/stock/product-brands', productBrandsController.addProductBrand);
router.put(
  '/stock/product-brands/:id',
  productBrandsController.updateProductBrand,
);
router.delete(
  '/stock/product-brands/:id',
  productBrandsController.deleteProductBrand,
);

// ========================================
// RUTAS PROTEGIDAS - PRESENTACIONES
// ========================================

router.get(
  '/stock/presentations',
  productPresentationsController.allPresentations,
);
router.post(
  '/stock/presentations',
  productPresentationsController.addPresentation,
);
router.put(
  '/stock/presentations/:id',
  productPresentationsController.updatePresentation,
);
router.delete(
  '/stock/presentations/:id',
  productPresentationsController.deletePresentation,
);

// ========================================
// RUTAS PROTEGIDAS - DEPOSITOS
// ========================================

router.get('/stock/warehouses', warehousesController.allWarehouses);
router.post('/stock/warehouses', warehousesController.addWarehouse);
router.put('/stock/warehouses/:id', warehousesController.updateWarehouse);
router.delete('/stock/warehouses/:id', warehousesController.deleteWarehouse);

// ========================================
// RUTAS PROTEGIDAS - PROVEEDORES
// ========================================

router.get('/stock/providers', providersController.allProviders);
router.post('/stock/providers', providersController.addProvider);
router.put('/stock/providers/:id', providersController.updateProvider);
router.delete('/stock/providers/:id', providersController.deleteProvider);

// ========================================
// RUTAS PROTEGIDAS - COMPRAS
// ========================================

router.get('/stock/purchases', purchasesController.allPurchases);
router.post('/stock/purchases', purchasesController.addPurchase);

// ========================================
// RUTAS PROTEGIDAS - REMITOS
// ========================================

router.get('/stock/remitos', remitosController.allRemitos);
router.get(
  '/stock/remitos/catalogo/:warehouse_id',
  remitosController.getCatalogo,
);
router.get(
  '/stock/remitos/faltantes',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantes,
);
router.get(
  '/stock/remitos/faltantes/agrupados',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantesAgrupados,
);
router.get(
  '/stock/remitos/faltantes/deposito/:deposito_id',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantes,
);
router.get(
  '/stock/remitos/faltantes/deposito/:deposito_id/agrupados',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantesAgrupados,
);
router.get(
  '/stock/remitos/faltantes/ingeniero/:ingeniero_id',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantes,
);
router.get(
  '/stock/remitos/faltantes/ingeniero/:ingeniero_id/agrupados',
  verifyRole([ROLES.ADMIN, ROLES.INGENIERO]),
  remitosController.getRemitosFaltantesAgrupados,
);
router.get('/stock/remitos/:id', remitosController.getRemitoById);
router.post('/stock/remitos', remitosController.addRemito);
router.post('/stock/remitos/internos', remitosController.addRemitoInterno);
router.put(
  '/stock/remitos/:id/photo',
  uploadRemitos.single('photo'),
  remitosController.uploadRemitoPhoto,
);
router.put('/stock/remitos/:id/confirm', remitosController.confirmRemito);
router.put('/stock/remitos/:id/cancel', remitosController.cancelRemito);

// Archivos de remitos
router.get(
  '/stock/remitos/:remitoId/archivos',
  remitoArchivosController.getArchivosByRemito,
);
router.post(
  '/stock/remitos/:remitoId/archivos',
  uploadRemitos.array('archivos', 10),
  remitoArchivosController.addArchivo,
);
router.delete(
  '/stock/remitos/:remitoId/archivos/:archivoId',
  remitoArchivosController.deleteArchivo,
);

// ========================================
// RUTAS PROTEGIDAS - FACTURACIÓN (etapa simulada)
// ========================================

router.get('/stock/facturas', facturasController.allFacturas);
// Ojo: deben ir antes de /:id para no ser capturadas como id
router.get(
  '/stock/facturas/remitos-disponibles',
  facturasController.remitosDisponibles,
);
router.get('/stock/facturas/disponible', facturasController.disponibleItems);
router.post('/stock/facturas/cotizar', facturasController.cotizarPorItem);
router.get('/stock/facturas/:id', facturasController.getFacturaById);
router.post(
  '/stock/facturas',
  verifyRole([ROLES.ADMIN]),
  facturasController.addFactura,
);
router.put(
  '/stock/facturas/:id/datos',
  verifyRole([ROLES.ADMIN]),
  facturasController.actualizarDatosFactura,
);
router.put(
  '/stock/facturas/:id/anular',
  verifyRole([ROLES.ADMIN]),
  facturasController.anularFactura,
);

// ========================================
// RUTAS PROTEGIDAS - PREFACTURAS (reserva de ítems)
// ========================================

router.get('/stock/prefacturas', prefacturasController.allPrefacturas);
router.get('/stock/prefacturas/:id', prefacturasController.getPrefacturaById);
router.post(
  '/stock/prefacturas',
  verifyRole([ROLES.ADMIN]),
  prefacturasController.addPrefactura,
);
router.post(
  '/stock/prefacturas/:id/reservar',
  verifyRole([ROLES.ADMIN]),
  prefacturasController.reservarPrefactura,
);
router.post(
  '/stock/prefacturas/:id/liberar',
  verifyRole([ROLES.ADMIN]),
  prefacturasController.liberarPrefactura,
);
router.post(
  '/stock/prefacturas/:id/convertir',
  verifyRole([ROLES.ADMIN]),
  prefacturasController.convertirPrefactura,
);

// ========================================
// RUTAS PROTEGIDAS - LISTAS DE PRECIOS Y ALÍCUOTAS
// Lectura abierta; escritura solo Administrador.
// ========================================

router.get('/stock/alicuotas', listasPreciosController.allAlicuotas);
router.post(
  '/stock/alicuotas',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.addAlicuota,
);
router.put(
  '/stock/alicuotas/:id',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.updateAlicuota,
);
router.delete(
  '/stock/alicuotas/:id',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.deleteAlicuota,
);

router.get('/stock/listas-precios', listasPreciosController.allListasPrecios);
router.post(
  '/stock/listas-precios',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.addListaPrecios,
);
router.put(
  '/stock/listas-precios/:id',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.updateListaPrecios,
);
router.delete(
  '/stock/listas-precios/:id',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.deleteListaPrecios,
);

// Ojo: /stock/listas-precios/:id/items debe ir después de las rutas de lista simple
router.get(
  '/stock/listas-precios/:id/items',
  listasPreciosController.allItemsLista,
);
router.post(
  '/stock/listas-precios/:id/items',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.addItemLista,
);
router.put(
  '/stock/listas-precios/:id/items/:itemId',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.updateItemLista,
);
router.delete(
  '/stock/listas-precios/:id/items/:itemId',
  verifyRole([ROLES.ADMIN]),
  listasPreciosController.deleteItemLista,
);

// Descuentos particulares por cliente (cliente + producto, por fecha)
router.get(
  '/stock/descuentos-cliente',
  descuentosClienteController.allDescuentosCliente,
);
// Lista de precios del cliente con descuento/precio final (vista pestaña Precios)
router.get(
  '/stock/descuentos-cliente/lista',
  descuentosClienteController.listaPreciosCliente,
);
// Aplicación masiva de % (historial por cierre)
router.post(
  '/stock/descuentos-cliente/masivo',
  verifyRole([ROLES.ADMIN]),
  descuentosClienteController.aplicarDescuentoMasivo,
);
router.post(
  '/stock/descuentos-cliente',
  verifyRole([ROLES.ADMIN]),
  descuentosClienteController.addDescuentoCliente,
);
router.put(
  '/stock/descuentos-cliente/:id',
  verifyRole([ROLES.ADMIN]),
  descuentosClienteController.updateDescuentoCliente,
);
router.delete(
  '/stock/descuentos-cliente/:id',
  verifyRole([ROLES.ADMIN]),
  descuentosClienteController.deleteDescuentoCliente,
);

// ========================================
// RUTAS PROTEGIDAS - RUBROS, SUBRUBROS, PRODUCT VARIANTS
// ========================================

router.get('/stock/rubros', rubrosController.allRubros);
router.post('/stock/rubros', rubrosController.addRubro);
router.put('/stock/rubros/:id', rubrosController.updateRubro);
router.delete('/stock/rubros/:id', rubrosController.deleteRubro);

router.get('/stock/subrubros', subrubrosController.allSubrubros);
router.post('/stock/subrubros', subrubrosController.addSubrubro);
router.put('/stock/subrubros/:id', subrubrosController.updateSubrubro);
router.delete('/stock/subrubros/:id', subrubrosController.deleteSubrubro);

router.get('/stock/product-variants', productVariantsController.allVariants);
router.get(
  '/stock/product-variants/full',
  productVariantsController.getFullVariants,
);
router.post('/stock/product-variants', productVariantsController.addVariant);
router.put(
  '/stock/product-variants/:id',
  productVariantsController.updateVariant,
);
router.delete(
  '/stock/product-variants/:id',
  productVariantsController.deleteVariant,
);
router.put(
  '/stock/product-variants/:id/ranking',
  productVariantsController.setRanking,
);
router.put(
  '/stock/product-variants/:id/activo',
  productVariantsController.toggleActivo,
);

// ========================================
// RUTAS PROTEGIDAS - STOCK POR DEPOSITO
// ========================================

router.get(
  '/stock/warehouse/:warehouse_id',
  warehouseStockController.getStockByWarehouse,
);
router.get('/stock/all', warehouseStockController.getAllStock);

// ========================================
// RUTAS PROTEGIDAS - MOVIMIENTOS DE STOCK
// ========================================

router.get('/stock/movements', stockMovementsController.allMovements);
router.get(
  '/stock/movements/warehouse/:warehouse_id',
  stockMovementsController.movementsByWarehouse,
);

export { router };
