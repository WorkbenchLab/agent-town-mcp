import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

function marker(file: string) {
  try {
    const stat = lstatSync(file)
    return stat.isFile() && stat.size < 65536 ? readFileSync(file, 'utf8').trim() : ''
  } catch {
    return ''
  }
}

function github(name: string) {
  const match = name.match(/^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)
  return match ? 'github:' + match[1].toLowerCase() : ''
}

function origin(root: string) {
  const config = marker(join(root, '.git', 'config'))
  const section = config.split(/^\s*\[remote "origin"\]/im)[1]?.split(/^\s*\[/m)[0]
  const url = section?.match(/^\s*url\s*=\s*(\S+)/im)?.[1]
  const name = url?.match(/(?:^|[@/])github\.com[:/]([\w.-]+\/[\w.-]+)\/?$/i)?.[1]
  return name ? github(name) : ''
}

// Usa o diretório comum do Git para juntar worktrees sem executar comandos do histórico.
export function repositoryLocator() {
  const cache = new Map<string, string>()
  function locate(path: string): string {
    const known = cache.get(path)
    if (known !== undefined) return known
    let root = ''
    const git = join(path, '.git')
    if (existsSync(git)) {
      root = realpathSync(path)
      const link = marker(git).match(/^gitdir: (.+)$/)
      if (link) {
        const dir = resolve(path, link[1])
        const common = marker(join(dir, 'commondir'))
        if (common && basename(resolve(dir, common)) === '.git')
          root = dirname(resolve(dir, common))
      }
      const remote = origin(root)
      if (
        root.startsWith('/opt/homebrew') ||
        root.startsWith('/usr/local/Homebrew') ||
        root === join(homedir(), '.nvm') ||
        remote.startsWith('github:homebrew/') ||
        remote === 'github:nvm-sh/nvm'
      )
        root = ''
      else if (remote) root = remote
    } else if (dirname(path) !== path) root = locate(dirname(path))
    cache.set(path, root)
    return root
  }
  return locate
}

type Item = {
  type: string
  cwd?: string
  command?: string | string[]
  status?: string
  changes?: Record<string, unknown>
}
function localPath(path: string) {
  return path.startsWith('file:') ? fileURLToPath(path) : path
}

// Interpretação estática limitada a caminhos literais e variáveis locais simples.
// Ignora corpos de heredoc, prompts, argumentos de código e saídas de ferramentas.
export function repositories(
  item: Item,
  cwd: string,
  locate: ReturnType<typeof repositoryLocator>,
) {
  const roots = new Set<string>()
  let here = localPath(item.cwd || cwd)
  if (!here.startsWith('/')) return roots
  const add = (path: string) => {
    const root = locate(path)
    if (root) roots.add(root)
  }
  if (item.type === 'FileChange' || item.type === 'PatchApply') {
    for (const file of Object.keys(item.changes ?? {})) add(resolve(here, localPath(file)))
    return roots
  }
  if (item.type !== 'CommandExecution' || item.status === 'declined') return roots
  const cmd = item.command
  if (!cmd) return roots
  const shell =
    typeof cmd === 'string'
      ? cmd
      : cmd.length === 3 && cmd[1].endsWith('c')
        ? cmd[2]
        : cmd.join(' ')
  const vars = new Map([['HOME', homedir()]])
  function expand(word: string) {
    const value = word
      .replace(/^~(?=\/|$)/, homedir())
      .replace(/\$\{?(\w+)\}?/g, (raw, key) => (key === 'PWD' ? here : (vars.get(key) ?? raw)))
    return /[$`\n\0]|:\/\//.test(value) ? '' : value
  }
  let end = ''
  for (const line of shell.split('\n')) {
    if (end) {
      if (line.trim() === end) end = ''
      continue
    }
    end = line.match(/<<-?\s*['"]?(\w+)/)?.[1] ?? ''
    if (line.trimStart().startsWith('#')) continue
    const words = line.match(/(?:[^\s"';&|]+|"[^"]*"|'[^']*')+|[;&|]+/g) ?? []
    let args: string[] = []
    for (const word of [...words, ';']) {
      if (!/^[;&|]/.test(word)) {
        args.push(word.replace(/['"]/g, ''))
        continue
      }
      const list = args
      args = []
      if (list[0] === 'export') list.shift()
      while (list.length && /^\w+=/.test(list[0])) {
        const [key, ...value] = list.shift()!.split('=')
        const literal = expand(value.join('='))
        if (literal) vars.set(key, literal)
      }
      if (
        !list.length ||
        ['echo', 'printf', 'sleep', 'date', 'pwd', 'true', 'false'].includes(list[0])
      )
        continue
      if (list[0] === 'cd' || list[0] === 'pushd') {
        const path = expand(list[list[1] === '--' ? 2 : 1] ?? '')
        here = path && (here || path.startsWith('/')) ? resolve(here, path) : ''
        continue
      }
      if (!here) continue

      let explicit = false
      for (let i = 1; i < list.length; i++) {
        if (['-c', '-e', '--eval'].includes(list[i])) {
          i++
          continue
        }
        const arg = expand(list[i])
        if (!arg || arg.startsWith('-') || arg.length > 1024) continue
        if (list[0] === 'gh') {
          const slug =
            arg.match(/^\/?repos\/([\w.-]+\/[\w.-]+)(?:\/|$)/)?.[1] ??
            (['-R', '--repo'].includes(list[i - 1]) ? arg : '')
          const remote = github(slug)
          if (remote) {
            roots.add(remote)
            explicit = true
            continue
          }
        }
        if (arg.includes('/') || list[i - 1] === '-C' || list[i - 1] === '--prefix') {
          const root = locate(resolve(here, arg))
          if (root) {
            roots.add(root)
            explicit = true
          }
        }
      }
      if (!explicit) add(here)
    }
  }
  return roots
}
