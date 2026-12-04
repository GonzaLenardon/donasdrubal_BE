'use strict';

module.exports = {
  async up(queryInterface) {
    // Soft-delete de precios de lista: se desactiva en lugar de borrar
    // para conservar la trazabilidad de los precios históricos.
    // Idempotente (mismo criterio que las migraciones anteriores).
    const columnaExiste = await queryInterface.sequelize.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'price_list_items' AND COLUMN_NAME = 'activo' LIMIT 1`
    );
    if (columnaExiste[0].length === 0) {
      await queryInterface.sequelize.query(
        `ALTER TABLE price_list_items ADD COLUMN activo BOOLEAN NOT NULL DEFAULT TRUE`
      );
    }
  },

  async down(queryInterface) {
    const columnaExiste = await queryInterface.sequelize.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'price_list_items' AND COLUMN_NAME = 'activo' LIMIT 1`
    );
    if (columnaExiste[0].length > 0) {
      await queryInterface.sequelize.query(
        `ALTER TABLE price_list_items DROP COLUMN activo`
      );
    }
  },
};
