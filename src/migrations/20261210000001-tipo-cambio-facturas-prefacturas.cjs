'use strict';

module.exports = {
  async up(queryInterface) {
    const columnaExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND COLUMN_NAME = '${columnName}' LIMIT 1`
      );
      return result.length > 0;
    };

    for (const tableName of ['facturas', 'prefacturas']) {
      if (!(await columnaExiste(tableName, 'tipo_cambio'))) {
        await queryInterface.sequelize.query(
          `ALTER TABLE ${tableName} ADD COLUMN tipo_cambio DECIMAL(15, 4) NULL`
        );
      }
    }
  },

  async down(queryInterface) {
    const columnaExiste = async (tableName, columnName) => {
      const [result] = await queryInterface.sequelize.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' AND COLUMN_NAME = '${columnName}' LIMIT 1`
      );
      return result.length > 0;
    };

    for (const tableName of ['facturas', 'prefacturas']) {
      if (await columnaExiste(tableName, 'tipo_cambio')) {
        await queryInterface.sequelize.query(
          `ALTER TABLE ${tableName} DROP COLUMN tipo_cambio`
        );
      }
    }
  },
};
