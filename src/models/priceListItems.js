import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class PriceListItems extends Model {}

PriceListItems.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    price_list_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    product_variant_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // Precio neto en la moneda de la lista, por UNIDAD BASE (litro/kg).
    precio_neto: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    // Vigencia por fecha (inclusive). La no superposición de rangos
    // se valida en el servicio, no en el índice.
    valid_from: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    valid_to: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },

    // Soft-delete: un precio desactivado no se usa para cotizar pero
    // se conserva para trazabilidad (histórico de precios).
    activo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize: db,
    modelName: 'PriceListItems',
    tableName: 'price_list_items',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['price_list_id', 'product_variant_id', 'valid_from'],
        name: 'price_list_items_unico',
      },
      {
        fields: ['product_variant_id'],
        name: 'price_list_items_variant',
      },
    ],
  },
);

export default PriceListItems;
