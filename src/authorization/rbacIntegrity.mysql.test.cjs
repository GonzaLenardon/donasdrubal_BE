'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const integrity=require('./rbac-integrity-v1.cjs'),catalogue=require('./rbac-catalog-v1.json');
const a=require('../migrations/20261230000001-enforce-rbac-identifiers.cjs'),b=require('../migrations/20261230000002-enforce-rbac-foreign-keys.cjs');
const target=process.env.RBAC_SYNTHETIC_INTEGRITY_SCHEMA;
const enabled=/^rbac_stage23c_test_[a-f0-9]{32}$/.test(target||'')&&process.env.DB_NAME===target;
test('2.3.C MySQL: integridad física y escritores, solo datos sintéticos',{skip:!enabled,timeout:240000},async(t)=>{
  const models=await import('../models/index.js'),{db,Users,Roles,Permissions,RolePermissions,UserRoles,Clientes,ClienteIngenieros,AuditLogs}=models;
  db.options.logging=false;
  const qi=db.getQueryInterface();assert.equal((await integrity.identity(qi)).database_name,target);
  const {AdministrativeSecurityService}=await import('../services/AdministrativeSecurityService.js');
  const {CommercialAccountService}=await import('../services/CommercialAccountService.js');
  const {default:audit}=await import('../services/AuditLogService.js');
  const security=new AdministrativeSecurityService({models,sequelize:db,audit}),commerce=new CommercialAccountService({security,models});
  const roles={ADMINISTRADOR:41,INGENIERO:42,CLIENTE:43,SUPERADMIN:44,CUSTOM_TEST:45};
  const users={admin:101,engineer:102,client:103,empty:104,sa:105,sa2:106};
  const read=sql=>integrity.rows(qi,sql),content=()=>integrity.content(qi);
  const rejected=async(promise,codes)=>assert.rejects(promise,e=>codes.includes(e.original?.code||e.code));
  const validUser=(suffix=Date.now())=>({nombre:'Sintético',email:'s-'+suffix+'@example.invalid',telefono:'0',password:'Synthetic-Password-Only',role_id:roles.INGENIERO});
  const validClient=(suffix=Date.now())=>({razon_social:'Cliente sintético',email:'c-'+suffix+'@example.invalid',iva_id:1,ingenieros:[{user_id:users.engineer,es_principal:true}]});
  async function reset(apply=true){
    await b.down(qi);await a.down(qi);
    for(const table of ['audit_logs','cliente_invitaciones','cliente_ingenieros','clientes','user_roles','role_permissions','permissions','roles','users','SequelizeMeta'])await db.query('DELETE FROM `'+table+'`');
    const now=new Date();
    await qi.bulkInsert('roles',Object.entries(roles).map(([codigo,id])=>({id,codigo,nombre:codigo,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('users',Object.entries(users).map(([name,id])=>({id,nombre:'Sintético '+name,email:name+'@example.invalid',telefono:'0',password:'synthetic-fixture',salt:null,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('permissions',catalogue.permissions.map((p,i)=>({id:i+1,nombre:p.code,descripcion:p.description,createdAt:now,updatedAt:now})));
    const grants=[];for(const [i,p] of catalogue.permissions.entries())for(const code of ['ADMINISTRADOR','INGENIERO','CLIENTE']){const x=p.assignments[code];if(p.implementation==='ACTIVE'&&x.category!=='No'&&/^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(x.origin))grants.push({role_id:roles[code],permission_id:i+1,scope_code:x.scopeCode});}
    await qi.bulkInsert('role_permissions',grants);
    await qi.bulkInsert('user_roles',[{user_id:users.admin,role_id:roles.ADMINISTRADOR},{user_id:users.engineer,role_id:roles.INGENIERO},{user_id:users.client,role_id:roles.CLIENTE},{user_id:users.sa,role_id:roles.SUPERADMIN},{user_id:users.sa2,role_id:roles.SUPERADMIN}]);
    if(apply){await a.up(qi);await b.up(qi);}
  }
  async function scenario(name,fn,apply=true){await t.test(name,async()=>{await reset(apply);await fn();});}
  try{
    await scenario('siete FK RESTRICT, dos UNIQUE, dos NOT NULL y cuatro índices; PK/UQ históricos preservados',async()=>{
      const final=await integrity.finalState(qi);assert.equal(final.foreignKeys.length,7);assert.equal(final.indexes.length,6);
      assert.ok(final.state.fk.filter(f=>f.name.startsWith('rbac_fk_')).every(f=>f.deleteRule==='RESTRICT'&&f.updateRule==='RESTRICT'));
      for(const name of ['user_roles_role_id_user_id_unique','role_permissions_permission_id_role_id_unique','cliente_ingenieros_user_id_cliente_id_unique'])assert.ok(final.state.ix.some(i=>i.name===name));
      assert.ok(!final.state.ix.some(i=>i.t==='cliente_ingenieros'&&i.name==='PRIMARY'));
      assert.equal((await read('SELECT @@foreign_key_checks AS enabled'))[0].enabled,1);
    });
    await scenario('NOT NULL sin defaults y UNIQUE completos incluyen roles soft-deleted y collation física',async()=>{
      await rejected(db.query("UPDATE roles SET codigo=NULL WHERE id=45"),['ER_BAD_NULL_ERROR']);
      await rejected(db.query("UPDATE role_permissions SET scope_code=NULL WHERE role_id=41 AND permission_id=1"),['ER_BAD_NULL_ERROR']);
      await rejected(db.query("INSERT INTO roles(codigo,nombre,createdAt,updatedAt) VALUES('CLIENTE','Duplicado',NOW(),NOW())"),['ER_DUP_ENTRY']);
      await db.query('UPDATE roles SET deletedAt=NOW() WHERE id=45');
      await rejected(db.query("INSERT INTO roles(codigo,nombre,createdAt,updatedAt) VALUES('CUSTOM_TEST','Duplicado',NOW(),NOW())"),['ER_DUP_ENTRY']);
      await rejected(db.query("INSERT INTO permissions(nombre,createdAt,updatedAt) VALUES('CLIENTES.VIEW',NOW(),NOW())"),['ER_DUP_ENTRY']);
      await rejected(db.query("INSERT INTO roles(nombre,createdAt,updatedAt) VALUES('Sin codigo',NOW(),NOW())"),['ER_NO_DEFAULT_FOR_FIELD']);
      await rejected(db.query('INSERT INTO role_permissions(role_id,permission_id) VALUES(45,1)'),['ER_NO_DEFAULT_FOR_FIELD']);
      const state=await integrity.physical(qi);assert.equal(state.cols.find(c=>c.t==='roles'&&c.c==='codigo').def,null);
    });
    await scenario('rechazo físico de las siete referencias con padres inexistentes',async()=>{
      await qi.bulkInsert('clientes',[{id:1,user_id:users.admin,razon_social:'Padre sintético',email:'parent@example.invalid',iva_id:1,createdAt:new Date(),updatedAt:new Date()}]);
      for(const sql of [
        'INSERT INTO user_roles VALUES(99999,43)','INSERT INTO user_roles VALUES(104,99999)',
        "INSERT INTO role_permissions VALUES(99999,1,'GLOBAL')","INSERT INTO role_permissions VALUES(45,99999,'GLOBAL')",
        'INSERT INTO cliente_ingenieros VALUES(99999,102,0)','INSERT INTO cliente_ingenieros VALUES(1,99999,0)',
        "INSERT INTO clientes(user_id,razon_social,email,iva_id,createdAt,updatedAt) VALUES(99999,'Sintético','x@example.invalid',1,NOW(),NOW())",
      ])await rejected(db.query(sql),['ER_NO_REFERENCED_ROW_2']);
    });
    await scenario('RESTRICT impide borrar físicamente o modificar claves padre referenciadas',async()=>{
      const client=await commerce.create(users.admin,validClient());
      for(const sql of ['DELETE FROM users WHERE id=101','UPDATE users SET id=99999 WHERE id=101','DELETE FROM roles WHERE id=41','UPDATE roles SET id=99999 WHERE id=41','DELETE FROM permissions WHERE id=1','UPDATE permissions SET id=99999 WHERE id=1','DELETE FROM clientes WHERE id='+client.cliente.id,'UPDATE clientes SET id=99999 WHERE id='+client.cliente.id])await rejected(db.query(sql),['ER_ROW_IS_REFERENCED_2']);
    });
    await scenario('bajas lógicas e historia se conservan; clientes.user_id NULL y cardinalidad sin UNIQUE',async()=>{
      const client=await commerce.create(users.admin,validClient());
      await commerce.delete(users.admin,client.cliente.id);assert.ok(await Users.findByPk(client.cliente.user_id));
      assert.equal(await ClienteIngenieros.count({where:{cliente_id:client.cliente.id}}),1);
      await security.deleteUser(users.sa,users.sa2);assert.equal(await UserRoles.count({where:{user_id:users.sa2}}),1);
      await rejected(security.deleteUser(users.sa,users.sa),['LAST_SUPERADMIN']);
      await qi.bulkInsert('clientes',[{razon_social:'Sin cuenta',email:'null@example.invalid',iva_id:1,user_id:null,createdAt:new Date(),updatedAt:new Date()},{razon_social:'Uno',email:'one@example.invalid',iva_id:1,user_id:101,createdAt:new Date(),updatedAt:new Date()},{razon_social:'Dos',email:'two@example.invalid',iva_id:1,user_id:101,createdAt:new Date(),updatedAt:new Date()}]);
      await integrity.validateData(qi);
    });
    await scenario('escritores 2.3.A y provisión/conversión comercial funcionan con restricciones físicas',async()=>{
      const user=await security.createUser(users.admin,validUser());assert.ok(await (await Users.findByPk(user.id)).validatePass('Synthetic-Password-Only'));
      await security.assignRole(users.admin,user.id,roles.CLIENTE);
      const role=await security.createRole(users.sa,{nombre:'Personalizado sintético'});assert.ok(role.codigo.startsWith('CUSTOM_'));
      const permission=await security.permissionAction(users.sa,'create',null,{nombre:'custom.synthetic',descripcion:'Prueba'});
      await security.permissionAction(users.sa,'delete',permission.id);
      let notified=false;
      const client=await commerce.create(users.admin,validClient(),{notify:async({cliente})=>{assert.ok(await Clientes.findByPk(cliente.id));notified=true;}});
      assert.ok(notified);assert.equal(await UserRoles.count({where:{user_id:client.cliente.user_id,role_id:roles.CLIENTE}}),1);
      const prospect=await Clientes.create({razon_social:'Prospecto sintético',email:'prospect@example.invalid',iva_id:1,user_id:users.admin,tipo_registro:'prospecto'},{administrativeAuditHandled:true});
      const converted=await commerce.convert(users.admin,prospect.id);assert.notEqual(converted.cliente.user_id,users.admin);
      assert.equal(await Permissions.count(),174);assert.equal(await RolePermissions.count(),233);
    });
    await scenario('fallo de provisión revierte cuenta y cliente reales del ensayo y no comunica',async()=>{
      const body=validClient(),original=UserRoles.create;let notified=false;
      UserRoles.create=async()=>{throw new Error('SYNTHETIC_FAILURE');};
      try{await assert.rejects(commerce.create(users.admin,body,{notify:()=>{notified=true;}}));}finally{UserRoles.create=original;}
      assert.equal(await Clientes.count({where:{email:body.email}}),0);assert.equal(await Users.count({where:{email:body.email}}),0);assert.equal(notified,false);
    });
    await scenario('up idempotente y down respeta dependencias, nulabilidad e índices ajenos',async()=>{
      const before=await content();await a.up(qi);await b.up(qi);assert.deepEqual(await content(),before);
      await assert.rejects(a.down(qi),{code:'FOREIGN_KEY_DEPENDENCY'});
      await b.down(qi);await a.down(qi);await b.down(qi);await a.down(qi);
      const state=await integrity.physical(qi);assert.equal(state.cols.find(c=>c.t==='roles'&&c.c==='codigo').nullable,'YES');
      assert.ok(!state.ix.some(i=>i.name.startsWith('rbac_')));assert.deepEqual(await content(),before);
    });
    await scenario('DDL parcial en fundamentos persiste y up reanuda solo pasos faltantes',async()=>{
      const before=await content(),original=db.query;let calls=0;
      db.query=async function(sql,...rest){if(typeof sql==='string'&&sql.startsWith('ALTER TABLE')&&++calls===3)throw new Error('SYNTHETIC_DDL_FAILURE');return original.call(this,sql,...rest);};
      try{await assert.rejects(a.up(qi),/SYNTHETIC_DDL_FAILURE/);}finally{db.query=original;}
      let state=await integrity.physical(qi);assert.equal(state.cols.find(c=>c.t==='roles'&&c.c==='codigo').nullable,'NO');
      assert.equal(state.cols.find(c=>c.t==='role_permissions'&&c.c==='scope_code').nullable,'NO');
      await a.up(qi);await b.up(qi);await integrity.finalState(qi);assert.deepEqual(await content(),before);
    },false);
    await scenario('DDL parcial en FK y down se recupera sin rollback global ficticio',async()=>{
      await b.down(qi);const before=await content(),original=db.query;let calls=0;
      db.query=async function(sql,...rest){if(typeof sql==='string'&&sql.startsWith('ALTER TABLE')&&++calls===3)throw new Error('SYNTHETIC_FK_FAILURE');return original.call(this,sql,...rest);};
      try{await assert.rejects(b.up(qi),/SYNTHETIC_FK_FAILURE/);}finally{db.query=original;}
      assert.equal((await integrity.physical(qi)).fk.filter(f=>f.name.startsWith('rbac_fk_')).length,2);
      await b.up(qi);await integrity.finalState(qi);assert.deepEqual(await content(),before);
    });
    await scenario('down interrumpido se reanuda y conserva los datos y restricciones históricas',async()=>{
      const before=await content(),original=db.query;let calls=0;
      db.query=async function(sql,...rest){if(typeof sql==='string'&&sql.startsWith('ALTER TABLE')&&++calls===3)throw new Error('SYNTHETIC_DOWN_FAILURE');return original.call(this,sql,...rest);};
      try{await assert.rejects(b.down(qi),/SYNTHETIC_DOWN_FAILURE/);}finally{db.query=original;}
      await b.down(qi);await a.down(qi);assert.deepEqual(await content(),before);
      assert.equal((await integrity.physical(qi)).cols.find(c=>c.t==='role_permissions'&&c.c==='scope_code').nullable,'YES');
      await a.up(qi);await b.up(qi);await integrity.finalState(qi);
    });
    await scenario('índice equivalente ajeno se reutiliza y down no lo elimina',async()=>{
      await db.query('ALTER TABLE user_roles ADD INDEX fixture_equivalent(role_id,user_id)');
      try{await a.up(qi);await b.up(qi);assert.ok(!(await integrity.physical(qi)).ix.some(i=>i.name==='rbac_ix_user_roles_role_user'));
        await assert.rejects(a.down(qi),{code:'FOREIGN_KEY_DEPENDENCY'});
        await b.down(qi);await a.down(qi);assert.ok((await integrity.physical(qi)).ix.some(i=>i.name==='fixture_equivalent'));
      }finally{await db.query('ALTER TABLE user_roles DROP INDEX fixture_equivalent');}
    },false);
    await scenario('objeto con nombre propio incompatible rechaza antes del primer ALTER',async()=>{
      await db.query('ALTER TABLE roles ADD INDEX rbac_uq_roles_codigo(nombre)');
      try{await assert.rejects(a.up(qi),{code:'INCOMPATIBLE_OWN_INDEX'});assert.equal((await integrity.physical(qi)).cols.find(c=>c.t==='roles'&&c.c==='codigo').nullable,'YES');}
      finally{await db.query('ALTER TABLE roles DROP INDEX rbac_uq_roles_codigo');}
    },false);
    await scenario('nulos, duplicados y huérfanos nuevos bloquean sin reparar datos',async()=>{
      await db.query("UPDATE roles SET codigo=NULL WHERE id=45");await assert.rejects(a.up(qi),{code:'NULL_IN_REQUIRED_COLUMN'});
      await db.query("UPDATE roles SET codigo='CLIENTE' WHERE id=45");await assert.rejects(a.up(qi),{code:'DUPLICATE_IDENTIFIERS_OR_PAIRS'});
      await db.query("UPDATE roles SET codigo='CUSTOM_TEST' WHERE id=45");await db.query('INSERT INTO user_roles VALUES(99999,43)');
      await assert.rejects(a.up(qi),{code:'PHYSICAL_ORPHANS'});
    },false);
    await scenario('CLI ejecuta exclusivamente las dos migraciones y metadata crece dos filas',async()=>{
      const before=await content();
      for(const name of ['20261230000001-enforce-rbac-identifiers.cjs','20261230000002-enforce-rbac-foreign-keys.cjs']){
        const cli=spawnSync(process.execPath,['node_modules/sequelize-cli/lib/sequelize','db:migrate','--env','development','--name',name],{env:process.env,encoding:'utf8'});assert.equal(cli.status,0,'Sequelize CLI sintético');
      }
      assert.equal((await read('SELECT name FROM SequelizeMeta')).length,2);await integrity.finalState(qi);assert.deepEqual(await content(),before);
    },false);
    await scenario('modelos concuerdan sin IDs artificiales ni FK/cascadas generadas por asociaciones',async()=>{
      for(const [model,field] of [[Roles,'codigo'],[RolePermissions,'scope_code']]){assert.equal(model.rawAttributes[field].allowNull,false);assert.equal(model.rawAttributes[field].defaultValue,undefined);}
      assert.equal(Roles.rawAttributes.codigo.unique,'rbac_uq_roles_codigo');assert.equal(Permissions.rawAttributes.nombre.unique,'rbac_uq_permissions_nombre');
      assert.deepEqual(UserRoles.primaryKeyAttributes,['user_id','role_id']);assert.deepEqual(RolePermissions.primaryKeyAttributes,['role_id','permission_id']);assert.equal(ClienteIngenieros.rawAttributes.id,undefined);
      assert.equal(Clientes.rawAttributes.user_id.allowNull,true);assert.equal(Users.associations.roles.options.constraints,false);
      for(const index of integrity.indexes.filter(i=>!i.unique)){const model=Object.values(models).find(m=>m?.tableName===index.table);assert.ok(model.options.indexes.some(i=>i.name===index.name));}
    });
    await scenario('arranque real no ejecuta sync, DDL ni DML',async()=>{
      const startup=spawnSync(process.execPath,['src/authorization/verifyAdministrativeStartup.js'],{env:{...process.env,RBAC_READONLY_VERIFIED_SERVER:JSON.parse(process.env.RBAC_INTEGRITY_TARGET).uuid},encoding:'utf8',timeout:20000});
      assert.equal(startup.status,0,'Arranque protegido sintético');assert.match(startup.stdout,/STARTUP_READONLY_OK/);assert.match(startup.stdout,/"syncCalls":0/);
    });
  }finally{await db.close();}
});
