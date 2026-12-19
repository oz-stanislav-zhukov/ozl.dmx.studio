import { isAbsolute } from 'node:path'
import { createApp } from './app.js'

const directory = process.env.STUDIO_DATA_DIR ?? ''
const port = Number(process.env.STUDIO_PORT ?? 4180)
if (!isAbsolute(directory)) throw Error('STUDIO_DATA_DIR must be an absolute path')

const app = createApp({ directory })
// Loopback only: the outside reaches it through NY27's /api/studio/ route.
app.server.listen(port, '127.0.0.1', () => console.log('Studio accounts on 127.0.0.1:' + port))
const stop = () => { void app.close(); app.server.closeAllConnections() }
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
