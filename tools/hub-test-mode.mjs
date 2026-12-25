// SEA prelude. No static dependencies on the normal server or its configuration.
if (process.argv.slice(2).includes('--test-mode')) {
  const { once } = await import('node:events')
  const { mkdirSync, mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const root = mkdtempSync(join(process.cwd(), 'hub-test-'))
  for (const name of ['data', 'audio', 'library', 'staging']) mkdirSync(join(root, name))
  if (process.argv.includes('--test-audio')) {
    const { copyFileSync, readdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const src = join(dirname(process.execPath), 'fixtures')
    const dst = join(root, 'audio', 'yt')
    mkdirSync(dst)
    for (const entry of readdirSync(src, {withFileTypes:true})) {
      if (entry.isFile() && /^video\.[a-f0-9]{22}\.(webm|m4a)(\.json)?$/.test(entry.name)) copyFileSync(join(src, entry.name), join(dst, entry.name))
    }
  }
  process.chdir(root)
  Object.assign(process.env, {
    MANGO_DATA_DIR: join(root, 'data'), MANGO_AUDIO_CACHE: join(root, 'audio'),
    MANGO_LIBRARY: join(root, 'library'), MANGO_STAGING: join(root, 'staging'),
    MANGO_HUB_PORT: '0', HUB_DEBUG: '',
  })
  globalThis.__mangoTestListen = async server => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = server.address().port
    if ([4540, 4533, 8090, 46731].includes(port)) throw Error('Reserved test port')
    process.stdout.write(`MANGO-TEST ${port}\n`)
    await new Promise(resolve => {
      const timeout = setTimeout(resolve, 60000)
      process.stdin.once('end', resolve).once('error', resolve).resume()
      process.stdin.once('close', () => { clearTimeout(timeout); resolve() })
    })
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    process.exit(0)
  }
}
