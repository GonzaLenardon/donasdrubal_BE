import { DataTypes, Model } from 'sequelize';
import db from '../config/database.js';

class UserRoles extends Model {}

UserRoles.init(
  {
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      primaryKey: true,
    },
    role_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      primaryKey: true,
    },
  },
  {
    sequelize: db,
    modelName: 'UserRoles',
    tableName: 'user_roles',
    timestamps: false,
    indexes: [{ name: 'rbac_ix_user_roles_role_user', fields: ['role_id', 'user_id'] }],
  },
);

export default UserRoles;
