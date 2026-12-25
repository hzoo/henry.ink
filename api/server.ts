import { failureForLog } from '@/api/log';
import { serve } from "bun";
import {
  createArchiveRoute,
  articlePageRoute,
  assetProxyRoute,
} from "./archive/routes";
import { capturePool } from "./archive/service";
import { arenaLookupRoute } from "./arena/routes";
import { getCorsHeaders, optionsResponse } from "./cors";
import { marginAnnotationsRoute } from "@/api/annotations/routes";

/**
 * Unified API server combining Archive, Arena, and annotation services
 * Production API server on port 3000
 */
const PORT = parseInt(process.env.API_PORT || '3000');

// A deploy that cannot capture must fail its health check and roll back.
await capturePool.warm();

const server = serve({
  hostname: "127.0.0.1",
  port: PORT,
  // Covers a queued capture, and outlasts the proxy's two-minute keep-alive.
  idleTimeout: 150,
  
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const origin = req.headers.get('Origin') || '';
    const corsHeaders = getCorsHeaders(origin);

    // Handle preflight requests globally
    if (req.method === 'OPTIONS') {
      return optionsResponse(req);
    }

    try {
      // Archive service routes
      if (path === '/api/archive') {
        if (req.method === 'GET') {
          return await createArchiveRoute(req);
        }
      } else if (path === '/api/page') {
        if (req.method === 'GET') {
          return await articlePageRoute(req);
        }
      } else if (path === '/api/asset-proxy') {
        if (req.method === 'GET') {
          return await assetProxyRoute(req);
        }
      }

      else if (path === '/api/annotations/margin') {
        if (req.method === 'GET') {
          return await marginAnnotationsRoute(req);
        }
      }

      else if (path === '/api/arena/lookup') {
        if (req.method === 'GET') return await arenaLookupRoute(req);
      }

      // Health check for unified API
      else if (path === '/api/health') {
        return new Response(
          JSON.stringify({ 
            status: 'healthy',
            services: ['archive', 'arena', 'annotations'],
          }),
          {
            status: 200,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      
      // 404 for unknown routes
      return new Response('Not Found', {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'text/plain' },
      });
      
    } catch (error) {
      console.error('Server error:', failureForLog(error));
      return new Response(
        JSON.stringify({ error: 'Internal server error' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }
  },
});

console.log(`🚀 Unified API server running on http://localhost:${PORT}`);

console.log('\n📦 Available services:');
console.log('  Archive Service:');
console.log('    GET  /api/archive          - Create secure archive of a web page');
console.log('    GET  /api/asset-proxy      - Proxy assets (fonts, images) with security validation');
console.log('  Arena Service:');
console.log('    GET  /api/arena/lookup     - Find public Are.na saves of a URL');
console.log('  Annotation Service:');
console.log('    GET  /api/annotations/margin - Read existing annotations for a URL');
console.log('  General:');
console.log('    GET  /api/health           - Unified API health check');

// Graceful shutdown
function shutdown() {
  console.log('\nShutting down unified API server...');
  void server.stop(true);
  capturePool.close();
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

export { server };
