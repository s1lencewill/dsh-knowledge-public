"""Shared artifact contract and the explicitly selected DSH PDF Plugin cache reader."""
from dataclasses import dataclass
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
from urllib.parse import urlsplit
import zipfile

import evidence
import mineru_results as results
import pdf_original

HEX = re.compile(r'[a-f0-9]{64}')
SAFE_ID = re.compile(r'[A-Za-z0-9_.-]{1,128}')


class Refused(Exception):
    pass


@dataclass(frozen=True)
class Artifact:
    data: bytes
    suffix: str
    task_bound: bool = False
    parser_version: str | None = None


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def identifier(value):
    return value if isinstance(value, str) and SAFE_ID.fullmatch(value) and value not in ('.', '..') else None


def version(value):
    return value if isinstance(value, str) and re.fullmatch(r'v?\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]{1,40})?', value) else None


def pack_artifacts(parts):
    if len(parts) > 1500 or sum(len(raw) for raw in parts.values()) > results.MAX_EXPANDED:
        raise Refused('MINERU_RESULT_TOO_LARGE')
    output = BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, content in parts.items():
            archive.writestr(name, content)
    content = output.getvalue()
    if len(content) > results.MAX_ARCHIVE:
        raise Refused('MINERU_RESULT_TOO_LARGE')
    return content


def loopback(value, path):
    """Only an operator-configured IPv4 loopback origin, without URL credentials or redirects."""
    try:
        url = urlsplit(value)
        if (url.scheme == 'http' and url.hostname == '127.0.0.1' and url.port
                and url.netloc == f'127.0.0.1:{url.port}' and not url.query and not url.fragment
                and url.path.rstrip('/') == path):
            return f'http://{url.netloc}{path}'
    except (ValueError, AttributeError, TypeError):
        pass
    raise Refused('MINERU_PROVIDER_CONFIG_INVALID')


class DshPdfCache:
    revision = 'dsh-pdf-mineru-manifest-v1'
    supports_resume = False
    submits_bytes = False

    def __init__(self, config):
        self.config = config

    def probe(self):
        try:
            package = Path(self.config['packagePath'])
            root = Path(self.config['cacheRoot'])
            if not root.is_absolute() or not package.is_absolute():
                raise Refused('MINERU_PROVIDER_CONFIG_INVALID')
            meta = json.loads((package/'package.json').read_bytes())
        except (KeyError, TypeError, OSError, ValueError):
            raise Refused('MINERU_DSH_PLUGIN_UNAVAILABLE') from None
        if meta.get('name') != 'dsh-pdf-mineru' or meta.get('version') != '0.2.4':
            raise Refused('MINERU_PROVIDER_INCOMPATIBLE')
        return {'adapterVersion': self.revision, 'parserVersion': None, 'serviceVersion': '0.2.4',
                'destination': 'dsh-cache', 'inference': 'not-requested', 'directStart': False,
                'capabilities': {'text':'supported','pages':'conditional','images':'conditional','regions':'conditional'}}

    def binding(self, item, result_key):
        if not isinstance(result_key, str) or not HEX.fullmatch(result_key):
            raise Refused('MINERU_DSH_RESULT_REQUIRED')
        root = Path(self.config['cacheRoot'])/'results'/'sha256'/result_key[:2]/result_key
        try:
            raw = pdf_original.original_bytes(root, 'manifest.json', maximum=1_000_000)
            manifest = json.loads(raw)
        except (pdf_original.Refused, ValueError):
            raise Refused('MINERU_DSH_RESULT_UNAVAILABLE') from None
        try:
            request, producer = manifest['request'], manifest['producer']
            source, = request['files']
            published, = manifest['files']
            actual_key = evidence.digest(canonical({
                'cacheKeySchemaVersion': 1, 'sourceSha256': source['sha256'],
                'parseSemantics': request['semantics'], 'requiredArtifacts': request['requiredArtifacts'],
                'providerCompatibilityKey': producer['compatibilityKey'], 'resultSchemaVersion': 1,
            }))
            if (manifest['schemaVersion'] != 1 or request['schemaVersion'] != 1
                    or manifest['id'] != 'mr_' + result_key[:32] or manifest['cacheKey'] != result_key
                    or actual_key != result_key or source['fileId'] != published['fileId']
                    or source['fileId'] != 'mf_' + source['sha256'][:28] + '_0'):
                raise ValueError()
            if not source['sha256'] == manifest['sourceSha256'] == item['digest'] or source['bytes'] != item['bytes']:
                raise Refused('MINERU_DSH_ORIGINAL_MISMATCH')
            if len(published['artifacts']) > 1498:
                raise ValueError()
            return {'resultKey': result_key, 'manifestSHA256': evidence.digest(raw),
                    'ocr': request['semantics'].get('ocr') is True}, root, published['artifacts']
        except (KeyError, TypeError, IndexError, ValueError):
            raise Refused('MINERU_RESULT_INVALID') from None

    def prepare(self, item, options):
        key = (item.get('binding') or {}).get('resultKey') or options.get('resultKey')
        if key is not None:
            return self.binding(item, key)[0]
        file_id = 'mf_' + item['digest'][:28] + '_0'
        base = Path(self.config['cacheRoot'])/'results'/'sha256'
        for candidate in options.get('dshResults', ()):
            if candidate['fileId'] != file_id:
                continue
            prefix = candidate['resultId'][3:]
            shard = base/prefix[:2]
            try:
                if any(evidence.linked(p) for p in (shard, *shard.parents)):
                    continue
                # The tool metadata supplies a 128-bit prefix. Look up that identifier in one shard,
                # and never open another result's manifest to guess a match by filename or content.
                keys = [path.name for path in shard.glob(prefix+'*') if HEX.fullmatch(path.name)]
            except OSError:
                continue
            if len(keys) != 1:
                continue
            try:
                return self.binding(item, keys[0])[0]
            except Refused as error:
                if str(error) not in ('MINERU_DSH_RESULT_UNAVAILABLE', 'MINERU_DSH_ORIGINAL_MISMATCH'):
                    raise
        raise Refused('MINERU_DSH_SESSION_RESULT_MISSING')

    def execute(self, item, options, original, state, update, stop, work):
        binding, root, artifacts = self.binding(item, item['binding']['resultKey'])
        if binding != item['binding']:
            raise Refused('MINERU_PROVIDER_CHANGED')
        parts = {'origin.pdf': original}
        total = len(original)
        for record in artifacts:
            kind = record.get('kind')
            if kind not in ('markdown','content-list','images'):
                continue
            relative = record.get('relativePath')
            digest, size = record.get('sha256'), record.get('bytes')
            if not isinstance(relative, str) or not isinstance(digest, str) or not HEX.fullmatch(digest):
                raise Refused('MINERU_RESULT_INVALID')
            if type(size) is not int or not 0 < size <= results.MAX_MEMBER or total+size > results.MAX_EXPANDED:
                raise Refused('MINERU_RESULT_TOO_LARGE')
            name = {'markdown':'full.md','content-list':'content_list.json'}.get(kind, 'images/'+PurePosixPath(relative).name)
            if name in parts:
                raise Refused('MINERU_RESULT_INVALID')
            content = pdf_original.original_bytes(root, relative, digest, maximum=size)
            if len(content) != size:
                raise Refused('MINERU_RESULT_INVALID')
            parts[name] = content
            total += size
        update('validating', taskId='mr_'+binding['resultKey'][:32])
        return Artifact(pack_artifacts(parts), '.zip')
