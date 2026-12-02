import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class CustomerProductDiscounts extends Model {}

CustomerProductDiscounts.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    customer_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // Descuento a nivel PRODUCTO: alcanza a todas sus variantes y
    // presentaciones (el precio de lista es por variante, pero el
    // descuento particular del cliente es por producto).
    product_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // PERCENTAGE (0..100) o FIXED (monto por UNIDAD BASE, en la
    // moneda de la lista del cliente).
    discount_type: {
      type: DataTypes.STRING(20),
      allowNull: false,
    },

    discount_value: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
    },

    // Vigencia por fecha (inclusive). La no superposición de rangos
    // para la misma pareja cliente-producto se valida en el controller.
    valid_from: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    valid_to: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },

    // Soft-delete: un descuento desactivado no se aplica al cotizar
    // pero se conserva para trazabilidad de lo ya facturado.
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize: db,
    modelName: 'CustomerProductDiscounts',
    tableName: 'customer_product_discounts',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['customer_id', 'product_id', 'valid_from'],
        name: 'uq_customer_product_discount_from',
      },
      {
        fields: ['product_id'],
        name: 'cpd_producto',
      },
      {
        fields: ['is_active', 'valid_from', 'valid_to'],
        name: 'cpd_estado_vigencia',
      },
    ],
  },
);

export default CustomerProductDiscounts;
