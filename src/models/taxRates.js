import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class TaxRates extends Model {}

TaxRates.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    nombre: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    porcentaje: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
    },

    activo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize: db,
    modelName: 'TaxRates',
    tableName: 'tax_rates',
    timestamps: true,
  },
);

export default TaxRates;
