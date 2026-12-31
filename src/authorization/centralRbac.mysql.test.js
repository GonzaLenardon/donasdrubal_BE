import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { AuthorizationService } from '../services/AuthorizationService.js';
import { createRbacMiddleware } from '../middlewares/rbac.js';
const require=createRequire(import.meta.url),catalogue=require('./rbac-catalog-v1.json');
const schema=process.env.RBAC_SYNTHETIC_CENTRAL_SCHEMA;
const enabled=/^rbac_central_test_[a-f0-9]{32}$/.test(schema||'')&&process.env.DB_NAME===schema;
const pid=code=>catalogue.permissions.findIndex(p=>p.code===code)+501;
test('infraestructura central: HTTP y revocaciones MySQL exclusivamente sintéticos',{skip:!enabled,timeout:180000},async t=>{
  const models=await import('../models/index.js'),{db,Users,Roles,UserRoles,RolePermissions}=models;
  db.options.logging=false;assert.equal((await db.query('SELECT DATABASE() AS name'))[0][0].name,schema);
  const qi=db.getQueryInterface(),raw={hooks:false,administrativeAuditHandled:true},r={ADMINISTRADOR:41,INGENIERO:42,CLIENTE:43,SUPERADMIN:44,CUSTOM_TEST:45};
  async function reset(){
    for(const table of ['audit_logs','cliente_invitaciones','cliente_ingenieros','clientes','user_roles','role_permissions','permissions','roles','users'])await db.query('DELETE FROM `'+table+'`');
    const now=new Date();await qi.bulkInsert('roles',Object.entries(r).map(([codigo,id])=>({id,codigo,nombre:codigo,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('users',[101,102,103,104,105,106].map(id=>({id,nombre:'Synthetic '+id,email:id+'@example.invalid',telefono:'',password:'synthetic-not-used',salt:null,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('permissions',catalogue.permissions.map((p,i)=>({id:i+501,nombre:p.code,descripcion:p.description,createdAt:now,updatedAt:now})));
    await qi.bulkInsert('user_roles',[{user_id:101,role_id:41},{user_id:102,role_id:42},{user_id:103,role_id:43},{user_id:105,role_id:41},{user_id:105,role_id:44},{user_id:106,role_id:45}]);
    await qi.bulkInsert('role_permissions',[{role_id:41,permission_id:pid('clientes.view'),scope_code:'GLOBAL'},{role_id:42,permission_id:pid('clientes.update'),scope_code:'LINKED_CLIENTS'},{role_id:42,permission_id:pid('stock.view'),scope_code:'NOT_APPLICABLE'}]);
  }
  const service=new AuthorizationService({models,sequelize:db});let resolutions=0;
  const {authenticate,authorize}=createRbacMiddleware({resolve:async id=>{resolutions++;return service.resolve(id);}});
  const app=express();app.use(cookieParser());
  app.get('/identity',authenticate,(req,res)=>res.json({user:req.user,roles:req.auth.roles,permissions:req.auth.permissions,isSuperadmin:req.auth.isSuperadmin}));
  app.get('/view',authenticate,authorize('clientes.view'),(req,res)=>res.json(req.authorization));
  app.get('/update',authenticate,authorize('clientes.update'),(req,res)=>res.json(req.authorization));
  app.get('/stock',authenticate,authorize('stock.view'),(req,res)=>res.json(req.authorization));
  app.get('/and',authenticate,authorize(['clientes.view','stock.view'],{mode:'AND'}),(req,res)=>res.json(req.authorization));
  app.get('/or',authenticate,authorize(['clientes.update','stock.view'],{mode:'OR'}),(req,res)=>res.json(req.authorization));
  app.get('/future',authenticate,authorize('compras.cancel'),(req,res)=>res.json({unexpected:true}));
  app.get('/repeated',authenticate,authorize('clientes.view'),authenticate,authorize('clientes.view'),(req,res)=>res.json(req.authorization));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const signed=(id=101,rol='Superadmin',opts={})=>jwt.sign({id,rol,email:'old@example.invalid'},process.env.SECRET,{expiresIn:'5m',...opts});
  const request=(url,token=signed())=>fetch(base+url,{headers:token?{Cookie:'Token='+token}:{}});
  const scenario=(name,fn)=>t.test(name,async()=>{await reset();await fn();});
  try{
    await scenario('401 sin sesión, token inválido/vencido, cuenta inexistente o eliminada',async()=>{
      for(const value of [null,'bad',signed(101,'Administrador',{expiresIn:-1}),signed(999)])assert.equal((await request('/identity',value)).status,401);
      await Users.destroy({where:{id:101},...raw});assert.equal((await request('/identity')).status,401);
    });
    await scenario('identidad sin roles o rol sin grants no adquiere capacidades',async()=>{
      for(const id of [104,106]){const a=await request('/identity',signed(id));assert.equal(a.status,200);assert.deepEqual((await a.json()).permissions,[]);assert.equal((await request('/view',signed(id))).status,403);}
    });
    await scenario('multirrol acumula sin prestar alcance: GLOBAL lectura, LINKED actualización',async()=>{
      await UserRoles.create({user_id:101,role_id:42},raw);const ctx=await service.resolve(101);
      assert.equal(ctx.grantsFor('clientes.view')[0].scope_code,'GLOBAL');assert.equal(ctx.grantsFor('clientes.update')[0].scope_code,'LINKED_CLIENTS');
      assert.equal((await request('/view')).status,200);const update=await request('/update');assert.equal(update.status,403);assert.equal((await update.json()).code,'DATA_SCOPING_REQUIRED');
      assert.equal((await request('/and')).status,200);const or=await request('/or');assert.equal(or.status,200);assert.deepEqual((await or.json()).usableConcessions.map(c=>c.permission),['stock.view']);
    });
    await scenario('mismo JWT reconoce cambio de scope y revocación de grants/roles en siguiente solicitud',async()=>{
      const jwtBefore=signed();assert.equal((await request('/view',jwtBefore)).status,200);
      await RolePermissions.update({scope_code:'LINKED_CLIENTS'},{where:{role_id:41,permission_id:pid('clientes.view')},...raw});assert.equal((await request('/view',jwtBefore)).status,403);
      await RolePermissions.update({scope_code:'GLOBAL'},{where:{role_id:41,permission_id:pid('clientes.view')},...raw});assert.equal((await request('/view',jwtBefore)).status,200);
      await RolePermissions.destroy({where:{role_id:41},...raw});assert.equal((await request('/view',jwtBefore)).status,403);
      await qi.bulkInsert('role_permissions',[{role_id:41,permission_id:pid('clientes.view'),scope_code:'GLOBAL'}]);await UserRoles.destroy({where:{user_id:101},...raw});assert.equal((await request('/view',jwtBefore)).status,403);
    });
    await scenario('Superadmin posterior a Administrador sin grants individuales, sin confiar en JWT',async()=>{
      assert.equal((await request('/update',signed(105,'Cliente'))).status,200);assert.equal((await request('/update',signed(101,'Superadmin'))).status,403);
      assert.equal(await RolePermissions.count({where:{role_id:44}}),0);assert.equal((await service.resolve(105)).permissions.length,162);
      assert.equal((await request('/future',signed(105,'Cliente'))).status,403);
      const old=signed(105,'Superadmin');await UserRoles.destroy({where:{user_id:105,role_id:44},...raw});assert.equal((await request('/update',old)).status,403);
    });
    await scenario('permisos desconocidos, scope incompatible y futuro se ignoran sin activar funcionalidad',async()=>{
      await RolePermissions.update({scope_code:'OWN_SENT_ALERTS'},{where:{role_id:41},...raw});assert.equal((await request('/view')).status,403);
      await qi.bulkInsert('role_permissions',[{role_id:41,permission_id:pid('compras.cancel'),scope_code:'GLOBAL'}]);assert.equal((await request('/future')).status,403);
      const now=new Date();await qi.bulkInsert('permissions',[{id:9999,nombre:'custom.not_registered',createdAt:now,updatedAt:now}]);await qi.bulkInsert('role_permissions',[{role_id:41,permission_id:9999,scope_code:'GLOBAL'}]);assert.equal((await service.resolve(101)).has('custom.not_registered'),false);
    });
    await scenario('una carga por petición y errores reales del repositorio fallan cerrados sin SQL',async()=>{
      const before=resolutions;assert.equal((await request('/repeated')).status,200);assert.equal(resolutions-before,1);
      const find=Roles.findAll;Roles.findAll=async()=>{throw new Error('SQL password=synthetic');};
      try{const response=await request('/view');assert.equal(response.status,503);assert.doesNotMatch(JSON.stringify(await response.json()),/SQL|password|synthetic/);}finally{Roles.findAll=find;}
      assert.equal((await request('/view')).status,200);
    });
    await scenario('lecturas sin DML, auditoría ni FOR UPDATE y snapshot consistente',async()=>{
      const query=db.query.bind(db),statements=[];db.query=async(sql,options)=>{statements.push(typeof sql==='string'?sql:sql.query);return query(sql,options);};
      try{assert.equal((await service.resolve(101)).has('clientes.view'),true);}finally{db.query=query;}
      assert.ok(statements.some(s=>/ISOLATION LEVEL REPEATABLE READ/.test(s)));assert.ok(statements.every(s=>!/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b|FOR UPDATE/i.test(s)));
      assert.equal(Number((await db.query('SELECT COUNT(*) AS n FROM audit_logs'))[0][0].n),0);
    });
    await scenario('arranque heredado intacto: no activa el nuevo enforcement',async()=>{
      const uuid=(await db.query('SELECT @@server_uuid AS uuid'))[0][0].uuid;
      const child=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,['src/authorization/verifyAdministrativeStartup.js'],{env:{...process.env,RBAC_READONLY_VERIFIED_SERVER:uuid},stdio:['ignore','pipe','pipe']});let out='',err='';p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);p.once('error',reject);p.once('exit',code=>resolve({code,out,err}));});
      assert.equal(child.code,0,child.err);assert.match(child.out,/STARTUP_READONLY_OK/);assert.match(child.out,/"syncCalls":0/);
    });
  }finally{await new Promise(resolve=>server.close(resolve));await db.close();}
});
