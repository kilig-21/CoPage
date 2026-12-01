import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { runRecoveryCheck } from './production-recovery-smoke.mjs'
import { runProxyCheck } from './production-proxy-smoke.mjs'
import { runDocumentRenamePermissionCheck } from './document-rename-permission-check.mjs'
import { runDocumentEditPermissionCheck } from './document-edit-permission-smoke.mjs'
import { assertResourceConfig, compactResources, runResourcesCheck } from './resources-check.mjs'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const secret = () => randomBytes(32).toString('hex')
const settings = {
  PROD_MYSQL_ROOT_PASSWORD: secret(),
  PROD_MYSQL_PASSWORD: secret(),
  PROD_REDIS_PASSWORD: secret(),
  PROD_RABBITMQ_PASSWORD: secret(),
  PROD_MINIO_ROOT_USER: 'qa-' + randomBytes(8).toString('hex'),
  PROD_MINIO_ROOT_PASSWORD: secret(),
  PROD_JWT_SECRET: secret(),
  PROD_FRONTEND_ORIGIN: 'https://frontend.example.invalid',
  PROD_MINIO_PUBLIC_ENDPOINT: 'https://images.example.invalid',
  PROD_BACKEND_PORT: '18080',
  PROD_MINIO_PORT: '19000',
}
const env = { ...process.env, ...settings }
delete env.COMPOSE_PROJECT_NAME
const base = ['compose', '--env-file', '.env.production.example', '-f', 'compose.production.yml']

function docker(args, { input, customEnv = env, allowFailure = false, binary = false } = {}) {
  const result = spawnSync('docker', args, { cwd, env: customEnv, input, encoding: binary ? undefined : 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  // Compose config 的 stdout 可能包含随机测试凭据，不把它写入日志。
  if (!allowFailure && result.status !== 0) {
    throw new Error(`Docker ${args[0]} 执行失败（退出码 ${result.status}）：${result.stderr}`)
  }
  return result
}

const config = JSON.parse(docker([...base, 'config', '--format', 'json']).stdout)
assertResourceConfig(config)
assertResourceConfig(JSON.parse(docker(['compose', '--env-file', '.env.example', '--profile', 'app',
  'config', '--format', 'json']).stdout))
assert.equal(config.name, 'copage-production')
assert.equal(config.services.backend.environment.SPRING_PROFILES_ACTIVE, 'prod')
assert.equal(config.services.backend.environment.COPAGE_CONFIG_MODE, 'private-compose')
assert.equal(config.services.backend.environment.MYSQL_USER, 'copage')
assert.notEqual(config.services.mysql.environment.MYSQL_PASSWORD, config.services.mysql.environment.MYSQL_ROOT_PASSWORD)
assert.equal(config.services.backend.environment.REDIS_PASSWORD, config.services.redis.environment.REDIS_PASSWORD)
for (const [name, service] of Object.entries(config.services)) {
  for (const port of service.ports ?? []) {
    assert.ok(['backend', 'minio'].includes(name), `${name} 不应发布内部端口`)
    assert.equal(port.host_ip, '127.0.0.1', `${name} 必须只绑定回环地址`)
  }
}
assert.equal(config.services.backend.ports.length, 1)
assert.equal(config.services.minio.ports.length, 1)
const sqlMounts = config.services.mysql.volumes.filter(v => v.target.startsWith('/docker-entrypoint-initdb.d/'))
assert.equal(sqlMounts.length, 1)
assert.ok(sqlMounts[0].source.endsWith('V1__baseline.sql'))
for (const key of Object.keys(settings).filter(key => !key.endsWith('_PORT'))) {
  const missing = docker([...base, 'config', '--quiet'], { customEnv: { ...env, [key]: '' }, allowFailure: true })
  assert.notEqual(missing.status, 0, `缺少 ${key} 时配置必须拒绝运行`)
}
console.log('PASS: 生产凭据必填、prod profile、非 root 数据库账号、回环端口、独立无演示账号的建表挂载')

const recoverySmoke = process.argv.includes('--recovery-smoke')
const proxySmoke = process.argv.includes('--proxy-smoke')
const expirySmoke = process.argv.includes('--session-expiry-smoke')
const renamePermissionSmoke = process.argv.includes('--rename-permission-smoke')
const editPermissionSmoke = process.argv.includes('--edit-permission-smoke')
const historyRestoreSmoke = process.argv.includes('--history-restore-smoke')
const historyRecoverySmoke = process.argv.includes('--history-recovery-smoke')
const retentionMaintenanceSmoke = process.argv.includes('--retention-maintenance-smoke')
const searchRepairSmoke = process.argv.includes('--search-repair-smoke')
const authLimitSmoke = process.argv.includes('--auth-limit-smoke')
const healthProbeSmoke = process.argv.includes('--health-probe-smoke')
const resourcesSmoke = process.argv.includes('--resources-smoke')
const configGuardSmoke = process.argv.includes('--config-guard-smoke')
const sessionRevocationSmoke = process.argv.includes('--session-revocation-smoke')
const privateImageSmoke = process.argv.includes('--private-image-smoke')
const redisRetentionSmoke = process.argv.includes('--redis-retention-smoke')
const frontendErrorSmoke = process.argv.includes('--frontend-error-smoke')
const browserSmoke = process.argv.includes('--browser-smoke')
const fullSmoke = process.argv.includes('--full-smoke') || recoverySmoke || proxySmoke || expirySmoke || renamePermissionSmoke || editPermissionSmoke || historyRestoreSmoke || historyRecoverySmoke || retentionMaintenanceSmoke || searchRepairSmoke || authLimitSmoke || healthProbeSmoke || resourcesSmoke || configGuardSmoke || sessionRevocationSmoke || privateImageSmoke || redisRetentionSmoke || frontendErrorSmoke || browserSmoke
const runtimeImages = process.argv.filter(value => value.startsWith('--runtime-image='))
assert.ok(runtimeImages.length <= 1, '预构建运行时镜像只能指定一次')
const runtimeImage = runtimeImages[0]?.slice('--runtime-image='.length)
let runtimeDirectory, runtimeOverride
if (runtimeImages.length) {
  assert.ok(runtimeImage, '预构建运行时镜像标签不能为空')
  assert.ok(fullSmoke, '指定运行时镜像必须执行完整验收')
  assert.match(runtimeImage, /^copage-backend:[a-z0-9][a-z0-9.-]*$/, '只接受显式本地CoPage镜像标签')
  const image = JSON.parse(docker(['image', 'inspect', runtimeImage]).stdout)[0]
  assert.equal(image.Config.User, 'app', '预构建运行时须非root')
  runtimeDirectory = mkdtempSync(join(tmpdir(), 'copage-runtime-config-'))
  runtimeOverride = join(runtimeDirectory, 'compose.yml')
  writeFileSync(runtimeOverride, `services:\n  backend:\n    image: ${runtimeImage}\n`, { mode: 0o600 })
  base.push('-f', runtimeOverride)
  console.log(`运行时镜像显式验收：${image.Id}；不代表默认Dockerfile源码构建通过`)
}
if (process.argv.includes('--smoke') || fullSmoke) {
  // 随机项目名只属于本次验收，不触及开发或实际生产项目的数据卷。
  const project = 'copage-prod-qa-' + randomBytes(6).toString('hex')
  const browser = browserSmoke ? await (await import('../frontend/scripts/isolate-browser-smoke.mjs')).isolateBrowserSmoke() : null
  let browserBackendOverride
  if (browser) {
    browserBackendOverride = join(browser.directory, 'local-backend.yml')
    writeFileSync(browserBackendOverride, `services:\n  backend:\n    environment:\n      COPAGE_CONFIG_MODE: local\n      SPRING_PROFILES_ACTIVE: default\n`)
    base.push('-f', browserBackendOverride)
  }
  const qa = [...base, '-p', project]
  // 动态分配回环端口，防止覆盖已有本机服务。
  const qaEnv = { ...env, PROD_BACKEND_PORT: '0', PROD_MINIO_PORT: '0' }
  if (browser) Object.assign(qaEnv, {
    PROD_FRONTEND_ORIGIN: browser.origin,
    PROD_MINIO_PUBLIC_ENDPOINT: 'http://127.0.0.1:1',
    // 浏览器用例各自注册合成账号，共用一个来源，会超过默认的每 IP 额度。
    AUTH_REGISTER_IP_LIMIT: '100',
  })
  if (privateImageSmoke) qaEnv.IMAGE_UPLOAD_COUNT_LIMIT = '2'
  if (redisRetentionSmoke) qaEnv.DOCUMENT_CACHE_TTL_SECONDS = '12'
  if (frontendErrorSmoke) qaEnv.FRONTEND_ERROR_REPORT_LIMIT_PER_MINUTE = '2'
  if (resourcesSmoke && process.argv.includes('--compact-resources')) Object.assign(qaEnv, compactResources)
  if (authLimitSmoke) Object.assign(qaEnv, {
    AUTH_FAILURE_ATTEMPTS: '3', AUTH_LOCK_SECONDS: '3', AUTH_REGISTER_ACCOUNT_IP_LIMIT: '2',
    AUTH_REGISTER_IP_LIMIT: '8', AUTH_LIMIT_TRUSTED_PROXIES: '',
  })
  const qaDocker = (args, { customEnv = qaEnv, ...options } = {}) => docker([...qa, ...args], { ...options, customEnv })
  const sql = (statement, root = false, allowFailure = false) => qaDocker([
    'exec', '-T', 'mysql', 'sh', '-ec',
    root
      ? 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --default-character-set=utf8mb4 -uroot -N -D collab_doc'
      : 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -h127.0.0.1 -u"$MYSQL_USER" -N -D collab_doc',
  ], { input: statement, allowFailure })
  try {
    if (fullSmoke) {
      if (!runtimeImage) qaDocker(['build', 'backend'])
      if (browser) {
        const buildStorage = process.argv.includes('--browser-storage-from-source')
        const missingStorageImage = ['minio', 'minio-init'].some(service =>
          docker(['image', 'inspect', config.services[service].image], { allowFailure: true }).status !== 0)
        if (buildStorage || (missingStorageImage && qaDocker(['pull', 'minio', 'minio-init'], { allowFailure: true }).status !== 0)) {
          console.log('Building the pinned upstream MinIO and mc revisions for this browser project')
          const server = 'copage-browser-minio:07c3a429'
          const client = 'copage-browser-mc:7394ce0d'
          docker(['build', '-f', 'scripts/browser-storage.Dockerfile', '--target', 'server', '-t', server, 'scripts'])
          docker(['build', '-f', 'scripts/browser-storage.Dockerfile', '--target', 'client', '-t', client, 'scripts'])
          appendFileSync(browserBackendOverride, `  minio:\n    image: ${server}\n  minio-init:\n    image: ${client}\n`)
        }
      }
      qaDocker(['up', '-d', '--no-build', '--wait', '--wait-timeout', '150', '--scale', 'backend=2'])
    } else {
      qaDocker(['up', '-d', '--wait', '--wait-timeout', '90', 'mysql', 'redis'])
    }
    const initial = sql('SELECT COUNT(*) FROM user; SELECT CURRENT_USER(); SHOW TABLES;').stdout.trim().split(/\r?\n/)
    assert.equal(initial[0], '0', '生产初始化不得创建演示账号')
    assert.ok(initial[1].startsWith('copage@'), '应用必须使用独立数据库账号')
    for (const table of ['user', 'document', 'doc_operation', 'doc_operation_receipt', 'doc_snapshot', 'doc_collaborator', 'doc_history_boundary', 'doc_named_version',
      'copage_group', 'group_member', 'group_invitation', 'copage_project', 'project_document', 'personal_template_owner', 'personal_template', 'doc_creation_receipt', 'project_creation_receipt', 'group_creation_receipt']) {
      assert.ok(initial.slice(2).includes(table), `缺少表 ${table}`)
    }
    assert.notEqual(sql('SELECT * FROM mysql.user;', false, true).status, 0, '应用账号不应读取系统账号表')
    const redisNoAuth = qaDocker(['exec', '-T', 'redis', 'redis-cli', 'ping']).stdout
    assert.ok(redisNoAuth.includes('NOAUTH'), 'Redis 无凭据请求必须拒绝')
    const redisAuth = qaDocker(['exec', '-T', 'redis', 'sh', '-ec', 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli ping']).stdout.trim()
    assert.equal(redisAuth, 'PONG')
    assert.equal(initial.slice(2).filter(table => table !== 'flyway_schema_history').length, fullSmoke ? 21 : 18)
    if (fullSmoke) {
      for (const table of ['image_asset', 'document_image_asset', 'template_image_asset']) {
        assert.ok(initial.slice(2).includes(table), '缺少图片存储表 ' + table)
      }
    }
    console.log('PASS: 全新 MySQL 无演示账号、业务表齐全、数据库权限隔离、Redis 认证')
    if (fullSmoke) {
      const ports = [1, 2].map(index => {
        const address = qaDocker(['port', '--index', String(index), 'backend', '8080']).stdout.trim()
        assert.match(address, /^127\.0\.0\.1:\d+$/)
        return Number(address.split(':')[1])
      })
      assert.notEqual(ports[0], ports[1])
      for (const port of ports) {
        const deadline = Date.now() + 60_000
        let ready = false
        while (Date.now() < deadline) {
          try {
            const response = await fetch(`http://127.0.0.1:${port}/actuator/health/readiness`, { signal: AbortSignal.timeout(8000) })
            assert.equal(response.status, 200)
            assert.deepEqual(await response.json(), { status: 'UP' })
            ready = true
            break
          } catch {
            await new Promise(resolve => setTimeout(resolve, 500))
          }
        }
        assert.ok(ready, 'prod 后端未在期限内就绪')
      }
      assert.deepEqual(
        sql('SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank;').stdout.trim().split(/\r?\n/),
        ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
      )
      const username = 'qa' + randomBytes(6).toString('hex')
      const password = secret()
      const registration = await fetch(`http://127.0.0.1:${ports[0]}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, nickname: '临时部署验收账号' }),
        signal: AbortSignal.timeout(5000),
      })
      assert.equal(registration.status, 200)
      assert.equal((await registration.json()).code, 0)
      if (editPermissionSmoke) {
        await runDocumentEditPermissionCheck({ docker, source: qaDocker, sql, ports, cwd, env: qaEnv })
      }
      const smoke = spawnSync(process.execPath, ['scripts/collab-smoke.mjs'], {
        cwd, encoding: 'utf8', timeout: 120_000,
        env: { ...process.env, COPAGE_SMOKE_PORT_A: String(ports[0]), COPAGE_SMOKE_PORT_B: String(ports[1]),
          COPAGE_SMOKE_USER: username, COPAGE_SMOKE_PASSWORD: password },
      })
      assert.equal(smoke.status, 0, smoke.stderr)
      console.log(smoke.stdout.trim())
      assert.equal(sql("SELECT COUNT(*) FROM user WHERE username IN ('testA','testB');").stdout.trim(), '0')
      console.log(`PASS: 两个 ${browser ? '本地隔离' : 'prod'} 后端均就绪，独立注册账号跨实例协同通过，未创建演示账号`)
      if (renamePermissionSmoke) {
        await runDocumentRenamePermissionCheck({ docker, source: qaDocker, sql, ports, username, password, cwd, env: qaEnv })
      }
      if (historyRestoreSmoke) {
        const { runHistoryRestoreCollaborationCheck } = await import('./history-restore-collaboration-check.mjs')
        await runHistoryRestoreCollaborationCheck({ docker, source: qaDocker, sql, ports, username, password })
      }
      if (historyRecoverySmoke) {
        const history = spawnSync(process.execPath, ['scripts/history-recovery-smoke.mjs'], {
          cwd, encoding: 'utf8', timeout: 240_000,
          env: { ...process.env, COPAGE_HISTORY_ORIGIN: `http://127.0.0.1:${ports[0]}`,
            COPAGE_HISTORY_USER: username, COPAGE_HISTORY_PASSWORD: password },
        })
        if (history.error) throw history.error
        assert.equal(history.status, 0, history.stderr)
        console.log(history.stdout.trim())
      }
      if (retentionMaintenanceSmoke) {
        const { runRetentionMaintenanceCheck } = await import('./retention-maintenance-check.mjs')
        await runRetentionMaintenanceCheck({ sql, origin: `http://127.0.0.1:${ports[0]}`, username, password })
      }
      if (searchRepairSmoke) {
        const { runSearchRepairCheck } = await import('./search-repair-check.mjs')
        await runSearchRepairCheck({ source: qaDocker, sql, username })
      }
      if (authLimitSmoke) {
        const { runAuthLimitCheck } = await import('./auth-limit-check.mjs')
        await runAuthLimitCheck({ ports, username, password })
      }
      if (healthProbeSmoke) {
        const { runHealthProbeCheck } = await import('./health-probe-check.mjs')
        await runHealthProbeCheck({ docker, source: qaDocker, ports })
      }
      if (resourcesSmoke) runResourcesCheck({ docker, source: qaDocker })
      if (expirySmoke) {
        const expiry = spawnSync(process.execPath, ['scripts/session-expiry-smoke.mjs'], {
          cwd, encoding: 'utf8', timeout: 120_000,
          env: { ...process.env, COPAGE_SMOKE_PORT_A: String(ports[0]), COPAGE_SMOKE_PORT_B: String(ports[1]),
            COPAGE_SMOKE_JWT_SECRET: qaEnv.PROD_JWT_SECRET },
        })
        assert.equal(expiry.status, 0, expiry.stderr)
        console.log(expiry.stdout.trim())
      }
      if (proxySmoke) {
        await runProxyCheck({ docker, source: qaDocker, username, password, reportOnly: true })
        await runProxyCheck({ docker, source: qaDocker, username, password })
      }
      if (recoverySmoke) {
        await runRecoveryCheck({ docker, base, env: qaEnv, source: qaDocker, sql, port: ports[0], peerPort: ports[1], username, password })
      }
      if (configGuardSmoke) {
        const { runProductionConfigGuardCheck } = await import('./production-config-guard-smoke.mjs')
        await runProductionConfigGuardCheck({ source: qaDocker, env: qaEnv, port: ports[0], username, password })
      }
      if (sessionRevocationSmoke) {
        const { runSessionRevocationCheck } = await import('./session-revocation-smoke.mjs')
        await runSessionRevocationCheck({ ports, username, password, source: qaDocker })
      }
      if (privateImageSmoke) {
        const { runPrivateImageCheck } = await import('./private-image-smoke.mjs')
        await runPrivateImageCheck({ ports, username, password })
      }
      if (redisRetentionSmoke) {
        const { runRedisRetentionCheck } = await import('./redis-retention-smoke.mjs')
        await runRedisRetentionCheck({ ports, username, password, source: qaDocker, sql })
      }
      if (frontendErrorSmoke) {
        const { runFrontendErrorCheck } = await import('./frontend-error-smoke.mjs')
        await runFrontendErrorCheck({ ports, source: qaDocker, env: qaEnv })
      }
      if (browser) await browser.run({ backendPort: ports[0], secondaryPort: ports[1], project })
    } else {
      // 在临时库单独应用开发种子，核对拆分后本地演示仍可初始化。
      sql(readFileSync(new URL('../backend/src/main/resources/db/demo-users.sql', import.meta.url), 'utf8'), true)
      const seeded = sql('SELECT username,HEX(nickname) FROM user ORDER BY username;').stdout.trim().split(/\r?\n/)
      assert.deepEqual(seeded, ['testA\tE6B58BE8AF95E794A8E688B72041', 'testB\tE6B58BE8AF95E794A8E688B72042'])
      console.log('PASS: 开发种子账号及昵称正确')
    }
  } catch (error) {
    // 先保留本次隔离测试的诊断，再清理临时栈；日志不直接打印，避免泄露合成凭据。
    const diagnostics = mkdtempSync(join(tmpdir(), 'copage-production-failure-'))
    const logs = qaDocker(['logs', '--no-color', 'backend'], { allowFailure: true })
    writeFileSync(join(diagnostics, 'backend.log'), logs.stdout + logs.stderr, { mode: 0o600 })
    console.error(`隔离验收失败的后端诊断已保留：${diagnostics}`)
    throw error
  } finally {
    try {
      const ids = qaDocker(['ps', '-aq']).stdout.trim().split(/\s+/).filter(Boolean)
      for (const id of ids) {
        const label = docker(['inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', id]).stdout.trim()
        assert.equal(label, project, '清理前必须确认测试容器项目归属')
      }
      qaDocker(['down', '--volumes', '--remove-orphans'])
      console.log('临时验收容器、网络和数据卷已清理')
    } finally {
      if (runtimeOverride) { unlinkSync(runtimeOverride); rmdirSync(runtimeDirectory) }
      if (browser) await browser.close()
    }
  }
}
