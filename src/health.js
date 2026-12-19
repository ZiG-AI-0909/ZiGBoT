const http = require('node:http');

/**
 * Liveness on every path (unchanged: "ZiGBoT is alive", 200), plus
 * GET /health: a small JSON liveness reply (no database work, no internal
 * data) used by the keep-alive cron and the GitHub Actions workflow, and
 * GET /healthz: a readiness report from getStatus() as JSON, 200 when the
 * Discord connection is ready, 503 otherwise. Booleans, counts and
 * provider names only; never ids, tokens or configuration values.
 */
function startHealthServer(port = process.env.PORT || 3000, { getStatus = null } = {}) {
    const server = http.createServer((req, res) => {
        const pathname = String(req.url || '').split('?')[0];
        if (req.method === 'GET' && pathname === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({
                success: true,
                service: 'ZigBot',
                status: 'healthy',
                timestamp: new Date().toISOString(),
                uptime: Math.round(process.uptime())
            }));
            return;
        }
        if (getStatus && req.method === 'GET' && pathname === '/healthz') {
            let status;
            try {
                status = getStatus();
            } catch (error) {
                status = { ok: false, error: 'status unavailable' };
            }
            const ok = Boolean(status?.ok);
            res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ...status, ok }));
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ZiGBoT is alive');
    });
    // Listen on all network interfaces, so Render can reach the port.
    server.listen(port, '0.0.0.0', () => console.log(`Health server listening on 0.0.0.0:${server.address()?.port ?? port}`));
    return server;
}

module.exports = { startHealthServer };
