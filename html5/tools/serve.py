#!/usr/bin/env python3
"""本地预览用的 HTTP 服务：与 python3 -m http.server 相同，但每个响应都带 Cache-Control: no-cache。

python3 -m http.server 不发送缓存头，浏览器会按启发式规则直接使用以前缓存的文件
（尤其是 ES 模块、模型和贴图），改了文件以后页面仍可能用旧版本。no-cache 让浏览器每次都向服务器确认；
文件没变时服务器按 If-Modified-Since 回 304，不会重新下载。

用法（在仓库根目录或任意目录）：
    python3 html5/tools/serve.py              # 端口 8000，所有网卡（局域网里的其他电脑也能打开）
    python3 html5/tools/serve.py 8080 --bind 127.0.0.1
默认提供 html5 目录；--directory 可以换成别的目录。
"""
import argparse
import functools
import http.server
import os


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


def main():
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # html5/
    ap = argparse.ArgumentParser(description='带 no-cache 的本地 HTTP 服务')
    ap.add_argument('port', nargs='?', type=int, default=8000)
    ap.add_argument('--bind', default='', help='监听地址，默认所有网卡')
    ap.add_argument('--directory', default=here, help='提供的目录，默认 html5')
    args = ap.parse_args()
    handler = functools.partial(NoCacheHandler, directory=args.directory)
    with http.server.ThreadingHTTPServer((args.bind, args.port), handler) as httpd:
        print(f'正在提供 {args.directory}，端口 {args.port}（Cache-Control: no-cache），Ctrl+C 停止')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
