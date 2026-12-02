import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class PrefacturaItems extends Model {}

PrefacturaItems.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    prefactura_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    remito_item_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // Cantidad en UNIDAD BASE (litros/kg). Fracciones permitidas.
    cantidad_base: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    // Snapshot de precio congelado al reservar: no se recalcula al
    // convertir en factura.
    precio_neto_unitario: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    // Snapshot del descuento particular del cliente aplicado (si lo
    // hubo): precio de lista ANTES del descuento, tipo y valor.
    // NULL en líneas sin descuento o anteriores a esta funcionalidad.
    precio_lista_unitario: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    descuento_tipo: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },

    descuento_valor: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    porcentaje_iva: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: true,
    },

    neto: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    iva: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    total: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    price_list_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    estado: {
      type: DataTypes.ENUM('RESERVADA', 'CONVERTIDA', 'LIBERADA'),
      allowNull: false,
      defaultValue: 'RESERVADA',
    },
  },
  {
    sequelize: db,
    modelName: 'PrefacturaItems',
    tableName: 'prefactura_items',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['prefactura_id', 'remito_item_id'],
        name: 'prefactura_items_unico',
      },
      {
        fields: ['remito_item_id'],
        name: 'prefactura_items_remito_item',
      },
    ],
  },
);

export default PrefacturaItems;
