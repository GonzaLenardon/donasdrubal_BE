import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync, createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SuperadminBootstrapService, BOOTSTRAP_ACTION } from '../services/SuperadminBootstrapService.js';
import { referenceOf, approvePlan } from './superadminBootstrapProtocol.js';
import { secureDirectory, writePrivate, readPrivate } from './bootstrapArtifacts.js';
const require=createRequire(import.meta.url),catalogue=require('./rbac-catalog-v1.json');
const schema=process.env.RBAC_SYNTHETIC_BOOTSTRAP_SCHEMA;
const enabled=/^rbac_bootstrap_test_[a-f0-9]{32}$/.test(schema||'')&&process.env.DB_NAME===schema;
const child=(args,env=process.env)=>new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});let out='',err='';
  p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);p.once('error',reject);p.once('exit',code=>resolve({code,out,err}));
});

test('bootstrap: MySQL real exclusivamente sintético', {skip:!enabled,timeout:240000},async t=>{
  const models=await import('../models/index.js');
  const {db,Users,Roles,Permissions,UserRoles,RolePermissions,Clientes,ClienteIngenieros,AuditLogs}=models;
  db.options.logging=false;const qi=db.getQueryInterface();
  const {default:audit}=await import('../services/AuditLogService.js');
  const {AdministrativeSecurityService}=await import('../services/AdministrativeSecurityService.js');
  const service=new SuperadminBootstrapService({models,sequelize:db,audit});
  const identity=await service.identity();assert.equal(identity.database_name,schema);
  const keys=generateKeyPairSync('ed25519'),privateKey=keys.privateKey.export({type:'pkcs8',format:'pem'});
  const rawRef={identity,environmentDigest:'a'.repeat(64),bootstrapAuthority:{id:'synthetic-owner',publicKey:keys.publicKey.export({type:'spki',format:'pem'})}};
  const reference=referenceOf(rawRef),operator={reference:'synthetic-operator',osUser:os.userInfo().username,host:os.hostname()};
  const raw={hooks:false,administrativeAuditHandled:true};
  const r={ADMINISTRADOR:41,INGENIERO:42,CLIENTE:43,SUPERADMIN:44};
  const check=(promise,code)=>assert.rejects(promise,e=>e.code===code,code);
  async function reset(){
    for(const table of ['audit_logs','cliente_invitaciones','cliente_ingenieros','clientes','user_roles','role_permissions','permissions','roles','users'])await db.query('DELETE FROM `'+table+'`');
    const now=new Date();
    await qi.bulkInsert('roles',Object.entries(r).map(([codigo,id])=>({id,codigo,nombre:codigo,descripcion:'Synthetic',createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('users',[101,102,103,104,105].map(id=>({id,nombre:'Synthetic '+id,email:id+'@example.invalid',telefono:'',password:'Synthetic-not-a-password',salt:null,createdAt:now,updatedAt:now,deletedAt:null})));
    await qi.bulkInsert('permissions',catalogue.permissions.map((p,i)=>({id:i+501,nombre:p.code,descripcion:p.description,createdAt:now,updatedAt:now})));
    await qi.bulkInsert('user_roles',[{user_id:101,role_id:41},{user_id:102,role_id:42},{user_id:103,role_id:43}]);
    const grants=[];
    catalogue.permissions.forEach((p,i)=>{for(const role of ['ADMINISTRADOR','INGENIERO','CLIENTE']){
      const a=p.assignments[role];if(p.implementation==='ACTIVE'&&a.category!=='No'&&/^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(a.origin))grants.push({role_id:r[role],permission_id:i+501,scope_code:a.scopeCode});
    }});await qi.bulkInsert('role_permissions',grants);
  }
  const plan=(userId=102,svc=service)=>svc.plan(reference,{userId,operator});
  const args=p=>({plan:p,approval:approvePlan(p,reference,{privateKey,approvedBy:'synthetic-owner',reviewedWarnings:p.warnings.map(w=>w.code),userId:p.userId,confirmPlan:p.operationId}),userId:p.userId,confirmPlan:p.operationId,operator});
  const execute=a=>service.execute(reference,a);
  const scenario=(name,fn)=>t.test(name,async()=>{await reset();await fn();});
  const successCount=()=>AuditLogs.count({where:{action:BOOTSTRAP_ACTION,status:'SUCCESS'}});
  let artifacts;
  try{
    await scenario('diagnóstico y plan solo SELECT, sin DML/DDL ni auditoría',async()=>{
      const query=db.query.bind(db);let selects=0;
      db.query=async(sql,options)=>{assert.match(typeof sql==='string'?sql:sql.query,/^\s*SELECT\b/i);selects++;return query(sql,options);};
      try{assert.equal((await service.status(reference)).targetSelected,false);const p=await plan();assert.equal(p.userId,102);assert.ok(p.warnings.some(w=>w.code==='EXISTING_ROLES'));}finally{db.query=query;}
      assert.ok(selects>0);assert.equal(await AuditLogs.count(),0);
    });
    await scenario('sin autorización y destino diferente: cero escrituras',async()=>{
      const a=args(await plan());await assert.rejects(execute({...a,approval:null}));
      await check(service.status({...reference,identity:{...identity,database_name:'other'}}),'BOOTSTRAP_TARGET_MISMATCH');
      assert.equal(await AuditLogs.count(),0);assert.equal(await UserRoles.count(),3);
    });
    await scenario('rol ausente o eliminado y concesiones indebidas cierran el bootstrap',async()=>{
      await Roles.destroy({where:{id:44},force:true,...raw});await check(plan(),'SUPERADMIN_UNAVAILABLE');
      await reset();await Roles.destroy({where:{id:44},...raw});await check(plan(),'SUPERADMIN_UNAVAILABLE');
      await reset();await qi.bulkInsert('role_permissions',[{role_id:44,permission_id:501,scope_code:'GLOBAL'}]);await check(plan(),'SUPERADMIN_INDIVIDUAL_GRANTS');
    });
    await scenario('usuario inexistente o eliminado no es elegible',async()=>{
      await check(plan(999),'TARGET_NOT_ACTIVE');await Users.destroy({where:{id:102},...raw});await check(plan(),'TARGET_NOT_ACTIVE');
    });
    await scenario('relaciones comerciales y roles inactivos se informan y conservan',async()=>{
      const client=await Clientes.create({razon_social:'Synthetic commercial',email:'commercial@example.invalid',iva_id:1,user_id:102,tipo_registro:'cliente'},raw);
      await ClienteIngenieros.create({cliente_id:client.id,user_id:102,es_principal:true},raw);
      await UserRoles.create({user_id:102,role_id:43},raw);await Roles.destroy({where:{id:43},...raw});
      const p=await plan();assert.deepEqual(p.warnings.map(w=>w.code),['LEGACY_LOGIN_FIRST_ROLE','EXISTING_ROLES','INACTIVE_ROLE_LINKS','COMMERCIAL_RELATIONS','CLIENT_ENGINEER_RELATIONS']);
      assert.equal(p.snapshot.commercial.clients[0].id,client.id);await execute(args(p));
      assert.equal(await UserRoles.count({where:{user_id:102}}),3);assert.equal((await Clientes.findByPk(client.id)).user_id,102);assert.equal(await ClienteIngenieros.count(),1);
    });
    await scenario('éxito atómico conserva roles y todos los demás datos; auditor externo veraz',async()=>{
      const tables=['users','roles','permissions','role_permissions','clientes','cliente_ingenieros'];const before=[];
      for(const table of tables)before.push((await db.query('SELECT * FROM `'+table+'` ORDER BY 1,2'))[0]);
      const a=args(await plan());assert.equal((await execute(a)).result,'executed');
      assert.equal(await UserRoles.count({where:{user_id:102}}),2);assert.equal(await UserRoles.count(),4);
      assert.equal(await Permissions.count(),174);assert.equal(await RolePermissions.count(),233);
      for(let i=0;i<tables.length;i++)assert.deepEqual((await db.query('SELECT * FROM `'+tables[i]+'` ORDER BY 1,2'))[0],before[i]);
      const events=await AuditLogs.findAll();assert.equal(events.length,1);const event=events[0];assert.equal(event.user_id,null);assert.equal(event.actor_type,'system');assert.equal(event.action,BOOTSTRAP_ACTION);
      const eventValues=typeof event.new_values==='string'?JSON.parse(event.new_values):event.new_values;
      assert.equal(eventValues.operator_reference,operator.reference);assert.equal(eventValues.target_user_id,102);
      assert.doesNotMatch(JSON.stringify(eventValues),/password|hash|salt|token|cookie|signature|privateKey|environmentDigest/i);
      assert.equal((await execute(a)).result,'already_executed');assert.equal(await successCount(),1);assert.equal(await AuditLogs.count(),1);
    });
    await scenario('fallo de auditoría revierte relación y permite reintento',async()=>{
      const a=args(await plan());const bad=new SuperadminBootstrapService({models,sequelize:db,audit:{record:async event=>{if(event.status==='SUCCESS')throw new Error('synthetic-audit-failure');return audit.record(event);}}});
      await assert.rejects(bad.execute(reference,a));assert.equal(await UserRoles.count({where:{role_id:44}}),0);assert.equal(await successCount(),0);
      assert.equal((await execute(a)).result,'executed');assert.equal(await successCount(),1);
    });
    await scenario('otro objetivo después del éxito y recuperación sin miembros se deniegan',async()=>{
      const first=args(await plan()),second=args(await plan(104));await execute(first);
      await check(execute(second),'BOOTSTRAP_CLOSED');await check(plan(104),'BOOTSTRAP_CLOSED');
      await UserRoles.destroy({where:{role_id:44},...raw});await check(plan(104),'BOOTSTRAP_CLOSED');await check(execute(first),'BOOTSTRAP_RECOVERY_REQUIRED');assert.equal(await successCount(),1);
    });
    await scenario('asignaciones previas incluso a usuarios eliminados y evidencia histórica bloquean',async()=>{
      await qi.bulkInsert('user_roles',[{user_id:105,role_id:44}]);await check(plan(),'BOOTSTRAP_CLOSED');
      await Users.destroy({where:{id:105},...raw});await check(plan(),'BOOTSTRAP_CLOSED');
      await reset();await audit.record({actor:{type:'system'},module:'AUTH',action:'ASSIGN_ROLE',entityType:'user_roles',entityId:'105:44',newValues:{role_code:'SUPERADMIN',role_id:44},status:'SUCCESS'});await check(plan(),'BOOTSTRAP_CLOSED');
    });
    await scenario('carrera real InnoDB: dos objetivos, un único primer Superadmin',async()=>{
      const a=args(await plan()),b=args(await plan(104));const results=await Promise.allSettled([execute(a),execute(b)]);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='BOOTSTRAP_CLOSED').length,1);
      assert.equal(await UserRoles.count({where:{role_id:44}}),1);assert.equal(await successCount(),1);
    });
    await scenario('último Superadmin protegido y administrador sin capacidad de promocionar',async()=>{
      await execute(args(await plan()));const security=new AdministrativeSecurityService({models,sequelize:db,audit});
      await check(security.revokeRole(102,102,44),'LAST_SUPERADMIN');await check(security.deleteUser(102,102),'LAST_SUPERADMIN');
      await assert.rejects(security.assignRole(101,104,44));assert.equal(await UserRoles.count({where:{role_id:44}}),1);
    });
    await scenario('planes vencidos, alterados y otra cuenta; cambios posteriores requieren nuevo plan',async()=>{
      const a=args(await plan());await check(execute({...a,userId:104}),'PLAN_TARGET_MISMATCH');
      await check(execute({...a,plan:{...a.plan,snapshot:{...a.plan.snapshot,extra:true}}}),'BOOTSTRAP_APPROVAL_REQUIRED');
      const expired=new SuperadminBootstrapService({models,sequelize:db,audit,now:()=>Date.parse(a.plan.expiresAt)+1});await check(expired.execute(reference,a),'PLAN_EXPIRED');
      await Users.update({email:'changed@example.invalid'},{where:{id:102},...raw});await check(execute(a),'BOOTSTRAP_STATE_CHANGED');assert.equal(await successCount(),0);
    });
    await scenario('deadlocks/timeouts sin reintento automático; reintento explícito viable',async()=>{
      for(const code of ['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT']){
        await reset();const a=args(await plan());let calls=0;
        const failed=new SuperadminBootstrapService({models,sequelize:db,audit,onLocked:()=>{calls++;throw Object.assign(new Error('synthetic-lock'),{original:{code}});}});
        await check(failed.execute(reference,a),'BOOTSTRAP_RETRY_REQUIRED');assert.equal(calls,1);assert.equal(await successCount(),0);assert.equal((await execute(a)).result,'executed');
      }
    });
    await scenario('respuesta perdida tras COMMIT: mismo recibo, sin segunda asignación/auditoría',async()=>{
      const a=args(await plan()),transaction=db.transaction.bind(db);let once=true;
      db.transaction=async(...options)=>{const result=await transaction(...options);if(once){once=false;throw Object.assign(new Error('lost-response'),{code:'ECONNRESET'});}return result;};
      try{await check(execute(a),'BOOTSTRAP_OUTCOME_UNCERTAIN');}finally{db.transaction=transaction;}
      assert.equal(await successCount(),1);assert.equal((await execute(a)).result,'already_executed');assert.equal(await successCount(),1);assert.equal(await UserRoles.count({where:{role_id:44}}),1);
    });
    await scenario('HTTP ordinario: JWT no concede promoción; nueva asignación en DB sí se reconoce',async()=>{
      await execute(args(await plan()));
      const {default:express}=await import('express'),{default:cookieParser}=await import('cookie-parser'),{default:jwt}=await import('jsonwebtoken');
      const {router}=await import('../routes/index.js');const app=express();app.use(express.json());app.use(cookieParser());app.use(router);
      const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
      const request=(url,body,id,rol)=>fetch('http://127.0.0.1:'+server.address().port+url,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'Token='+jwt.sign({id,rol,email:'synthetic@example.invalid'},process.env.SECRET,{expiresIn:'5m'})},body:JSON.stringify(body)});
      try{
        assert.equal((await request('/user/role',{user_id:104,role_id:44},101,'Superadmin')).status,403);
        assert.equal((await request('/roles',{nombre:'Synthetic HTTP'},101,'Superadmin')).status,403);
        assert.equal((await request('/roles',{nombre:'Synthetic HTTP'},102,'Cliente')).status,201);
        assert.equal(await UserRoles.count({where:{role_id:44}}),1);
      }finally{await new Promise(resolve=>server.close(resolve));}
    });
    await scenario('CLI completo sintético, custodia privada, arranque sin DDL/DML',async()=>{
      artifacts=secureDirectory(path.join(os.tmpdir(),'rbac-bootstrap-'+randomUUID()));
      const config=path.join(artifacts,'synthetic.env'),refFile=path.join(artifacts,'reference.json'),planFile=path.join(artifacts,'plan.json'),approvalFile=path.join(artifacts,'approval.json'),keyFile=path.join(artifacts,'key.pem');
      const dotenv=require('dotenv');const env=dotenv.parse(fs.readFileSync('.env'));
      const bytes=Buffer.from(['DB_HOST','DB_PORT','DB_USER','DB_PASS','DB_NAME'].map(key=>key+'='+JSON.stringify(key==='DB_NAME'?schema:env[key]||'')).join('\n'));
      fs.writeFileSync(config,bytes,{mode:0o600,flag:'wx'});fs.writeFileSync(keyFile,privateKey,{mode:0o600,flag:'wx'});readPrivate(keyFile,{json:false});
      writePrivate(refFile,{...rawRef,environmentDigest:createHash('sha256').update(bytes).digest('hex')});
      const cli=(...args)=>child(['src/scripts/bootstrapSuperadmin.js',...args]);
      assert.equal((await cli()).code,0);assert.equal((await cli('execute')).code,1);
      const status=await cli('status','--reference',refFile,'--config',config);assert.equal(status.code,0,status.err);assert.match(status.out,/"targetSelected":false/);
      const wrongConfig=await cli('status','--reference',refFile,'--config','.env');assert.equal(wrongConfig.code,1);assert.match(wrongConfig.err,/ENVIRONMENT_MISMATCH/);
      const result=await cli('plan','--reference',refFile,'--config',config,'--user-id','102','--operator',operator.reference,'--out',planFile);assert.equal(result.code,0,result.err);
      const p=readPrivate(planFile);assert.equal(await AuditLogs.count(),0);
      const approved=await cli('approve','--reference',refFile,'--plan',planFile,'--private-key',keyFile,'--approved-by','synthetic-owner','--user-id','102','--confirm-plan',p.operationId,'--acknowledge-warnings',p.warnings.map(w=>w.code).join(','),'--out',approvalFile);assert.equal(approved.code,0,approved.err);
      const run=['execute','--reference',refFile,'--config',config,'--plan',planFile,'--approval',approvalFile,'--user-id','102','--operator',operator.reference,'--confirm-plan',p.operationId];
      const executed=await cli(...run);assert.equal(executed.code,0,executed.err);assert.match(executed.out,/"result":"executed"/);
      const replay=await cli(...run);assert.equal(replay.code,0,replay.err);assert.match(replay.out,/already_executed/);assert.equal(await successCount(),1);
      const startup=await child(['src/authorization/verifyAdministrativeStartup.js'],{...process.env,RBAC_READONLY_VERIFIED_SERVER:identity.uuid});assert.equal(startup.code,0,startup.err);assert.match(startup.out,/syncCalls.*0/);
    });
  }finally{
    await db.close();
    if(artifacts){const actual=fs.realpathSync(artifacts),root=fs.realpathSync(os.tmpdir());assert.ok(actual.toLowerCase().startsWith(root.toLowerCase()+path.sep));assert.match(path.basename(actual),/^rbac-bootstrap-[a-f0-9-]{36}$/);fs.rmSync(actual,{recursive:true});}
  }
});
