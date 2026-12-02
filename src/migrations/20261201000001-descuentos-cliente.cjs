'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // ---------------------------------------------------------------
    // Helpers de existencia (idempotentes), mismo criterio que la
    // migración 20261126000001: el backend corre con
    // db.sync({ alter: false }), que puede crear tablas desde los
    // modelos ANTES de que corra esta migración.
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
    // 1. TABLE customer_product_discounts — descuento particular por
    //    CLIENTE y PRODUCTO (alcanza a todas sus variantes). Se permite
    //    historial: varios registros para la misma pareja si sus rangos
    //    de vigencia no se superponen (lo valida el backend).
    // =================================================================
    if (!(await tableExists('customer_product_discounts'))) {
      await queryInterface.createTable('customer_product_discounts', {
        id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
        customer_id: { allowNull: false, type: Sequelize.INTEGER },
        product_id: { allowNull: false, type: Sequelize.INTEGER },
        discount_type: { allowNull: false, type: Sequelize.STRING(20) },
        discount_value: { allowNull: false, type: Sequelize.DECIMAL(15, 2) },
        valid_from: { allowNull: false, type: Sequelize.DATEONLY },
        valid_to: { allowNull: true, type: Sequelize.DATEONLY },
        is_active: { allowNull: false, type: Sequelize.BOOLEAN, defaultValue: true },
        createdAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updatedAt: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      });
    }

    if (!(await indiceExiste('customer_product_discounts', 'uq_customer_product_discount_from'))) {
      await queryInterface.addIndex('customer_product_discounts', ['customer_id', 'product_id', 'valid_from'], {
        name: 'uq_customer_product_discount_from',
        unique: true,
      });
    }
    if (!(await indiceExiste('customer_product_discounts', 'cpd_producto'))) {
      await queryInterface.addIndex('customer_product_discounts', ['product_id'], {
        name: 'cpd_producto',
      });
    }
    if (!(await indiceExiste('customer_product_discounts', 'cpd_estado_vigencia'))) {
      await queryInterface.addIndex('customer_product_discounts', ['is_active', 'valid_from', 'valid_to'], {
        name: 'cpd_estado_vigencia',
      });
    }

    if (!(await fkExiste('customer_product_discounts', 'customer_id'))) {
      await queryInterface.addConstraint('customer_product_discounts', {
        fields: ['customer_id'],
        type: 'foreign key',
        name: 'cpd_cliente_fk',
        references: { table: 'clientes', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
    }
    if (!(await fkExiste('customer_product_discounts', 'product_id'))) {
      await queryInterface.addConstraint('customer_product_discounts', {
        fields: ['product_id'],
        type: 'foreign key',
        name: 'cpd_producto_fk',
        references: { table: 'products', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }

    // =================================================================
    // 2. Snapshot de descuento en líneas congeladas. Precio de lista
    //    (antes del descuento), tipo y valor aplicados. NULL en filas
    //    antiguas (sin descuento) y en la facturación legado.
    // =================================================================
    await agregarColumna('prefactura_items', 'precio_lista_unitario', 'DECIMAL(15, 4) NULL');
    await agregarColumna('prefactura_items', 'descuento_tipo', 'VARCHAR(20) NULL');
    await agregarColumna('prefactura_items', 'descuento_valor', 'DECIMAL(15, 4) NULL');

    await agregarColumna('factura_items', 'precio_lista_unitario', 'DECIMAL(15, 4) NULL');
    await agregarColumna('factura_items', 'descuento_tipo', 'VARCHAR(20) NULL');
    await agregarColumna('factura_items', 'descuento_valor', 'DECIMAL(15, 4) NULL');
  },

  async down(queryInterface) {
    const columnaExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND COLUMN_NAME = '${columnName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const tableExists = async (tableName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' LIMIT 1`
      );
      return result.length > 0;
    };

    const quitarColumna = async (tableName, columnName) => {
      if (await columnaExiste(tableName, columnName)) {
        await queryInterface.sequelize.query(
          `ALTER TABLE ${tableName} DROP COLUMN ${columnName}`
        );
      }
    };

    for (const tabla of ['prefactura_items', 'factura_items']) {
      await quitarColumna(tabla, 'descuento_valor');
      await quitarColumna(tabla, 'descuento_tipo');
      await quitarColumna(tabla, 'precio_lista_unitario');
    }

    if (await tableExists('customer_product_discounts')) {
      await queryInterface.dropTable('customer_product_discounts');
    }
  },
};
