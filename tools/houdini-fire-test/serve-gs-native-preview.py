"""Local-only preview server, serving packaged code and explicit existing assets."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote

ROOT=Path('D:/interiorgs_data/houdini-gs').resolve()
WEB=ROOT/'gs-native-teacher-v1/web'
REPO=Path(__file__).resolve().parents[2]

class Handler(SimpleHTTPRequestHandler):
    def translate_path(self,path):
        url=unquote(urlsplit(path).path)
        if url=='/gs/local/houdini-office.sog':return 'D:/interiorgs_data/office_01/scene_yup.sog'
        if url=='/houdini-proxy.glb':return str(REPO/'tmp/gs-mesh-validation/office_01/room_mesh.glb')
        if url.startswith('/houdini-assets/'):
            target=(ROOT/url[len('/houdini-assets/'):]).resolve()
            if not target.is_relative_to(ROOT) or target.suffix not in ['.json','.bin','.png','.html','.mp4']:return str(WEB/'missing')
            return str(target)
        target=(WEB/url.lstrip('/')).resolve()
        return str(target) if target.is_relative_to(WEB) else str(WEB/'missing')
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        super().end_headers()

if __name__=='__main__':
    print('GS preview http://127.0.0.1:8196/index.html?source=gs-native',flush=True)
    ThreadingHTTPServer(('127.0.0.1',8196),Handler).serve_forever()
