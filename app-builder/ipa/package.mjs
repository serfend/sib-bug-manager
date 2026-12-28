import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// All input paths are relative to the isolated iOS job, both on macOS and in Actions.
export function packageIpa(input, output) {
  const sdk = execFileSync('xcrun', ['--sdk', 'iphoneos', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const source = resolve(input, 'SibTrack.swift')
  const jobs = JSON.parse(readFileSync(join(input, 'clients.json'), 'utf8'))
  for (const { profile, name, ios, serverUrl, version, buildNumber, base } of jobs) {
    const root = resolve(input, profile)
    const bundle = join(root, 'Payload/SibTrack.app')
    const catalog = join(root, 'Assets.xcassets')
    const icon = join(catalog, 'AppIcon.appiconset')
    mkdirSync(bundle, { recursive: true })
    mkdirSync(icon, { recursive: true })
    const info = { version: 1, author: 'xcode' }
    writeFileSync(join(catalog, 'Contents.json'), JSON.stringify({ info }))
    writeFileSync(join(icon, 'Contents.json'), JSON.stringify({
      info, images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
    }))
    copyFileSync(join(input, profile + '.png'), join(icon, 'AppIcon.png'))
    const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
    run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-O', '-parse-as-library', '-target', 'arm64-apple-ios16.0',
      '-sdk', sdk, source, '-o', join(bundle, 'SibTrack'))
    run('xcrun', '--sdk', 'iphoneos', 'actool', catalog, '--compile', bundle,
      '--platform', 'iphoneos', '--target-device', 'iphone', '--target-device', 'ipad',
      '--minimum-deployment-target', '16.0', '--app-icon', 'AppIcon',
      '--output-partial-info-plist', 'icons.plist')
    const plist = join(bundle, 'Info.plist')
    writeFileSync(plist, JSON.stringify({
      CFBundleName: 'SibTrack', CFBundleDisplayName: name, CFBundleExecutable: 'SibTrack',
      CFBundleIdentifier: ios, CFBundleShortVersionString: version, CFBundleVersion: String(buildNumber),
      CFBundlePackageType: 'APPL', CFBundleInfoDictionaryVersion: '6.0',
      CFBundleSupportedPlatforms: ['iPhoneOS'], MinimumOSVersion: '16.0', UIDeviceFamily: [1, 2],
      LSRequiresIPhoneOS: true, UILaunchScreen: {}, SibTrackOrigin: serverUrl,
      NSCameraUsageDescription: '拍照作为缺陷附件', NSPhotoLibraryUsageDescription: '选择图片作为缺陷附件',
    }))
    run('plutil', '-convert', 'xml1', plist)
    run('/usr/libexec/PlistBuddy', '-c', 'Merge icons.plist', plist)
    run('plutil', '-lint', plist)
    run('zip', '-qry', resolve(output, base + '.ipa'), 'Payload')
  }
}
