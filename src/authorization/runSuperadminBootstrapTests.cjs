'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const dotenv=require('dotenv'),mysql=require('mysql2/promise'),{Sequelize}=require('sequelize');
const historical=require('./orphanCleanup.cjs'),integrity=require('./rbac-integrity-v1.cjs');
const quote=name=>'`'+name.replaceAll('`','``')+'`';
const safe=(target,source)=>{assert.match(target,/^rbac_(bootstrap|central|scoping)_test_[a-f0-9]{32}$/);assert.notEqual(target,source);return quote(target);};
async function main(){
  assert.equal(process.argv[2],'--authorized-disposable-schema');
  assert.ok(process.argv.length===4||(process.argv.length===5&&['--central-rbac','--data-scoping'].includes(process.argv[4])));
  const central=process.argv[4]==='--central-rbac';
  const scoping=process.argv[4]==='--data-scoping';
  const reference=JSON.parse(fs.readFileSync(process.argv[3],'utf8')),bytes=fs.readFileSync('.env'),env=dotenv.parse(bytes);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),reference.environmentDigest);
  const config={host:env.DB_HOST,port:Number(env.DB_PORT||3306),user:env.DB_USER,password:env.DB_PASS,database:env.DB_NAME};
  const source=new Sequelize(config.database,config.user,config.password,{host:config.host,port:config.port,dialect:'mysql',logging:false,pool:{max:1}});
  source.addHook('afterConnect',connection=>new Promise((resolve,reject)=>connection.query('SET SESSION TRANSACTION READ ONLY',error=>error?reject(error):resolve())));
  let admin,target,created=false;
  try{
    const qi=source.getQueryInterface();assert.deepEqual(await integrity.identity(qi),reference.identity);
    await integrity.preflight(qi);
    const before=await historical.snapshot(qi),metaBefore=await historical.rows(qi,'SELECT name FROM SequelizeMeta ORDER BY name');
    console.log('DEVELOPMENT_COUNTS '+JSON.stringify({...Object.fromEntries(['users','roles','permissions','user_roles','role_permissions','clientes','cliente_ingenieros'].map(t=>[t,before[t].count])),SequelizeMeta:metaBefore.length}));
    console.log('DEVELOPMENT_SUPERADMIN '+JSON.stringify((await integrity.rows(qi,"SELECT (SELECT COUNT(*) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE r.codigo='SUPERADMIN') AS assignments, (SELECT COUNT(*) FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.codigo='SUPERADMIN') AS individualGrants"))[0]));
    const sizes=await integrity.rows(qi,'SELECT SUM(DATA_LENGTH+INDEX_LENGTH) AS bytes FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (:tables)',{tables:integrity.tables});
    console.log('VERIFIED_DEVELOPMENT '+JSON.stringify({metadata:metaBefore.length,tables:Object.keys(before).length,affectedTableBytes:Number(sizes[0].bytes)}));
    const sourceForeign=await integrity.rows(qi,'SELECT k.TABLE_NAME AS t,k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS c,k.REFERENCED_TABLE_SCHEMA AS parentSchema,k.REFERENCED_TABLE_NAME AS parent,k.REFERENCED_COLUMN_NAME AS pc,k.ORDINAL_POSITION AS seq,r.DELETE_RULE AS d,r.UPDATE_RULE AS u FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.CONSTRAINT_SCHEMA=DATABASE() ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION');
    assert.ok(sourceForeign.every(f=>f.parentSchema===env.DB_NAME));
    admin=await mysql.createConnection({...config,database:undefined});const[[server]]=await admin.query('SELECT @@server_uuid AS uuid');assert.equal(server.uuid,reference.identity.uuid);
    target=(scoping?'rbac_scoping_test_':central?'rbac_central_test_':'rbac_bootstrap_test_')+crypto.randomBytes(16).toString('hex');
    const[[collision]]=await admin.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[target]);assert.equal(collision.n,0);
    await admin.query('CREATE DATABASE '+safe(target,env.DB_NAME)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');created=true;
    // LIKE copia columnas/índices; las FK originales se añaden solo cuando todos los padres vacíos existen.
    for(const table of Object.keys(before))await admin.query('CREATE TABLE '+safe(target,env.DB_NAME)+'.'+quote(table)+' LIKE '+quote(env.DB_NAME)+'.'+quote(table));
    const groups=new Map();for(const f of sourceForeign){const key=f.t+':'+f.name;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f);}
    for(const group of groups.values()){
      const first=group[0];assert.ok(['CASCADE','RESTRICT','SET NULL','NO ACTION'].includes(first.d)&&['CASCADE','RESTRICT','SET NULL','NO ACTION'].includes(first.u));
      await admin.query('ALTER TABLE '+safe(target,env.DB_NAME)+'.'+quote(first.t)+' ADD CONSTRAINT '+quote(first.name)+' FOREIGN KEY ('+group.map(f=>quote(f.c)).join(',')+') REFERENCES '+safe(target,env.DB_NAME)+'.'+quote(first.parent)+' ('+group.map(f=>quote(f.pc)).join(',')+') ON DELETE '+first.d+' ON UPDATE '+first.u);
    }
    const[[checks]]=await admin.query('SELECT @@foreign_key_checks AS enabled');assert.equal(checks.enabled,1);
    console.log('SYNTHETIC_SCHEMA_CREATED '+target+'; checks=1');
    const childEnv={...process.env,...env,DB_NAME:target,SECRET:crypto.randomBytes(32).toString('hex'),[scoping?'RBAC_SYNTHETIC_SCOPING_SCHEMA':central?'RBAC_SYNTHETIC_CENTRAL_SCHEMA':'RBAC_SYNTHETIC_BOOTSTRAP_SCHEMA']:target,DOTENV_CONFIG_QUIET:'true'};
    const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--test',scoping?'src/authorization/dataScoping.mysql.test.js':central?'src/authorization/centralRbac.mysql.test.js':'src/authorization/superadminBootstrap.mysql.test.js'],{env:childEnv,stdio:'inherit'});child.once('error',reject);child.once('exit',resolve);});
    assert.deepEqual(await historical.snapshot(qi),before);assert.deepEqual(await historical.rows(qi,'SELECT name FROM SequelizeMeta ORDER BY name'),metaBefore);
    console.log('DEVELOPMENT_UNCHANGED; esquema y datos comparados; sin DDL/DML en desarrollo');
    process.exitCode=code||0;
  }finally{
    if(created){await admin.query('DROP DATABASE '+safe(target,env.DB_NAME));const[[remaining]]=await admin.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[target]);assert.equal(remaining.n,0);console.log('SYNTHETIC_SCHEMA_DROPPED '+target);}
    if(admin)await admin.end();await source.close();
  }
}
main().catch(error=>{console.error('BOOTSTRAP_TEST_RUNNER_FAILED '+(error.code||error.name));process.exitCode=1;});
