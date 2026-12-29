'use strict';

// Expansión exclusivamente aditiva. No clasifica datos ni habilita RBAC.
// MySQL confirma DDL implícitamente: up valida/reutiliza cada columna para
// poder reanudar después de un fallo parcial, sin recrear tablas.
const columns = [
  { table: 'roles', column: 'codigo' },
  { table: 'role_permissions', column: 'scope_code' },
];

const readColumn = async (queryInterface, { table, column }) => {
  const [rows] = await queryInterface.sequelize.query(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
            CHARACTER_SET_NAME, COLLATION_NAME, COLUMN_KEY, EXTRA
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table AND COLUMN_NAME = :column`,
    { replacements: { table, column } },
  );
  return rows[0] || null;
};

const validateColumn = (definition, { table, column }) => {
  if (!definition) return;
  if (
    definition.COLUMN_TYPE.toLowerCase() !== 'varchar(64)' ||
    definition.IS_NULLABLE !== 'YES' ||
    definition.COLUMN_DEFAULT !== null ||
    definition.CHARACTER_SET_NAME !== 'ascii' ||
    definition.COLLATION_NAME !== 'ascii_bin' ||
    definition.COLUMN_KEY !== '' ||
    definition.EXTRA !== ''
  ) {
    throw new Error(
      `Estructura inesperada en ${table}.${column}; detener y revisar antes de continuar.`,
    );
  }
};

const inspectColumns = async (queryInterface) => {
  const existing = [];
  // Validar ambas antes de iniciar DDL; no aceptar una columna homónima
  // incompatible ni cambiar su definición para que parezca de esta migración.
  for (const entry of columns) {
    const definition = await readColumn(queryInterface, entry);
    validateColumn(definition, entry);
    existing.push(definition);
  }
  return existing;
};

module.exports = {
  async up(queryInterface) {
    const existing = await inspectColumns(queryInterface);
    for (const [index, entry] of columns.entries()) {
      if (existing[index]) continue;
      await queryInterface.sequelize.query(
        `ALTER TABLE \`${entry.table}\`
         ADD COLUMN \`${entry.column}\`
         VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL`,
      );
      const added = await readColumn(queryInterface, entry);
      if (!added) throw new Error(`No se creó ${entry.table}.${entry.column}.`);
      validateColumn(added, entry);
    }
  },

  async down(queryInterface) {
    const existing = await inspectColumns(queryInterface);
    // Ejecutar únicamente en mantenimiento, con escritores detenidos.
    // Este control evita perder códigos/políticas ya poblados, pero el check
    // y el DROP no forman una transacción atómica frente a otros escritores.
    for (const [index, entry] of columns.entries()) {
      if (!existing[index]) continue;
      const [rows] = await queryInterface.sequelize.query(
        `SELECT COUNT(*) AS populated FROM \`${entry.table}\`
         WHERE \`${entry.column}\` IS NOT NULL`,
      );
      if (Number(rows[0].populated) !== 0) {
        throw new Error(
          `Rollback bloqueado: ${entry.table}.${entry.column} contiene datos.`,
        );
      }
    }
    // Sin restaurar asignaciones ni tocar columnas anteriores. Si un DROP
    // confirma y el siguiente falla, down puede reanudarse: tolera ausentes.
    for (const [index, entry] of [...columns.entries()].reverse()) {
      if (!existing[index]) continue;
      await queryInterface.sequelize.query(
        `ALTER TABLE \`${entry.table}\` DROP COLUMN \`${entry.column}\``,
      );
    }
  },
};
