# Local relay so ffmpeg/ffprobe can read Hamed's Drive through the Topic Engine's /api/drive/read:
# http://127.0.0.1:8765/<drive id or link-escaped> -> the endpoint, Range passed through (the session's proxy adds the token).
import http.server, socketserver, urllib.request, urllib.parse, shutil, sys
BASE = "https://sugimoto-topic-engine.onrender.com/api/drive/read?id="
class H(http.server.BaseHTTPRequestHandler):
    def _go(self, head=False):
        fid = urllib.parse.unquote(self.path.lstrip("/"))
        req = urllib.request.Request(BASE + urllib.parse.quote(fid, safe=""), method="HEAD" if head else "GET")
        if self.headers.get("Range"):
            req.add_header("Range", self.headers["Range"])
        try:
            r = urllib.request.urlopen(req, timeout=600)
        except urllib.error.HTTPError as e:
            r = e
        self.send_response(r.status if hasattr(r, "status") else r.code)
        for k in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
            if r.headers.get(k):
                self.send_header(k, r.headers[k])
        self.end_headers()
        if not head:
            try:
                shutil.copyfileobj(r, self.wfile, 1 << 20)
            except (BrokenPipeError, ConnectionResetError):
                pass
    def do_GET(self): self._go()
    def do_HEAD(self): self._go(True)
    def log_message(self, *a): pass
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
S(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 8765), H).serve_forever()
