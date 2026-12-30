import { DataTypes, Model } from 'sequelize';
import db from '../config/database.js';

class ClienteIngenieros extends Model {}

ClienteIngenieros.init(
  {
    cliente_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    user_id: {
      // ingeniero (users)
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    es_principal: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
  },
  {
    sequelize: db,
    modelName: 'ClienteIngenieros',
    tableName: 'cliente_ingenieros',
    timestamps: false,
    indexes: [{ name: 'rbac_ix_cliente_ingenieros_user_cliente', fields: ['user_id', 'cliente_id'] }],
    id: false,
  },
);

ClienteIngenieros.removeAttribute('id');

export default ClienteIngenieros;
