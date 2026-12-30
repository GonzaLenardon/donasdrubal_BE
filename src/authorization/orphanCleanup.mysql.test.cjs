'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize } = require('sequelize');
const cleanup = require('./orphanCleanup.cjs');
const catalogue = require('./rbac-catalog-v1.json');
const migration = require('../migrations/' + cleanup.migrationName);
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const target = process.env.RBAC_SYNTHETIC_CLEANUP_SCHEMA;
const enabled = /^rbac_stage23b_test_[a-f0-9]{32}$/.test(target || '') && process.env.DB_NAME === target;

test('2.3.B MySQL real, exclusivamente datos sintéticos', {skip: !enabled, timeout: 180000}, async (t) => {
  const db = new Sequelize(process.env.DB_NAME,process.env.DB_USER,process.env.DB_PASS,{host:process.env.DB_HOST,port:Number(process.env.DB_PORT || 3306),dialect:'mysql',logging:false,pool:{max:5}});
  const qi = db.getQueryInterface();
  assert.equal((await cleanup.identity(qi)).database_name,target);
  const controls = {approval:cleanup.digest(cleanup.plan),maintenance:'CONFIRMED_WRITERS_STOPPED'};
  const query = (sql,replacements) => cleanup.rows(qi,sql,undefined,replacements);
  const check = (promise,code) => assert.rejects(promise,(error) => error.code === code,code);
  const digest = () => cleanup.snapshot(qi);
  const packet = async () => (await db.transaction((transaction) => cleanup.buildPacket(qi,transaction))).packet;
  const apply = (backup, options=controls) => cleanup.apply(qi,backup,cleanup.digest(backup),options);
  const user = (id, deletedAt=null) => ({id,nombre:'Sintético ' + id,email:'synthetic-'+id+'@example.invalid',telefono:'0',password:'Synthetic-not-used',salt:null,createdAt:new Date(),updatedAt:new Date(),deletedAt});
  const client = (id, deletedAt=null) => ({id,user_id:1,razon_social:'Cliente sintético '+id,email:'client-'+id+'@example.invalid',iva_id:1,tipo_registro:'cliente',createdAt:new Date(),updatedAt:new Date(),deletedAt});
  async function reset() {
    for (const table of ['audit_logs','cliente_invitaciones','cliente_ingenieros','clientes','user_roles','role_permissions','permissions','roles','users','SequelizeMeta']) await db.query('DELETE FROM `'+table+'`');
    const now = new Date();
    await qi.bulkInsert('users',[1,8,9,10,20,119].map((id) => user(id)).concat([user(21,now)]));
    await qi.bulkInsert('roles',[
      {id:1,codigo:'ADMINISTRADOR',nombre:'Administrador',deletedAt:null},
      {id:2,codigo:'INGENIERO',nombre:'Ingeniero',deletedAt:null},
      {id:3,codigo:'CLIENTE',nombre:'Cliente',deletedAt:null},
      {id:4,codigo:'SUPERADMIN',nombre:'Superadmin',deletedAt:null},
      {id:5,codigo:'CUSTOM_SOFT',nombre:'Sintético eliminado',deletedAt:now},
    ].map((row) => ({...row,createdAt:now,updatedAt:now})));
    await qi.bulkInsert('user_roles',[
      {user_id:1,role_id:1},{user_id:8,role_id:1},{user_id:9,role_id:2},{user_id:10,role_id:2},
      {user_id:119,role_id:2},{user_id:20,role_id:3},{user_id:20,role_id:5},{user_id:21,role_id:2},
      ...cleanup.plan.entries.filter((entry) => entry.table === 'user_roles').map((entry) => entry.row),
    ]);
    await qi.bulkInsert('permissions',catalogue.permissions.map((p,i) => ({id:i+1,nombre:p.code,descripcion:p.description,createdAt:now,updatedAt:now})));
    const grants=[];
    for (const [i,p] of catalogue.permissions.entries()) for (const [name,id] of [['ADMINISTRADOR',1],['INGENIERO',2],['CLIENTE',3]]) {
      const a=p.assignments[name];
      if(p.implementation==='ACTIVE'&&a.category!=='No'&&/^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(a.origin)) grants.push({role_id:id,permission_id:i+1,scope_code:a.scopeCode});
    }
    await qi.bulkInsert('role_permissions',grants);
    await qi.bulkInsert('clientes',[client(1),client(2,now),...Array.from({length:63},(_,i)=>({...client(200+i),user_id:20}))]);
    await qi.bulkInsert('cliente_ingenieros',[
      {cliente_id:1,user_id:8,es_principal:1},{cliente_id:1,user_id:9,es_principal:0},
      {cliente_id:2,user_id:9,es_principal:1},{cliente_id:1,user_id:21,es_principal:0},
      ...Array.from({length:63},(_,i)=>({cliente_id:200+i,user_id:8,es_principal:0})),
      ...[...cleanup.plan.entries,...cleanup.plan.preservedOrphans].filter((entry) => entry.table === 'cliente_ingenieros').map((entry) => entry.row),
    ]);
    await qi.bulkInsert('SequelizeMeta',[{name:'synthetic-only.cjs'}]);
    await qi.bulkInsert('audit_logs',[{actor_type:'system',module:'AUTH',action:'SYNTHETIC_HISTORY',entity_type:'synthetic',status:'SUCCESS',created_at:now}]);
  }
  async function scenario(name,fn) { await t.test(name,async () => {await reset();await fn();}); }
  try {
    await scenario('elimina exclusivamente los siete autorizados; conserva relaciones válidas, soft-deleted e historial',async () => {
      const before=await cleanup.inspect(qi), backup=await packet();
      const protectedBefore=await query('SELECT * FROM audit_logs');
      const result=await apply(backup);
      assert.equal(result.deleted.length,7);
      const after=await cleanup.inspect(qi);
      assert.equal(after.report.orphanUR.length,0);
      assert.deepEqual(after.report.orphanCI,[]);
      assert.deepEqual(after.report.softUR,before.report.softUR);
      assert.deepEqual(after.report.softCI,before.report.softCI);
      assert.deepEqual(after.report.administratorsWithoutEngineer,before.report.administratorsWithoutEngineer.filter((row)=>!(row.cliente_id===54&&row.user_id===8)));
      assert.equal(before.report.administratorsWithoutEngineer.length,65);
      assert.equal(after.report.administratorsWithoutEngineer.length,64);
      assert.deepEqual(after.report.ownersWithoutCliente,before.report.ownersWithoutCliente);
      assert.deepEqual(await query('SELECT * FROM audit_logs'),protectedBefore);
      assert.equal(after.report.counts.permissions,174);
      assert.equal(after.report.counts.role_permissions,233);
      assert.equal((await query('SELECT * FROM SequelizeMeta')).length,1);
    });
    await scenario('reejecución con el mismo respaldo es no-op sin reponer relaciones',async () => {
      const backup=await packet();
      await apply(backup);
      const before=await digest();
      const repeated=await apply(backup);
      assert.equal(repeated.noOp,true);
      assert.deepEqual(await digest(),before);
    });
    await scenario('los candidatos ya no existen al preparar el respaldo: no-op seguro',async () => {
      for (const entry of cleanup.plan.entries) {
        const keys=Object.keys(entry.key);
        await db.query('DELETE FROM `'+entry.table+'` WHERE '+keys.map((key) => '`'+key+'` = :'+key).join(' AND '),{replacements:entry.key});
      }
      const backup=await packet();
      assert.equal(backup.records.length,0);
      assert.equal((await apply(backup)).noOp,true);
    });
    await scenario('ausencia parcial posterior al respaldo no amplía ni repone el conjunto',async () => {
      const backup=await packet();
      await db.query('DELETE FROM user_roles WHERE user_id=67 AND role_id=3');
      assert.equal((await apply(backup)).deleted.length,6);
    });
    await scenario('nuevo UserRole huérfano detiene todo sin eliminar candidatos',async () => {
      const backup=await packet();
      await qi.bulkInsert('user_roles',[{user_id:999,role_id:3}]);
      const before=await digest();
      await check(apply(backup),'UNAPPROVED_ORPHAN');
      assert.deepEqual(await digest(),before);
    });
    await scenario('nuevo vínculo huérfano detiene todo, incluso si apunta a usuario inexistente',async () => {
      const backup=await packet();
      await qi.bulkInsert('cliente_ingenieros',[{cliente_id:1,user_id:999,es_principal:0}]);
      await check(apply(backup),'UNAPPROVED_ORPHAN');
    });
    await scenario('grants con padres inexistentes, scopes incompatibles o nulos son divergencias bloqueantes',async () => {
      let backup=await packet();
      await qi.bulkInsert('role_permissions',[{role_id:999,permission_id:1,scope_code:'GLOBAL'}]);
      await check(apply(backup),'UNEXPECTED_orphanRP');
      await reset(); backup=await packet();
      await db.query("UPDATE role_permissions SET scope_code='UNKNOWN' LIMIT 1");
      await check(apply(backup),'UNEXPECTED_invalidScopes');
      await reset(); backup=await packet();
      await db.query('UPDATE role_permissions SET scope_code=NULL LIMIT 1');
      await check(apply(backup),'UNEXPECTED_nullRP');
    });
    for (const deleted of [false,true]) {
      await scenario('usuario padre recuperado '+(deleted?'soft-deleted':'vigente')+' se conserva y provoca rollback total',async () => {
        const backup=await packet();
        await qi.bulkInsert('users',[user(67,deleted?new Date():null)]);
        const before=await digest();
        await check(apply(backup),'CANDIDATE_PARENT_RECOVERED');
        assert.deepEqual(await digest(),before);
      });
      await scenario('cliente padre recuperado '+(deleted?'soft-deleted':'vigente')+' se conserva y provoca rollback total',async () => {
        const backup=await packet();
        await qi.bulkInsert('clientes',[client(100,deleted?new Date():null)]);
        const before=await digest();
        await check(apply(backup),'CANDIDATE_PARENT_RECOVERED');
        assert.deepEqual(await digest(),before);
      });
    }
    await scenario('cambio de valores del candidato exige otro diagnóstico y respaldo',async () => {
      const backup=await packet();
      await db.query('UPDATE cliente_ingenieros SET es_principal=0 WHERE cliente_id=54 AND user_id=9');
      await check(apply(backup),'CANDIDATE_VALUES_CHANGED');
    });
    await scenario('respaldo alterado, incompleto, destino ajeno y falta de aprobación se rechazan',async () => {
      const backup=await packet();
      await check(cleanup.apply(qi,backup,'bad',controls),'BACKUP_INTEGRITY_FAILED');
      const incomplete={...backup,records:backup.records.slice(1)};
      await check(apply(incomplete),'CANDIDATE_NOT_BACKED_UP');
      const wrong={...backup,identity:{...backup.identity,database_name:'different-target'}};
      await assert.rejects(apply(wrong),{code:'ERR_ASSERTION'});
      await check(apply(backup,{}),'EXPLICIT_APPROVAL_AND_MAINTENANCE_REQUIRED');
      const saved=process.env.RBAC_ORPHAN_CLEANUP_APPROVAL;
      delete process.env.RBAC_ORPHAN_CLEANUP_APPROVAL;
      try {await check(migration.up(qi),'EXPLICIT_APPROVAL_AND_MAINTENANCE_REQUIRED');} finally {if(saved)process.env.RBAC_ORPHAN_CLEANUP_APPROVAL=saved;}
      await assert.rejects(migration.down(),/MANUAL_RECOVERY_REQUIRED/);
    });
    await scenario('fallo intermedio: rollback InnoDB real de las eliminaciones previas',async () => {
      const backup=await packet(),before=await digest(),original=db.query;
      let deletes=0;
      db.query=async function(sql,...rest){if(typeof sql==='string'&&sql.startsWith('DELETE FROM')&&++deletes===3)throw new Error('SYNTHETIC_FAILURE');return original.call(this,sql,...rest);};
      try {await assert.rejects(apply(backup),/SYNTHETIC_FAILURE/);} finally {db.query=original;}
      assert.equal(deletes,3);
      assert.deepEqual(await digest(),before);
    });
    await scenario('resultado de DELETE inesperado revierte aun cuando hubo escritura real',async () => {
      const backup=await packet(),before=await digest(),original=db.query;
      db.query=async function(sql,...rest){const result=await original.call(this,sql,...rest);return typeof sql==='string'&&sql.startsWith('DELETE FROM')?[[],0]:result;};
      try {await check(apply(backup),'UNEXPECTED_DELETE_COUNT');} finally {db.query=original;}
      assert.deepEqual(await digest(),before);
    });
    await scenario('catálogo o concesiones cambiados desde el respaldo se preservan y bloquean el saneamiento',async () => {
      const backup=await packet();
      await db.query('UPDATE permissions SET descripcion=\'Cambio sintético\' WHERE id=1');
      const before=await digest();
      await check(apply(backup),'DATABASE_CHANGED_SINCE_BACKUP');
      assert.deepEqual(await digest(),before);
    });
    await scenario('up real de la migración carga el paquete y checksum externos; repetición sin cambios',async () => {
      const backup=await packet();
      const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'rbac-stage23b-synthetic-'));
      const names=['RBAC_ORPHAN_CLEANUP_APPROVAL','RBAC_ORPHAN_CLEANUP_MAINTENANCE','RBAC_ORPHAN_CLEANUP_PACKET','RBAC_ORPHAN_CLEANUP_CHECKSUM'];
      const previous=Object.fromEntries(names.map((name)=>[name,process.env[name]]));
      try {
        const packetFile=path.join(temporary,'synthetic.json'),checksumFile=path.join(temporary,'synthetic.sha256');
        fs.writeFileSync(packetFile,JSON.stringify(backup),{mode:0o600});
        fs.writeFileSync(checksumFile,cleanup.digest(backup),{mode:0o600});
        process.env.RBAC_ORPHAN_CLEANUP_APPROVAL=controls.approval;
        process.env.RBAC_ORPHAN_CLEANUP_MAINTENANCE=controls.maintenance;
        process.env.RBAC_ORPHAN_CLEANUP_PACKET=packetFile;
        process.env.RBAC_ORPHAN_CLEANUP_CHECKSUM=checksumFile;
        const executed=spawnSync(process.execPath,['node_modules/sequelize-cli/lib/sequelize','db:migrate','--env','development','--name',cleanup.migrationName],{env:process.env,encoding:'utf8'});
        assert.equal(executed.status,0,'Sequelize CLI debe ejecutar solamente la migración sintética seleccionada');
        assert.deepEqual((await query('SELECT name FROM SequelizeMeta ORDER BY name')).map((row)=>row.name),[cleanup.migrationName,'synthetic-only.cjs']);
        assert.equal((await cleanup.inspect(qi)).report.orphanCI.length,0);
        assert.equal((await migration.up(qi)).noOp,true);
      } finally {
        for(const name of names)if(previous[name]===undefined)delete process.env[name];else process.env[name]=previous[name];
        const actual=fs.realpathSync(temporary),root=fs.realpathSync(os.tmpdir());
        assert.ok(actual.startsWith(root+path.sep)&&path.basename(actual).startsWith('rbac-stage23b-synthetic-'));
        fs.rmSync(actual,{recursive:true});
      }
    });
    await scenario('InnoDB: dos saneamientos concurrentes producen siete bajas y luego no-op',async () => {
      const backup=await packet();
      const results=await Promise.all([apply(backup),apply(backup)]);
      assert.deepEqual(results.map((result)=>result.deleted.length).sort(),[0,7]);
      assert.equal((await cleanup.inspect(qi)).report.orphanCI.length,0);
    });
    await scenario('InnoDB: padre recuperado antes de su bloqueo se revalida y se conserva',async () => {
      const backup=await packet(),original=db.query;
      let reached,release;
      const entered=new Promise((resolve)=>{reached=resolve;});
      const gate=new Promise((resolve)=>{release=resolve;});
      let held=false;
      db.query=async function(sql,...rest){
        if(!held&&typeof sql==='string'&&sql==='SELECT id, deletedAt FROM users ORDER BY id FOR UPDATE'){held=true;reached();await gate;}
        return original.call(this,sql,...rest);
      };
      const running=apply(backup).then(()=>null,(error)=>error);
      try {
        await entered;
        await qi.bulkInsert('users',[user(67)]);
        release();
        assert.equal((await running).code,'CANDIDATE_PARENT_RECOVERED');
        assert.equal((await query('SELECT * FROM user_roles WHERE user_id=67 AND role_id=3')).length,1);
      } finally {release();await running;db.query=original;}
    });
  } finally {await db.close();}
});

