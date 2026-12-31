import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';
import { AuthorizationService, permissionRequirements } from '../services/AuthorizationService.js';
import { DataScopingService } from '../services/DataScopingService.js';
import { administrativeTransaction } from './administrativeTransaction.js';
import { createRbacMiddleware } from '../middlewares/rbac.js';
const require=createRequire(import.meta.url),catalogue=require('./rbac-catalog-v1.json');
const schema=process.env.RBAC_SYNTHETIC_SCOPING_SCHEMA,enabled=/^rbac_scoping_test_[a-f0-9]{32}$/.test(schema||'')&&process.env.DB_NAME===schema;
const pid=code=>catalogue.permissions.findIndex(p=>p.code===code)+501;
const reqs=(code='clientes.view',mode)=>permissionRequirements(code,mode?{mode}:undefined);
const check=(promise,code)=>assert.rejects(promise,e=>e.code===code,code);

test('Data Scoping Clientes/Prospectos: consultas y bloqueos MySQL sintéticos',{skip:!enabled,timeout:180000},async t=>{
  const models=await import('../models/index.js'),{db,Clientes,ClienteIngenieros,RolePermissions,UserRoles}=models;db.options.logging=false;
  assert.equal((await db.query('SELECT DATABASE() AS name'))[0][0].name,schema);
  const {default:audit}=await import('../services/AuditLogService.js');
  const qi=db.getQueryInterface(),raw={hooks:false,administrativeAuditHandled:true};
  const authorization=new AuthorizationService({models,sequelize:db}),scopes=new DataScopingService({models,sequelize:db});
  const roles={ADMINISTRADOR:41,CUSTOM_LINKED:42,CLIENTE:43,SUPERADMIN:44};
  const addGrant=(role_id,code,scope_code)=>qi.bulkInsert('role_permissions',[{role_id,permission_id:pid(code),scope_code}]);
  async function reset(){
    for(const table of ['audit_logs','cliente_invitaciones','cliente_ingenieros','clientes','user_roles','role_permissions','permissions','roles','users'])await db.query('DELETE FROM `'+table+'`');
    const now=new Date();await qi.bulkInsert('roles',Object.entries(roles).map(([codigo,id])=>({id,codigo,nombre:codigo,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('users',[101,102,103,104,105,106,107].map(id=>({id,nombre:'Synthetic '+id,email:id+'@example.invalid',telefono:'',password:'synthetic-not-used',salt:null,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('permissions',catalogue.permissions.map((p,i)=>({id:i+501,nombre:p.code,descripcion:p.description,createdAt:now,updatedAt:now})));
    await qi.bulkInsert('user_roles',[{user_id:101,role_id:41},{user_id:102,role_id:42},{user_id:103,role_id:43},{user_id:104,role_id:42},{user_id:105,role_id:41},{user_id:105,role_id:44},{user_id:106,role_id:41},{user_id:107,role_id:43}]);
    for(const [role,code,scope]of [[41,'clientes.view','GLOBAL'],[41,'clientes.update','LINKED_CLIENTS'],[41,'prospectos.view','GLOBAL'],[42,'clientes.view','LINKED_CLIENTS'],[42,'clientes.update','LINKED_CLIENTS'],[42,'prospectos.view','LINKED_CLIENTS'],[42,'prospectos.update','LINKED_CLIENTS'],[43,'clientes.view','OWN_CLIENT']])await addGrant(role,code,scope);
    await qi.bulkInsert('clientes',[
      [201,103,'cliente',false],[202,107,'cliente',false],[203,107,'cliente',false],[204,106,'cliente',false],[205,103,'cliente',true],[102,107,'cliente',false],
      [301,102,'prospecto',false],[302,102,'prospecto',false],[303,103,'prospecto',false],
    ].map(([id,user_id,tipo_registro,deleted])=>({id,user_id,tipo_registro,razon_social:'Synthetic '+id,email:id+'@example.invalid',iva_id:1,notas:'Synthetic internal note',createdAt:now,updatedAt:now,deletedAt:deleted?now:null})));
    await qi.bulkInsert('cliente_ingenieros',[{cliente_id:201,user_id:102,es_principal:true},{cliente_id:203,user_id:102,es_principal:true},{cliente_id:205,user_id:102,es_principal:true},{cliente_id:301,user_id:102,es_principal:true},{cliente_id:202,user_id:101,es_principal:true}]);
  }
  const list=async(id=102,domain='clientes',filters={})=>scopes.list(await authorization.resolve(id),reqs(domain+'.view'),{domain,filters});
  const ids=result=>result.rows.map(r=>r.id);
  const scenario=(name,fn)=>t.test(name,async()=>{await reset();await fn();});
  let resolutions=0;
  const {authenticate,authorize,authorizeCommercial}=createRbacMiddleware({resolve:async id=>{resolutions++;return authorization.resolve(id);},scoping:async()=>scopes});
  const app=express();app.use(express.json());app.use(cookieParser());
  app.get('/scoped',authenticate,authorizeCommercial('clientes.view',{domain:'clientes',operation:'list'}),(req,res)=>res.json(req.scoped));
  app.post('/scoped/:cliente_id',authenticate,authorizeCommercial('clientes.view',{domain:'clientes',operation:'detail'}),(req,res)=>res.json(req.scoped));
  app.get('/functional',authenticate,authorize('clientes.view'),(req,res)=>res.json({unexpected:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const request=(url,id=102,body)=>fetch('http://127.0.0.1:'+server.address().port+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:'Token='+jwt.sign({id,rol:'Superadmin'},process.env.SECRET,{expiresIn:'5m'})},...(body?{body:JSON.stringify(body)}:{})});
  try{
    await scenario('GLOBAL respeta vigencia y tipo, sin incluir prospectos ni eliminados',async()=>{
      assert.deepEqual(ids(await list(101)),[102,201,202,203,204]);assert.deepEqual(ids(await list(101,'prospectos')),[301,302,303]);
    });
    await scenario('LINKED usa vínculos reales para rol personalizado, no IDs coincidentes ni creador',async()=>{
      assert.deepEqual(ids(await list()),[201,203]);assert.deepEqual(ids(await list(102,'prospectos')),[301]);
      const ctx=await authorization.resolve(102);await check(scopes.get(ctx,reqs(),{domain:'clientes',id:102}),'RESOURCE_NOT_FOUND');
      await check(scopes.get(ctx,reqs('prospectos.view'),{domain:'prospectos',id:302}),'RESOURCE_NOT_FOUND');
      await check(scopes.get(ctx,reqs(),{domain:'clientes',id:301}),'RESOURCE_NOT_FOUND');await check(scopes.get(ctx,reqs(),{domain:'clientes',id:205}),'RESOURCE_NOT_FOUND');
    });
    await scenario('OWN_CLIENT por FK, rol Cliente y conjunto real múltiple; no primer cliente ni prospectos',async()=>{
      assert.deepEqual(ids(await list(103)),[201]);assert.deepEqual(ids(await list(107)),[102,202,203]);
      await check(scopes.get(await authorization.resolve(103),reqs(),{domain:'clientes',id:303}),'RESOURCE_NOT_FOUND');
    });
    await scenario('titularidad no acreditada/ambigua en propietario sin Cliente se deniega sin conciliación',async()=>{
      await RolePermissions.destroy({where:{role_id:41,permission_id:pid('clientes.view')},...raw});await addGrant(41,'clientes.view','OWN_CLIENT');
      await check(list(106),'DATA_SCOPING_REQUIRED');assert.equal((await Clientes.findByPk(204)).user_id,106);assert.equal(await UserRoles.count({where:{user_id:106,role_id:43}}),0);
    });
    await scenario('conjunto vinculado vacío produce cero filas/conteo y detalle denegado',async()=>{
      const result=await list(104);assert.deepEqual(result.rows,[]);assert.equal(result.count,0);await check(scopes.get(await authorization.resolve(104),reqs(),{domain:'clientes',id:201}),'RESOURCE_NOT_FOUND');
    });
    await scenario('unión de concesiones del mismo permiso mantiene ramas y procedencia',async()=>{
      await UserRoles.create({user_id:103,role_id:42},raw);await ClienteIngenieros.create({cliente_id:202,user_id:103,es_principal:true},raw);
      const result=await list(103);assert.deepEqual(ids(result),[201,202]);assert.equal(result.authorization.concessionsConsidered[0].grants.length,2);
    });
    await scenario('lectura GLOBAL no amplía actualización LINKED, AND intersecta y OR une ramas completas',async()=>{
      const ctx=await authorization.resolve(101);assert.equal((await scopes.get(ctx,reqs(),{domain:'clientes',id:201})).record.id,201);
      await check(scopes.checkRecord(ctx,reqs('clientes.update'),{domain:'clientes',id:201}),'RESOURCE_NOT_FOUND');
      assert.equal((await scopes.checkRecord(ctx,reqs(['clientes.view','clientes.update'],'AND'),{domain:'clientes',id:202})).recordAuthorized,true);
      await check(scopes.checkRecord(ctx,reqs(['clientes.view','clientes.update'],'AND'),{domain:'clientes',id:201}),'RESOURCE_NOT_FOUND');
      assert.equal((await scopes.checkRecord(ctx,reqs(['clientes.view','clientes.update'],'OR'),{domain:'clientes',id:201})).recordAuthorized,true);
      const linked=await authorization.resolve(102);await check(scopes.checkRecord(linked,reqs(['clientes.view','clientes.update'],'OR'),{domain:'clientes',id:202}),'RESOURCE_NOT_FOUND');
    });
    await scenario('revocación de vínculo/grant se refleja incluso con contexto ya resuelto',async()=>{
      const ctx=await authorization.resolve(102);assert.equal((await scopes.get(ctx,reqs(),{domain:'clientes',id:201})).record.id,201);
      await ClienteIngenieros.destroy({where:{cliente_id:201,user_id:102},...raw});await check(scopes.get(ctx,reqs(),{domain:'clientes',id:201}),'RESOURCE_NOT_FOUND');
      await RolePermissions.destroy({where:{role_id:42,permission_id:pid('clientes.view')},...raw});assert.deepEqual((await scopes.list(ctx,reqs(),{domain:'clientes'})).rows,[]);await check(list(),'PERMISSION_DENIED');
    });
    await scenario('filtros, búsqueda, paginación y conteos quedan dentro del alcance',async()=>{
      const result=await list(102,'clientes',{limit:'1',offset:'1'});assert.equal(result.count,2);assert.deepEqual(ids(result),[203]);
      assert.equal((await list(102,'clientes',{search:'202'})).count,0);assert.equal((await list(102,'clientes',{id:202})).count,0);
      assert.equal((await list(102,'clientes',{search:"%' OR 1=1 --"})).count,0);
      await check(list(102,'clientes',{where:{}}),'INVALID_FIELDS');
    });
    await scenario('composición HTTP consulta efectivamente y no permite IDs de body/query ni ctx falso',async()=>{
      let before=resolutions;const good=await request('/scoped');assert.equal(good.status,200);assert.deepEqual(ids(await good.json()),[201,203]);assert.equal(resolutions-before,1);
      assert.equal((await request('/functional')).status,403);
      assert.equal((await request('/scoped/202',102,{cliente_id:201,user_id:102,scope_code:'GLOBAL'})).status,404);
      assert.equal((await request('/scoped/201',102,{cliente_id:202})).status,200);
      assert.equal((await request('/scoped/201?id=202',102,{cliente_id:201})).status,400);
      assert.equal((await request('/scoped?user_id=101')).status,400);
    });
    await scenario('SA conserva tipo, bajas y proyección; no admite cambio genérico de propietario',async()=>{
      const result=await list(105);assert.equal(result.count,5);for(const row of result.rows)for(const field of ['user_id','notas','price_list_id','tipo_cliente_id'])assert.equal(field in row,false);
      const ctx=await authorization.resolve(105);await check(scopes.get(ctx,reqs(),{domain:'clientes',id:301}),'RESOURCE_NOT_FOUND');
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:201,payload:{user_id:105},transaction})),e=>e.code==='INVALID_FIELDS');
    });
    await scenario('evaluador ausente, dominio/recurso faltante y política incompatible siguen cerrados',async()=>{
      const ctx=await authorization.resolve(105);await check(scopes.checkRecord(ctx,reqs('remitos.view'),{domain:'remitos',id:201}),'DATA_SCOPING_REQUIRED');
      await check(scopes.checkRecord(ctx,reqs(),{id:201}),'DATA_SCOPING_REQUIRED');await check(scopes.get(ctx,reqs(),{domain:'clientes'}),'DATA_SCOPING_REQUIRED');
      await RolePermissions.update({scope_code:'NOT_APPLICABLE'},{where:{role_id:42,permission_id:pid('clientes.view')},...raw});await check(list(),'PERMISSION_DENIED');
    });
    await scenario('actualización general bajo mutex/transaction aplica alcance y auditoría atómica',async()=>{
      const ctx=await authorization.resolve(102);
      await administrativeTransaction({sequelize:db,Roles:models.Roles},async({transaction})=>{
        const p=await scopes.lockClientForUpdate(ctx,{id:201,payload:{razon_social:'Scoped synthetic update'},transaction});
        await p.record.update(p.data,{transaction,administrativeAuditHandled:true});await audit.record({actor:{type:'system'},module:'CRM',action:'SYNTHETIC_SCOPED_UPDATE',entityType:'clientes',entityId:201,newValues:{synthetic:true},transaction});
      });
      assert.equal((await Clientes.findByPk(201)).razon_social,'Scoped synthetic update');assert.equal(await models.AuditLogs.count(),1);
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:202,payload:{telefono:'0'},transaction})),e=>e.code==='RESOURCE_NOT_FOUND');
    });
    await scenario('campos especiales exigen base y todos los permisos sobre el mismo cliente',async()=>{
      let ctx=await authorization.resolve(101);const payload={tipo_cliente_id:2,price_list_id:3,ingenieros:[]};
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:202,payload,transaction})),e=>e.code==='PERMISSION_DENIED');
      for(const code of ['clientes.engineers.assign','clientes.type.update','clientes.price_list.assign'])await addGrant(41,code,'GLOBAL');ctx=await authorization.resolve(101);
      await administrativeTransaction({sequelize:db,Roles:models.Roles},async({transaction})=>{const p=await scopes.lockClientForUpdate(ctx,{id:202,payload,transaction});assert.equal(p.requirements.permissions.length,4);});
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:201,payload,transaction})),e=>e.code==='RESOURCE_NOT_FOUND');
      await RolePermissions.destroy({where:{role_id:41,permission_id:pid('clientes.update')},...raw});ctx=await authorization.resolve(101);
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:202,payload,transaction})),e=>e.code==='PERMISSION_DENIED');
    });
    await scenario('revocar vínculo antes de escribir impide usar autorización previa y el rollback conserva datos',async()=>{
      const ctx=await authorization.resolve(102);await scopes.checkRecord(ctx,reqs('clientes.update'),{domain:'clientes',id:201});await ClienteIngenieros.destroy({where:{user_id:102,cliente_id:201},...raw});
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},({transaction})=>scopes.lockClientForUpdate(ctx,{id:201,payload:{telefono:'denied'},transaction})),e=>e.code==='RESOURCE_NOT_FOUND');assert.notEqual((await Clientes.findByPk(201)).telefono,'denied');
    });
    await scenario('bloqueo InnoDB real: desvinculación concurrente espera a la escritura autorizada',async()=>{
      const ctx=await authorization.resolve(102);let ready,release;const locked=new Promise(resolve=>ready=resolve),hold=new Promise(resolve=>release=resolve);
      const writing=administrativeTransaction({sequelize:db,Roles:models.Roles},async({transaction})=>{
        const p=await scopes.lockClientForUpdate(ctx,{id:201,payload:{telefono:'concurrent-synthetic'},transaction});ready();await hold;await p.record.update(p.data,{transaction,administrativeAuditHandled:true});
      });
      await locked;let removed=false;
      const unlink=ClienteIngenieros.destroy({where:{user_id:102,cliente_id:201},...raw}).then(()=>removed=true);
      try{await new Promise(resolve=>setTimeout(resolve,150));assert.equal(removed,false);}finally{release();}
      await Promise.all([writing,unlink]);assert.equal((await Clientes.findByPk(201)).telefono,'concurrent-synthetic');await check(scopes.get(ctx,reqs(),{domain:'clientes',id:201}),'RESOURCE_NOT_FOUND');
    });
    await scenario('fallo posterior revierte actualización preparada dentro de la misma transacción',async()=>{
      const ctx=await authorization.resolve(102),before=(await Clientes.findByPk(201)).razon_social;
      await assert.rejects(administrativeTransaction({sequelize:db,Roles:models.Roles},async({transaction})=>{
        const p=await scopes.lockClientForUpdate(ctx,{id:201,payload:{razon_social:'must-rollback'},transaction});await p.record.update(p.data,{transaction,administrativeAuditHandled:true});throw new Error('synthetic-business-or-audit-failure');
      }));assert.equal((await Clientes.findByPk(201)).razon_social,before);
    });
    await scenario('error de consulta devuelve 503 sin SQL ni acceso residual',async()=>{
      const find=Clientes.findOne;Clientes.findOne=async()=>{throw new Error('SQL password=synthetic');};
      try{const response=await request('/scoped/201',102,{cliente_id:201});assert.equal(response.status,503);assert.doesNotMatch(JSON.stringify(await response.json()),/SQL|password|synthetic/);}finally{Clientes.findOne=find;}
    });
  }finally{await new Promise(resolve=>server.close(resolve));await db.close();}
});
