'use strict';
// Diagnóstico y respaldo; este script no tiene ninguna operación DELETE/UPDATE/INSERT.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const dotenv = require('dotenv');
const { Sequelize } = require('sequelize');
const cleanup = require('../authorization/orphanCleanup.cjs');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
function privateDirectory(target) {
  const resolved = path.resolve(target);
  const workspace = fs.realpathSync(path.resolve(process.cwd(),'..'));
  assert.ok(!resolved.toLowerCase().startsWith(workspace.toLowerCase() + path.sep), 'El respaldo debe quedar fuera del workspace');
  assert.ok(!fs.existsSync(resolved), 'No sobrescribir respaldos existentes');
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  assert.ok(!fs.realpathSync(resolved).toLowerCase().startsWith(workspace.toLowerCase() + path.sep));
  if (process.platform === 'win32') {
    const sid = execFileSync('powershell.exe',['-NoProfile','-Command','[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
    assert.match(sid,/^S-1-5-[0-9-]+$/);
    execFileSync('icacls.exe',[resolved,'/inheritance:r','/grant:r','*' + sid + ':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],{stdio:'pipe'});
    const encoded = Buffer.from('$acl = Get-Acl -LiteralPath ' + "'" + resolved.replaceAll("'","''") + "'; $acl.Access | ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value }",'utf16le').toString('base64');
    const access = execFileSync('powershell.exe',['-NoProfile','-EncodedCommand',encoded],{encoding:'utf8'}).trim().split(/\r?\n/);
    assert.ok(access.length >= 2 && access.every((entry) => [sid,'S-1-5-18'].includes(entry)), 'ACL no privada');
  } else { fs.chmodSync(resolved,0o700); assert.equal(fs.statSync(resolved).mode & 0o077,0); }
  return resolved;
}
async function main() {
  const mode = process.argv[2];
  assert.ok(['--diagnose-readonly','--prepare-readonly','--verify-readonly'].includes(mode));
  const reference = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const bytes = fs.readFileSync('.env');
  assert.equal(sha(bytes), reference.environmentDigest, 'Configuración distinta del destino verificado');
  const env = dotenv.parse(bytes); // No aceptar sustitución DB_* del proceso.
  const db = new Sequelize(env.DB_NAME,env.DB_USER,env.DB_PASS,{host:env.DB_HOST,port:Number(env.DB_PORT || 3306),dialect:'mysql',logging:false});
  db.addHook('afterConnect',(connection) => new Promise((resolve,reject) => connection.query('SET SESSION TRANSACTION READ ONLY',(error) => error ? reject(error) : resolve())));
  try {
    assert.deepEqual(await cleanup.identity(db.getQueryInterface()),reference.identity);
    const result = await db.transaction({readOnly:true,isolationLevel:'REPEATABLE READ'},async (transaction) => {
      const state = await cleanup.inspect(db.getQueryInterface(),transaction);
      const snapshot = await cleanup.snapshot(db.getQueryInterface(),transaction);
      const [metadata] = await db.query('SELECT name FROM SequelizeMeta ORDER BY name',{transaction});
      const migrationFiles = fs.readdirSync('src/migrations').filter((name)=>name.endsWith('.cjs'));
      const summary = {verifiedDevelopment:true,metadata:metadata.length,pendingMigrations:migrationFiles.filter((name)=>!metadata.some((row)=>row.name===name)),tables:Object.keys(snapshot).length,counts:state.report.counts,
        orphanUR:state.report.orphanUR,orphanRP:state.report.orphanRP,orphanCI:state.report.orphanCI,
        anomalies:Object.fromEntries(['nullUR','nullRP','nullCI','duplicateUR','duplicateRP','duplicateCI','invalidScopes','softUR','softRP','softCI','missingOwners','otherNonEngineers'].map((key) => [key,state.report[key].length])),
        ownersWithoutCliente:state.report.ownersWithoutCliente.length,administratorsWithoutEngineer:state.report.administratorsWithoutEngineer.length};
      if (mode === '--diagnose-readonly') {
        if (process.argv.includes('--maintenance-status')) {
          const [[server]] = await db.query('SELECT @@event_scheduler AS event_scheduler, @@bind_address AS bind_address',{transaction});
          const [events] = await db.query('SELECT STATUS FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE()',{transaction});
          const [sessions] = await db.query("SELECT ID, COMMAND, DB FROM information_schema.PROCESSLIST WHERE ID<>CONNECTION_ID() AND USER<>'event_scheduler'",{transaction});
          const [transactions] = await db.query('SELECT trx_mysql_thread_id FROM information_schema.INNODB_TRX WHERE trx_mysql_thread_id<>CONNECTION_ID()',{transaction});
          summary.maintenance = {server,enabledEvents:events.filter((event)=>event.STATUS==='ENABLED').length,otherSessions:sessions,otherTransactions:transactions.length};
        }
        if (process.argv.includes('--physical-schema')) {
          const where = "TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('users','roles','permissions','user_roles','role_permissions','clientes','cliente_ingenieros')";
          summary.physical = {
            columns: await cleanup.rows(db.getQueryInterface(),'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME FROM information_schema.COLUMNS WHERE '+where+' ORDER BY TABLE_NAME, ORDINAL_POSITION',transaction),
            indexes: await cleanup.rows(db.getQueryInterface(),'SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME FROM information_schema.STATISTICS WHERE '+where+' ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX',transaction),
            foreignKeys: await cleanup.rows(db.getQueryInterface(),'SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE '+where+' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION',transaction),
          };
        }
        return summary;
      }
      if (mode === '--verify-readonly') {
        const packet = JSON.parse(fs.readFileSync(path.join(process.argv[4],'records.json'),'utf8'));
        const checksum = fs.readFileSync(path.join(process.argv[4],'records.sha256'),'utf8').trim();
        cleanup.validatePacket(packet,checksum);
        assert.deepEqual(packet.snapshot,snapshot,'Los datos o el esquema cambiaron desde el respaldo');
        return {...summary,originalDatabaseUnchanged:true};
      }
      const {packet} = await cleanup.buildPacket(db.getQueryInterface(),transaction);
      const directory = privateDirectory(process.argv[4]);
      fs.writeFileSync(path.join(directory,'records.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx',mode:0o600});
      fs.writeFileSync(path.join(directory,'records.sha256'),cleanup.digest(packet)+'\n',{flag:'wx',mode:0o600});
      fs.writeFileSync(path.join(directory,'target-reference.json'),JSON.stringify({identity:reference.identity,environmentDigest:reference.environmentDigest},null,2)+'\n',{flag:'wx',mode:0o600});
      const reread = JSON.parse(fs.readFileSync(path.join(directory,'records.json'),'utf8'));
      cleanup.validatePacket(reread,fs.readFileSync(path.join(directory,'records.sha256'),'utf8').trim());
      assert.deepEqual(reread,packet);
      return {...summary,backupVerified:true,backupRecords:packet.records.length,backupDirectory:directory,planDigest:cleanup.digest(cleanup.plan)};
    });
    console.log(JSON.stringify(result));
  } finally {await db.close();}
}
main().catch((error) => {console.error('ORPHAN_PREPARATION_FAILED ' + (error.code || error.name));process.exitCode=1;});

