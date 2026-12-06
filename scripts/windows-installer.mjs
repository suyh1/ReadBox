import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const templates = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis')

// Literal text inside an NSIS double-quoted string.
function literal(value) {
  return value.replaceAll('$', () => '$$').replaceAll('"', () => '$\\"')
}

export async function windowsInstallerInclude(scratch, runtime) {
  const cleanup = []
  async function listDirectory(relative) {
    const entries = await readdir(path.join(runtime, relative), { withFileTypes: true })
    for (const entry of entries) {
      const child = path.join(relative, entry.name)
      const target = '"$INSTDIR\\' + literal(child.replaceAll('/', '\\')) + '"'
      if (entry.isDirectory()) {
        cleanup.push('!insertmacro enterOwnedDirectory ' + target)
        await listDirectory(child)
        // The NSIS packager adds this helper after Electron Packager finishes.
        if (child === 'resources') cleanup.push('!insertmacro removeOwnedFile "$INSTDIR\\resources\\elevate.exe"')
        cleanup.push('RMDir ' + target, '${EndIf}', '${EndIf}')
      } else if (entry.isFile()) {
        cleanup.push('!insertmacro removeOwnedFile ' + target)
      } else {
        throw new Error('安装包中存在未知类型的文件：' + child)
      }
    }
  }
  await listDirectory('')

  // The stock installer calls the *previous* uninstaller, including its in-place
  // fallback. For legacy installations give both paths our file-only remover.
  // Keep electron-builder's app shutdown, elevation, registry and shortcut logic.
  const original = await readFile(path.join(templates, 'include', 'installUtil.nsh'), 'utf8')
  const hook = '  StrCpy $uninstallerFileNameTemp "$PLUGINSDIR\\old-uninstaller.exe"'
  if (original.split(hook).length !== 2) throw new Error('NSIS 升级模板已变化，请检查书库保护逻辑。')
  const upgrade = [
    '  !insertmacro readReg $R1 "$rootKey" "${INSTALL_REGISTRY_KEY}" ReadBoxFileCleanup',
    '  ${If} $R1 != "1"',
    '    File "/oname=$PLUGINSDIR\\readbox-safe-uninstaller.exe" "${UNINSTALLER_OUT_FILE}"',
    '    StrCpy $uninstallerFileName "$PLUGINSDIR\\readbox-safe-uninstaller.exe"',
    '  ${EndIf}',
    hook,
  ].join('\n')
  // customInit switches the compiler's include directory for this one include.
  // Restore it immediately for the other stock templates. Never edit node_modules.
  await writeFile(path.join(scratch, 'installUtil.nsh'), '!cd "' + literal(templates) + '"\n!define READBOX_SAFE_UPGRADE\n' + original.replace(hook, () => upgrade))
  const header = path.join(scratch, 'readbox-installer.nsh')
  await writeFile(header, [
    '!macro customInit',
    '!cd "' + literal(scratch) + '"',
    '!macroend',
    '!macro customInstall',
    '!ifndef READBOX_SAFE_UPGRADE',
    '!error "ReadBox upgrade protection was not compiled"',
    '!endif',
    'WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ReadBoxFileCleanup "1"',
    '!macroend',
    '!macro removeOwnedFile target',
    'ClearErrors',
    'Delete "${target}"',
    'IfFileExists "${target}" 0 +3',
    'SetErrorLevel 2',
    'Quit',
    '!macroend',
    '!macro enterOwnedDirectory target',
    `System::Call 'kernel32::GetFileAttributesW(w "\${target}") i.r0'`,
    '${If} $0 != -1',
    'IntOp $0 $0 & 0x400', // FILE_ATTRIBUTE_REPARSE_POINT
    '${If} $0 = 0',
    '!macroend',
    '!macro customRemoveFiles',
    'SetOutPath "$TEMP"',
    ...cleanup,
    '!insertmacro removeOwnedFile "$INSTDIR\\uninstallerIcon.ico"',
    '!insertmacro removeOwnedFile "$INSTDIR\\${UNINSTALL_FILENAME}"',
    'RMDir "$INSTDIR"', // Only removes an empty directory.
    'ClearErrors',
    '!macroend',
  ].join('\n'))
  return header
}
