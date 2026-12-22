import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class Prefacturas extends Model {}

Prefacturas.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },

    cliente_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // BORRADOR: sin reserva de saldo. RESERVADA: congela precios y
    // descuenta del disponible por ítem. CONVERTIDA: pasó a factura.
    // LIBERADA: se liberó la reserva.
    estado: {
      type: DataTypes.ENUM('BORRADOR', 'RESERVADA', 'CONVERTIDA', 'LIBERADA'),
      allowNull: false,
      defaultValue: 'BORRADOR',
    },

    fecha: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    total_neto: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
      defaultValue: 0,
    },

    total_iva: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
      defaultValue: 0,
    },

    total: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
      defaultValue: 0,
    },

    tipo_cambio: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    created_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    sequelize: db,
    modelName: 'Prefacturas',
    tableName: 'prefacturas',
    timestamps: true,
    indexes: [
      { fields: ['cliente_id'], name: 'prefacturas_cliente' },
      { fields: ['estado'], name: 'prefacturas_estado' },
    ],
  },
);

export default Prefacturas;
