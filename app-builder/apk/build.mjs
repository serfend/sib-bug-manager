import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { portableTool, tools } from '../common/tools.mjs'

const root = import.meta.dirname
const signing = join(root, 'signing')

function ensureKey(bin) {
  const settings = join(signing, 'signing.json')
  if (existsSync(settings)) return
  const keystore = join(signing, 'sibtrack.p12')
  if (existsSync(keystore)) throw Error('已存在密钥，请恢复 signing.json。')
  mkdirSync(signing, { recursive: true, mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  const alias = 'sibtrack'
  console.log('首次生成独立 Android 发布密钥，请妥善备份 app-builder/apk/signing 整个目录。')
  execFileSync(join(bin, 'keytool'), [
    '-genkeypair', '-keystore', keystore, '-storetype', 'PKCS12', '-storepass:env', 'SIB_KEY_PASS',
    '-keyalg', 'RSA', '-keysize', '3072', '-alias', alias, '-validity', '10000', '-dname', 'CN=SibTrack',
  ], { stdio: 'inherit', env: { ...process.env, SIB_KEY_PASS: password } })
  writeFileSync(settings, JSON.stringify({ file: 'sibtrack.p12', alias, password }), { mode: 0o600, flag: 'wx' })
}

export function buildApk(stage, clients) {
  const java = portableTool('jdk-17', 'java')
  const home = java ? dirname(dirname(java)) : process.env.JAVA_HOME
  const sdk = [join(tools, 'android-sdk'), process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]
    .find(path => path && existsSync(join(path, 'platforms/android-35/android.jar')))
  if (!home || !sdk)
    throw Error('请设置 JAVA_HOME（JDK 17）和 ANDROID_HOME（Android SDK 35）。')
  const bin = join(home, 'bin')
  const env = { ...process.env, JAVA_HOME: home, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk }
  ensureKey(bin)
  for (const client of clients) {
    const config = resolve(stage, 'android-' + client.profile + '.json')
    writeFileSync(config, JSON.stringify(client))
    execFileSync(join(bin, 'java'), [
      '-classpath', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain',
      '-PsibConfig=' + config, ':app:assembleRelease',
    ], { cwd: root, stdio: 'inherit', env })
    copyFileSync(join(root, 'app/build/outputs/apk/release/app-release.apk'), join(stage, client.base + '.apk'))
  }
}
