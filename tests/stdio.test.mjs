import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('stdio inicia sem conta ou compartilhamento', async () => {
  const home = mkdtempSync(join(tmpdir(), 'town-'))
  const mcp = new Client({ name: 'test', version: '1' })
  try {
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [process.env.TEST_CLI || 'dist/cli.js'],
        env: { HOME: home, CODEX_HOME: home },
      }),
    )
    const { tools } = await mcp.listTools()
    assert.equal(tools.length, 14)
    for (const name of ['town_status', 'town_publish', 'town_rank'])
      assert.equal(
        (await mcp.callTool({ name, arguments: name === 'town_rank' ? { metric: 'tokens' } : {} }))
          .isError,
        true,
      )
    const manifest = JSON.parse(readFileSync('server.json'))
    const pkg = JSON.parse(readFileSync('package.json'))
    assert.equal(pkg.mcpName, manifest.name)
    assert.equal(pkg.version, manifest.packages[0].version)
    assert.equal(pkg.name, manifest.packages[0].identifier)
    assert.equal(mcp.getServerVersion().version, pkg.version)
  } finally {
    await mcp.close()
    rmSync(home, { recursive: true, force: true })
  }
})
