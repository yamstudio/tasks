#!/usr/bin/env python3
"""A fake Microsoft sign-in service and Graph To Do API for tests/export.test.zsh.

Everything here is invented (Example lists, tasks and ids). Scenarios (comma separated, --scenario):
  pending   the first token poll answers authorization_pending
  throttle  the first tasks request answers 429
  expire    the first access token stops working after a few requests (forces exactly one new sign-in)
  fail500   the second list's tasks always answer 500
"""
import argparse
import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ap = argparse.ArgumentParser()
ap.add_argument('--port-file', required=True)
ap.add_argument('--log', required=True)
ap.add_argument('--scenario', default='')
args = ap.parse_args()
scenario = {s for s in args.scenario.split(',') if s}

lock = threading.Lock()
state = {'token': 0, 'valid': None, 'authed': 0, 'polls': 0, 'throttled': False, 'expired': False}


def task(tid, title, **kw):
    t = {
        'id': tid, 'title': title, 'status': 'notStarted', 'importance': 'normal',
        'hasAttachments': False, 'isReminderOn': False, 'categories': [],
        'body': {'content': '', 'contentType': 'text'},
        'createdDateTime': '2020-01-01T00:00:00.0000000Z',
        'lastModifiedDateTime': '2020-01-02T00:00:00.0000000Z',
    }
    t.update(kw)
    return t


LISTS = [
    {'id': 'fixture-list-1', 'displayName': 'Example list A', 'isShared': False, 'isOwner': True},
    {'id': 'fixture-list-2', 'displayName': 'Example list B', 'isShared': True, 'isOwner': True},
]
TASKS = {
    'fixture-list-1': [
        task('fixture-task-1-1', 'Example task one', importance='high',
             body={'content': 'Example note', 'contentType': 'text'}),
        task('fixture-task-1-2', 'Example task two', status='completed',
             createdDateTime='2014-03-04T00:00:00.0000000Z',
             completedDateTime={'dateTime': '2020-02-01T00:00:00.0000000', 'timeZone': 'UTC'},
             recurrence={'pattern': {'type': 'daily', 'interval': 1}}),
        task('fixture-task-1-3', 'Example task three', hasAttachments=True, isReminderOn=True,
             categories=['Example']),
    ],
    'fixture-list-2': [
        task('fixture-task-2-1', 'Example task four'),
        task('fixture-task-2-2', 'Example task five', status='completed'),
    ],
}
CHECKLIST = {'fixture-task-1-1': [
    {'id': 'fixture-item-1', 'displayName': 'Example step one', 'isChecked': False},
    {'id': 'fixture-item-2', 'displayName': 'Example step two', 'isChecked': True},
]}
LINKED = {'fixture-task-1-2': [
    {'id': 'fixture-link-1', 'displayName': 'Example link', 'webUrl': 'https://example.invalid/'},
]}
ATTACHMENTS = {'fixture-task-1-3': [
    {'id': 'fixture-attachment-1', 'name': 'example.txt', 'size': 12, 'contentType': 'text/plain'},
]}
PAGE = 2  # page size for lists and tasks, so paging is exercised


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # keep test output quiet
        pass

    def note(self, line):
        with open(args.log, 'a') as f:
            f.write(line + '\n')

    def send(self, code, body=None, headers=None):
        data = json.dumps(body if body is not None else {}).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def base(self):
        return 'http://' + self.headers['Host']

    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        path = urlparse(self.path).path
        if path == '/auth/devicecode':
            self.note('devicecode')
            with lock:
                state['polls'] = 0
            return self.send(200, {
                'device_code': 'fixture-device', 'user_code': 'FIXTURE1',
                'verification_uri': self.base() + '/devicelogin', 'expires_in': 900, 'interval': 0,
            })
        if path == '/auth/token':
            self.note('token')
            with lock:
                state['polls'] += 1
                if 'pending' in scenario and state['polls'] == 1:
                    return self.send(400, {'error': 'authorization_pending'})
                state['token'] += 1
                state['valid'] = state['token']
                state['authed'] = 0
                return self.send(200, {'access_token': 'fixture-token-%d' % state['token'],
                                       'token_type': 'Bearer', 'expires_in': 3600})
        self.send(404)

    def do_GET(self):
        url = urlparse(self.path)
        with lock:
            expected = 'Bearer fixture-token-%s' % state['valid']
            ok = state['valid'] is not None and self.headers.get('Authorization') == expected
            if ok:
                state['authed'] += 1
                if 'expire' in scenario and not state['expired'] and state['authed'] == 5:
                    state['expired'] = True
                    state['valid'] = None
                    ok = False
        if not ok:
            return self.send(401, {'error': {'code': 'InvalidAuthenticationToken'}})
        self.note('GET ' + url.path)
        skip = int(parse_qs(url.query).get('$skiptoken', ['0'])[0])

        def paged(items, path):
            chunk = items[skip:skip + PAGE]
            body = {'@odata.context': self.base() + '/v1.0/$metadata', 'value': chunk}
            if skip + PAGE < len(items):
                body['@odata.nextLink'] = '%s%s?$skiptoken=%d' % (self.base(), path, skip + PAGE)
            return self.send(200, body)

        path = url.path
        if path == '/v1.0/me/todo/lists':
            return paged(LISTS, path)
        m = re.fullmatch(r'/v1\.0/me/todo/lists/([^/]+)/tasks', path)
        if m:
            if 'throttle' in scenario:
                with lock:
                    first = not state['throttled']
                    state['throttled'] = True
                if first:
                    return self.send(429, {'error': 'throttled'}, {'Retry-After': '0'})
            if 'fail500' in scenario and m.group(1) == 'fixture-list-2':
                return self.send(500, {'error': 'boom'})
            return paged(TASKS.get(m.group(1), []), path)
        m = re.fullmatch(r'/v1\.0/me/todo/lists/[^/]+/tasks/([^/]+)/(checklistItems|linkedResources|attachments)', path)
        if m:
            source = {'checklistItems': CHECKLIST, 'linkedResources': LINKED, 'attachments': ATTACHMENTS}[m.group(2)]
            return paged(source.get(m.group(1), []), path)
        m = re.fullmatch(r'/v1\.0/me/todo/lists/[^/]+/tasks/([^/]+)/attachments/([^/]+)', path)
        if m:
            full = dict(ATTACHMENTS[m.group(1)][0], contentBytes='RXhhbXBsZSBkYXRh')
            return self.send(200, full)
        self.send(404)


server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
with open(args.port_file, 'w') as f:
    f.write(str(server.server_address[1]))
server.serve_forever()
