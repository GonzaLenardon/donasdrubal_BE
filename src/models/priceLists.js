import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class PriceLists extends Model {}

PriceLists.init(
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

    moneda: {
      type: DataTypes.CHAR(3),
      allowNull: false,
      defaultValue: 'USD',
    },

    activo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize: db,
    modelName: 'PriceLists',
    tableName: 'price_lists',
    timestamps: true,
  },
);

export default PriceLists;
