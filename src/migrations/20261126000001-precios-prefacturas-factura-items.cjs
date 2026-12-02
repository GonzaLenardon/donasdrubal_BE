'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // ---------------------------------------------------------------
    // Helpers de existencia (idempotentes), igual que la migración
    // 20261106000001-create-facturas.cjs: el backend corre con
    // db.sync({ alter: false }), que puede crear tablas desde los
    // modelos ANTES de que corra esta migración. Por eso cada objeto
    // se verifica por separado: tabla, columna, índice y constraint.
    // ---------------------------------------------------------------
    const tableExists = async (tableName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const columnaExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND COLUMN_NAME = '${columnName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const indiceExiste = async (tableName, indexName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND INDEX_NAME = '${indexName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const fkExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}'
           AND COLUMN_NAME = '${columnName}' AND REFERENCED_TABLE_NAME IS NOT NULL LIMIT 1`
      );
      return result.length > 0;
    };

    const agregarColumna = async (tableName, columnName, definition) => {
      if (!(await columnaExiste(tableName, columnName))) {
        await queryInterface.sequelize.query(
          `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`
        );
      }
    };

    // =================================================================
    // 1. TABLE tax_rates — alícuotas de impuestos (ej. IVA 21%)
    // =================================================================
    if (!(await tableExists('tax_rates'))) {
      await queryInterface.createTable('tax_rates', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        nombre: { allowNull: false, type: Sequelize.STRING(100) },
        porcentaje: { allowNull: false, type: Sequelize.DECIMAL(5, 2) },
        activo: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: true },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    // =================================================================
    // 2. TABLE price_lists — listas de precios (moneda única por lista)
    // =================================================================
    if (!(await tableExists('price_lists'))) {
      await queryInterface.createTable('price_lists', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        nombre: { allowNull: false, type: Sequelize.STRING(100) },
        moneda: { allowNull: false, type: Sequelize.CHAR(3), defaultValue: 'USD' },
        activo: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: true },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    // =================================================================
    // 3. TABLE price_list_items — precio neto por variante (unidad base)
    //    y vigencia por fecha. La no superposición de vigencias se
    //    valida en el servicio, no en el índice.
    // =================================================================
    if (!(await tableExists('price_list_items'))) {
      await queryInterface.createTable('price_list_items', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        price_list_id: { allowNull: false, type: Sequelize.INTEGER },
        product_variant_id: { allowNull: false, type: Sequelize.INTEGER },
        precio_neto: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        valid_from: { allowNull: false, type: Sequelize.DATEONLY },
        valid_to: { allowNull: true, type: Sequelize.DATEONLY },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    if (!(await indiceExiste('price_list_items', 'price_list_items_unico'))) {
      await queryInterface.addIndex('price_list_items', ['price_list_id', 'product_variant_id', 'valid_from'], {
        name: 'price_list_items_unico',
        unique: true,
      });
    }
    if (!(await indiceExiste('price_list_items', 'price_list_items_variant'))) {
      await queryInterface.addIndex('price_list_items', ['product_variant_id'], {
        name: 'price_list_items_variant',
      });
    }

    if (!(await fkExiste('price_list_items', 'price_list_id'))) {
      await queryInterface.addConstraint('price_list_items', {
        fields: ['price_list_id'],
        type: 'foreign key',
        name: 'price_list_items_lista_fk',
        references: { table: 'price_lists', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
    }
    if (!(await fkExiste('price_list_items', 'product_variant_id'))) {
      await queryInterface.addConstraint('price_list_items', {
        fields: ['product_variant_id'],
        type: 'foreign key',
        name: 'price_list_items_variante_fk',
        references: { table: 'product_variants', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }

    // =================================================================
    // 4. TABLE prefacturas — cotización/reserva de 1 a N remitos.
    //    BORRADOR: sin reserva de saldo. RESERVADA: congela precios y
    //    descuenta del disponible por ítem. CONVERTIDA: pasó a factura.
    //    LIBERADA: se liberó la reserva.
    // =================================================================
    if (!(await tableExists('prefacturas'))) {
      await queryInterface.createTable('prefacturas', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        company_id: { allowNull: false, type: Sequelize.INTEGER, defaultValue: 1 },
        cliente_id: { allowNull: false, type: Sequelize.INTEGER },
        estado: {
          allowNull: false,
          type: Sequelize.ENUM('BORRADOR', 'RESERVADA', 'CONVERTIDA', 'LIBERADA'),
          defaultValue: 'BORRADOR',
        },
        fecha: { allowNull: false, type: Sequelize.DATEONLY },
        total_neto: { allowNull: false, type: Sequelize.DECIMAL(15, 4), defaultValue: 0 },
        total_iva: { allowNull: false, type: Sequelize.DECIMAL(15, 4), defaultValue: 0 },
        total: { allowNull: false, type: Sequelize.DECIMAL(15, 4), defaultValue: 0 },
        created_by: { allowNull: true, type: Sequelize.INTEGER },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    if (!(await indiceExiste('prefacturas', 'prefacturas_cliente'))) {
      await queryInterface.addIndex('prefacturas', ['cliente_id'], { name: 'prefacturas_cliente' });
    }
    if (!(await indiceExiste('prefacturas', 'prefacturas_estado'))) {
      await queryInterface.addIndex('prefacturas', ['estado'], { name: 'prefacturas_estado' });
    }

    if (!(await fkExiste('prefacturas', 'cliente_id'))) {
      await queryInterface.addConstraint('prefacturas', {
        fields: ['cliente_id'],
        type: 'foreign key',
        name: 'prefacturas_cliente_fk',
        references: { table: 'clientes', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }
    if (!(await fkExiste('prefacturas', 'created_by'))) {
      await queryInterface.addConstraint('prefacturas', {
        fields: ['created_by'],
        type: 'foreign key',
        name: 'prefacturas_created_by_fk',
        references: { table: 'users', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
    }

    // =================================================================
    // 5. TABLE prefactura_items — línea por ítem de remito. Los precios
    //    se congelan al reservar (snapshot); no se recalculan al
    //    convertir en factura.
    // =================================================================
    if (!(await tableExists('prefactura_items'))) {
      await queryInterface.createTable('prefactura_items', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        prefactura_id: { allowNull: false, type: Sequelize.INTEGER },
        remito_item_id: { allowNull: false, type: Sequelize.INTEGER },
        cantidad_base: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        precio_neto_unitario: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        porcentaje_iva: { allowNull: true, type: Sequelize.DECIMAL(5, 2) },
        neto: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        iva: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        total: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        price_list_id: { allowNull: true, type: Sequelize.INTEGER },
        estado: {
          allowNull: false,
          type: Sequelize.ENUM('RESERVADA', 'CONVERTIDA', 'LIBERADA'),
          defaultValue: 'RESERVADA',
        },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    if (!(await indiceExiste('prefactura_items', 'prefactura_items_unico'))) {
      await queryInterface.addIndex('prefactura_items', ['prefactura_id', 'remito_item_id'], {
        name: 'prefactura_items_unico',
        unique: true,
      });
    }
    if (!(await indiceExiste('prefactura_items', 'prefactura_items_remito_item'))) {
      await queryInterface.addIndex('prefactura_items', ['remito_item_id'], {
        name: 'prefactura_items_remito_item',
      });
    }

    if (!(await fkExiste('prefactura_items', 'prefactura_id'))) {
      await queryInterface.addConstraint('prefactura_items', {
        fields: ['prefactura_id'],
        type: 'foreign key',
        name: 'prefactura_items_prefactura_fk',
        references: { table: 'prefacturas', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
    }
    if (!(await fkExiste('prefactura_items', 'remito_item_id'))) {
      await queryInterface.addConstraint('prefactura_items', {
        fields: ['remito_item_id'],
        type: 'foreign key',
        name: 'prefactura_items_remito_item_fk',
        references: { table: 'remito_items', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }

    // =================================================================
    // 6. TABLE factura_items — reemplaza a remito_facturas. La
    //    facturación pasa a ser por ÍTEM de remito (producto +
    //    presentación). Los snapshots de precio son nullable porque la
    //    facturación legado (por remito, sin detalle de ítem) no tiene
    //    precios: esas filas quedan con remito_item_id = NULL.
    // =================================================================
    if (!(await tableExists('factura_items'))) {
      await queryInterface.createTable('factura_items', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        factura_id: { allowNull: false, type: Sequelize.INTEGER },
        remito_item_id: { allowNull: true, type: Sequelize.INTEGER },
        remito_id: { allowNull: false, type: Sequelize.INTEGER },
        prefactura_item_id: { allowNull: true, type: Sequelize.INTEGER },
        cantidad_base: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        price_list_id: { allowNull: true, type: Sequelize.INTEGER },
        precio_neto_unitario: { allowNull: true, type: Sequelize.DECIMAL(15, 4) },
        porcentaje_iva: { allowNull: true, type: Sequelize.DECIMAL(5, 2) },
        neto: { allowNull: true, type: Sequelize.DECIMAL(15, 4) },
        iva: { allowNull: true, type: Sequelize.DECIMAL(15, 4) },
        total: { allowNull: true, type: Sequelize.DECIMAL(15, 4) },
        moneda: { allowNull: true, type: Sequelize.CHAR(3) },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    // Nota: en MySQL un índice único NO discrimina filas con
    // remito_item_id NULL (NULL != NULL), por eso la facturación
    // legado por remito no puede colisionar acá. La unicidad
    // factura+remito la valida la aplicación (ya existente).
    if (!(await indiceExiste('factura_items', 'factura_items_unico'))) {
      await queryInterface.addIndex('factura_items', ['factura_id', 'remito_item_id'], {
        name: 'factura_items_unico',
        unique: true,
      });
    }
    if (!(await indiceExiste('factura_items', 'factura_items_remito'))) {
      await queryInterface.addIndex('factura_items', ['remito_id'], { name: 'factura_items_remito' });
    }
    if (!(await indiceExiste('factura_items', 'factura_items_remito_item'))) {
      await queryInterface.addIndex('factura_items', ['remito_item_id'], { name: 'factura_items_remito_item' });
    }

    if (!(await fkExiste('factura_items', 'factura_id'))) {
      await queryInterface.addConstraint('factura_items', {
        fields: ['factura_id'],
        type: 'foreign key',
        name: 'factura_items_factura_fk',
        references: { table: 'facturas', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
    }
    if (!(await fkExiste('factura_items', 'remito_id'))) {
      await queryInterface.addConstraint('factura_items', {
        fields: ['remito_id'],
        type: 'foreign key',
        name: 'factura_items_remito_fk',
        references: { table: 'remitos', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }
    if (!(await fkExiste('factura_items', 'remito_item_id'))) {
      await queryInterface.addConstraint('factura_items', {
        fields: ['remito_item_id'],
        type: 'foreign key',
        name: 'factura_items_remito_item_fk',
        references: { table: 'remito_items', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
    }
    if (!(await fkExiste('factura_items', 'prefactura_item_id'))) {
      await queryInterface.addConstraint('factura_items', {
        fields: ['prefactura_item_id'],
        type: 'foreign key',
        name: 'factura_items_prefactura_item_fk',
        references: { table: 'prefactura_items', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
    }

    // =================================================================
    // 7. Migración de datos remito_facturas → factura_items (legado).
    //    Cada fila por remito pasa a ser una fila sin detalle de ítem
    //    (remito_item_id NULL), conservando cantidades y saldos.
    //    Idempotente: solo inserta si falta la fila legado correspondiente.
    // =================================================================
    if ((await tableExists('remito_facturas')) && (await tableExists('factura_items'))) {
      await queryInterface.sequelize.query(
        `INSERT INTO factura_items
           (factura_id, remito_id, remito_item_id, cantidad_base, createdAt, updatedAt)
         SELECT rf.factura_id, rf.remito_id, NULL, rf.cantidad_facturada, rf.createdAt, rf.updatedAt
         FROM remito_facturas rf
         WHERE NOT EXISTS (
           SELECT 1 FROM factura_items fi
           WHERE fi.factura_id = rf.factura_id
             AND fi.remito_id = rf.remito_id
             AND fi.remito_item_id IS NULL
         )`
      );
    }

    // =================================================================
    // 8. Columnas nuevas en tablas existentes (FK lógica, sin
    //    references, según convención del proyecto).
    // =================================================================
    await agregarColumna('products', 'tax_rate_id', 'INTEGER NULL');
    await agregarColumna('clientes', 'price_list_id', 'INTEGER NULL');

    // Datos de la factura externa: N° y CUIT son editables; los dos
    // totales conviven (calculado por el sistema vs. externo) para
    // exponer la diferencia.
    await agregarColumna('facturas', 'cuit_cliente', 'VARCHAR(20) NULL');
    await agregarColumna('facturas', 'total_calculado', 'DECIMAL(15, 4) NULL');
    await agregarColumna('facturas', 'total_externo', 'DECIMAL(15, 4) NULL');

    // =================================================================
    // 9. DROP remito_facturas (granularidad por remito, reemplazada
    //    por factura_items). Los datos ya fueron migrados arriba.
    // =================================================================
    if (await tableExists('remito_facturas')) {
      await queryInterface.dropTable('remito_facturas');
    }

    // =================================================================
    // 10. Seed mínimo: alícuota y lista por defecto, solo si no existen.
    //     NO se asigna price_list_id a clientes (paso manual posterior).
    // =================================================================
    const [taxVacio] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM tax_rates');
    if (Number(taxVacio[0].n) === 0) {
      await queryInterface.sequelize.query(
        `INSERT INTO tax_rates (nombre, porcentaje, activo, createdAt, updatedAt)
         SELECT 'IVA 21%', 21.00, 1, NOW(), NOW() FROM DUAL
         WHERE NOT EXISTS (SELECT 1 FROM tax_rates)`
      );
    }

    const [listasVacia] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM price_lists');
    if (Number(listasVacia[0].n) === 0) {
      await queryInterface.sequelize.query(
        `INSERT INTO price_lists (nombre, moneda, activo, createdAt, updatedAt)
         SELECT 'General USD', 'USD', 1, NOW(), NOW() FROM DUAL
         WHERE NOT EXISTS (SELECT 1 FROM price_lists)`
      );
    }
  },

  async down(queryInterface, Sequelize) {
    const tableExists = async (tableName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const columnaExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND COLUMN_NAME = '${columnName}' LIMIT 1`
      );
      return result.length > 0;
    };

    // =================================================================
    // 1. Recrear remito_facturas con la misma estructura que la
    //    migración 20261106000001-create-facturas.cjs
    // =================================================================
    if (!(await tableExists('remito_facturas'))) {
      await queryInterface.createTable('remito_facturas', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        factura_id: { allowNull: false, type: Sequelize.INTEGER },
        remito_id: { allowNull: false, type: Sequelize.INTEGER },
        cantidad_facturada: { allowNull: false, type: Sequelize.DECIMAL(15, 4) },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });

      await queryInterface.addIndex('remito_facturas', ['factura_id', 'remito_id'], {
        name: 'remito_facturas_unico',
        unique: true,
      });
      await queryInterface.addIndex('remito_facturas', ['remito_id'], { name: 'remito_facturas_remito' });
      await queryInterface.addConstraint('remito_facturas', {
        fields: ['factura_id'],
        type: 'foreign key',
        name: 'remito_facturas_factura_fk',
        references: { table: 'facturas', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
      await queryInterface.addConstraint('remito_facturas', {
        fields: ['remito_id'],
        type: 'foreign key',
        name: 'remito_facturas_remito_fk',
        references: { table: 'remitos', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }

    // =================================================================
    // 2. Restaurar los datos legado (sin detalle de ítem). Las filas
    //    por ítem (remito_item_id NOT NULL) no son representables en
    //    remito_facturas y se descartan al revertir.
    // =================================================================
    if ((await tableExists('remito_facturas')) && (await tableExists('factura_items'))) {
      await queryInterface.sequelize.query(
        `INSERT INTO remito_facturas
           (factura_id, remito_id, cantidad_facturada, createdAt, updatedAt)
         SELECT fi.factura_id, fi.remito_id, fi.cantidad_base, fi.createdAt, fi.updatedAt
         FROM factura_items fi
         WHERE fi.remito_item_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM remito_facturas rf
             WHERE rf.factura_id = fi.factura_id AND rf.remito_id = fi.remito_id
           )`
      );
    }

    // =================================================================
    // 3. Quitar columnas agregadas en tablas existentes
    // =================================================================
    const quitarColumna = async (tableName, columnName) => {
      if (await columnaExiste(tableName, columnName)) {
        await queryInterface.sequelize.query(
          `ALTER TABLE ${tableName} DROP COLUMN ${columnName}`
        );
      }
    };

    await quitarColumna('facturas', 'total_externo');
    await quitarColumna('facturas', 'total_calculado');
    await quitarColumna('facturas', 'cuit_cliente');
    await quitarColumna('clientes', 'price_list_id');
    await quitarColumna('products', 'tax_rate_id');

    // =================================================================
    // 4. Drop de las tablas nuevas (los seeds mueren con sus tablas)
    // =================================================================
    for (const tabla of ['factura_items', 'prefactura_items', 'prefacturas', 'price_list_items', 'price_lists', 'tax_rates']) {
      if (await tableExists(tabla)) {
        await queryInterface.dropTable(tabla);
      }
    }
  },
};
