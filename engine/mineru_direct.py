"""Official MinerU batch uploads behind the common, user-confirmed provider job flow."""
import httpx

from mineru_adapters import Artifact
import mineru_cloud


class DirectMinerU:
    revision = mineru_cloud.REVISION
    supports_resume = True
    submits_bytes = True

    def __init__(self, provider=None, poll_limit=24, poll_interval=4):
        self.provider = provider or mineru_cloud.Official
        self.poll_limit = poll_limit
        self.poll_interval = poll_interval
        self._token = None

    def probe(self):
        return {
            'adapterVersion': self.revision, 'serviceVersion': 'v4', 'parserVersion': None,
            'destination': 'mineru.net / MinerU 文件存储', 'inference': 'remote', 'directStart': True,
            'capabilities': {'text': 'supported', 'pages': 'conditional',
                             'images': 'conditional', 'regions': 'conditional'},
        }

    def prepare(self, item, options):
        return {'ocr': options['ocr'], **mineru_cloud.OPTIONS}

    def use_credential(self, token):
        if not mineru_cloud.valid_token(token):
            raise mineru_cloud.Refused('MINERU_TOKEN_REQUIRED')
        self._token = token

    def execute(self, item, options, original, state, update, stop, work):
        if stop.is_set():
            update('stopped-local' if state.get('sent') else 'cancelled')
            return None
        api = self.provider(self._token)
        task = state.get('taskId')
        identity = item['key'][:24]
        try:
            if task is None:
                update('submitting', sent=True)
                task, upload = api.allocate(identity, options['ocr'])
                update('uploading', taskId=task)
                if stop.is_set():
                    update('stopped-local')
                    return None
                api.upload(upload, original)
            update('processing', code=None)
            for _ in range(self.poll_limit):
                if stop.is_set():
                    update('stopped-local')
                    return None
                phase, archive = api.poll(task, identity)
                if phase == 'done':
                    if stop.is_set():
                        update('stopped-local')
                        return None
                    update('downloading')
                    try:
                        data = api.download(archive)
                    except (mineru_cloud.Refused, httpx.HTTPError, OSError) as error:
                        if str(error) in ('MINERU_RESULT_TOO_LARGE', 'MINERU_DESTINATION_INVALID'):
                            raise
                        raise mineru_cloud.Refused('MINERU_ARCHIVE_DOWNLOAD_FAILED') from None
                    return Artifact(data, '.zip', task_bound=True)
                if phase == 'failed':
                    update('failed', code='MINERU_PROVIDER_REFUSED', retryAllowed=True)
                    return None
                stop.wait(self.poll_interval)
            update('stopped-local' if stop.is_set() else 'waiting')
            return None
        finally:
            api.client.close()
