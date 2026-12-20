/** Shared synthetic Engine preset JPEG for local browser regression servers. */
const generatedFixture=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAsICAoIBwsKCQoNDAsNERwSEQ8PESIZGhQcKSQrKigkJyctMkA3LTA9MCcnOEw5PUNFSElIKzZPVU5GVEBHSEX/2wBDAQwNDREPESESEiFFLicuRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUX/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ2AaK//2Q==","base64")

export function serveGeneratedCoverFixture(req, res, url, allowedKeys) {
  const preset = /^\/api\/engine-media\/cover-v1\/(neutral|[1-9][AB]|1[0-2][AB])\.jpg$/.exec(url.pathname)
  if (!preset || !allowedKeys.includes(preset[1]) || req.method !== 'GET' || url.search ||
      Number(req.headers['content-length'] || 0) > 0 || req.headers.authorization || req.headers.range) return false
  if (!res.destroyed) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' }).end(generatedFixture)
  }
  return true
}
