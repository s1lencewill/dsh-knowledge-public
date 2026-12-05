"""Read the documented MinerU Markdown and Content List V1 result formats."""
from io import BytesIO
import json
from pathlib import PurePosixPath
import re
import stat
import zipfile

from PIL import Image

import evidence
import pdf_original

MAX_ARCHIVE = 48_000_000
MAX_EXPANDED = 96_000_000
MAX_MEMBER = 32_000_000
MAX_TEXT = 2_000_000
VERSION = 'mineru-artifacts-v2'


class Refused(Exception):
    pass


def members(raw):
    if len(raw) > MAX_ARCHIVE:
        raise Refused('MINERU_RESULT_TOO_LARGE')
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        infos = archive.infolist()
        if len(infos) > 1500 or sum(v.file_size for v in infos) > MAX_EXPANDED:
            raise Refused('MINERU_RESULT_TOO_LARGE')
        files, seen = {}, set()
        for info in infos:
            name = info.filename.rstrip('/')
            key = name.casefold()
            parts = name.split('/')
            if (not name or '\\' in name or ':' in name or any(ord(c) < 32 for c in name)
                    or any(p in ('', '.', '..') or p.endswith((' ', '.')) for p in parts) or key in seen
                    or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR)
                    or info.flag_bits & 1):
                raise Refused('MINERU_ARCHIVE_UNSAFE')
            seen.add(key)
            if info.file_size > MAX_MEMBER:
                raise Refused('MINERU_RESULT_TOO_LARGE')
            if not info.is_dir():
                files[name] = info
        total = 0
        for name, info in files.items():
            with archive.open(info) as stream:
                data = stream.read(min(MAX_MEMBER, MAX_EXPANDED - total) + 1)
            if len(data) != info.file_size:
                raise Refused('MINERU_ARCHIVE_UNSAFE')
            total += len(data)
            yield name, data


def text(data):
    if len(data) > MAX_TEXT:
        raise Refused('MINERU_RESULT_TOO_LARGE')
    return evidence.normalised_text(data)


def strings(value):
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def box(value):
    if (isinstance(value, list) and len(value) == 4 and
            all(type(v) in (float, int) and 0 <= v <= 1000 for v in value) and
            value[2] - value[0] >= 40 and value[3] - value[1] >= 40 and
            (value[2]-value[0])*(value[3]-value[1]) < 850_000):
        return value
    return None


def structured_pages(value):
    """Convert MinerU 4.1 Structured Content's explicit original page indices to plain blocks."""
    if (not isinstance(value,dict) or not isinstance(value.get('metadata'),dict)
            or str(value['metadata'].get('file_suffix','')).lower().lstrip('.')!='pdf'
            or value.get('is_full_document') is not True or not isinstance(value.get('pages'),list)):
        return [], []
    rows, indices = [], []
    for page in value['pages']:
        if not isinstance(page,dict) or not isinstance(page.get('blocks'),list) or type(page.get('page_idx')) is not int:
            return [], []
        number = page['page_idx']
        indices.append(number)
        for block in page['blocks']:
            if not isinstance(block,dict):
                return [], []
            kind, content = block.get('type'), block.get('content')
            if isinstance(content,str) and kind in ('text','title','list','equation','caption'):
                rows.append({'type':kind,'text':content,'page_idx':number})
    return rows, indices


def parse(raw, suffix, pdf_hash, page_count, *, uploaded=False, trusted_import=False, ocr=False,
          verify_returned_pages=None):
    if suffix == '.md':
        markdown = text(raw).strip()
        if not markdown:
            raise Refused('MINERU_RESULT_EMPTY')
        return {'mapping': False, 'ocr': ocr, 'markdown': markdown, 'blocks': [], 'images': 0}
    if suffix != '.zip':
        raise Refused('MINERU_RESULT_FORMAT')
    markdown_files, lists, originals, images = {}, {}, {}, set()
    general = None
    returned_pdf = None
    try:
        for name, data in members(raw):
            path = PurePosixPath(name)
            if path.suffix.lower() == '.md':
                markdown_files[name] = text(data).strip()
            elif path.name == 'content_list.json' or path.name.endswith('_content_list.json'):
                lists[name] = json.loads(text(data))
            elif path.name == 'structured_content.json':
                if general is not None:
                    raise Refused('MINERU_MULTIPLE_DOCUMENTS')
                general = json.loads(text(data))
            elif path.name.endswith(('_origin.pdf', '_original.pdf')) or path.name == 'origin.pdf':
                originals[name] = evidence.digest(data)
                if verify_returned_pages is not None and len(originals) == 1:
                    returned_pdf = data
            elif path.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp'):
                with Image.open(BytesIO(data)) as image:
                    if image.width * image.height > 24_000_000:
                        raise Refused('MINERU_RESULT_TOO_LARGE')
                    if image.format in {'PNG', 'JPEG', 'WEBP'}:
                        image.verify()
                        images.add(name)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, NotImplementedError, Image.DecompressionBombError):
        raise Refused('MINERU_ARCHIVE_INVALID') from None
    if len(markdown_files) > 1 or len(lists) > 1:
        raise Refused('MINERU_MULTIPLE_DOCUMENTS')
    markdown = next(iter(markdown_files.values()), '')
    structured = next(iter(lists.values()), None)
    if not isinstance(structured, list) or not all(isinstance(row, dict) for row in structured):
        structured = []
    v1 = bool(structured)
    page_indices = [row.get('page_idx') for row in structured]
    if not v1:
        structured, page_indices = structured_pages(general)
    list_path = PurePosixPath(next(iter(lists), 'content_list.json'))
    path = list_path.parent
    stem = list_path.name.removesuffix('content_list.json').removesuffix('_')
    origin_names = (f'{stem}_origin.pdf', f'{stem}_original.pdf') if stem else ('origin.pdf',)
    bound = len(originals) == 1 and any(originals.get(str(path/name)) == pdf_hash for name in origin_names)
    page_verification = None
    if uploaded and originals and (len(originals)!=1 or pdf_hash not in originals.values()):
        if len(originals)!=1 or verify_returned_pages is None:
            raise Refused('MINERU_RESULT_INVALID')
        page_verification = verify_returned_pages(returned_pdf)
        if page_verification == 'different':
            raise Refused('MINERU_RESULT_ORIGINAL_MISMATCH')
    mapping = (uploaded or (trusted_import and bound)) and bool(structured)
    mapping = mapping and page_verification in (None, 'matched')
    mapping = mapping and all(type(n) is int and 0 <= n < page_count for n in page_indices)
    mapping = mapping and page_indices == sorted(page_indices)
    # A local export may be a subset with renumbered pages. Only adopt its page indices when it covers
    # the original in full. Cloud jobs created here request every page of the exact uploaded bytes.
    mapping = mapping and (uploaded or set(page_indices) == set(range(page_count)))
    blocks = []
    for row in structured:
        kind = row.get('type')
        values = strings(row.get('img_caption')) + strings(row.get('table_caption')) + strings(row.get('image_caption'))
        caption = '\n'.join(values).strip()
        body = row.get('text')
        if isinstance(body, str) and body.strip():
            blocks.append({'page': row['page_idx'] + 1 if mapping else None,
                           'type': 'caption' if kind=='caption' else 'ocr' if ocr else 'mineru-text', 'text': body.strip()})
        if caption:
            image = row.get('img_path')
            bbox = box(row.get('bbox')) if v1 and kind in ('image','chart') and isinstance(image,str) and str(path/image) in images else None
            labels = {m.casefold() for m in pdf_original.FIGURE.findall(caption)}
            blocks.append({'page': row['page_idx'] + 1 if mapping else None, 'type':'caption', 'text':caption,
                           'figure': {'bbox':bbox,'label':next(iter(labels))} if mapping and bbox and len(labels)==1 else None})
    if not markdown and not blocks:
        raise Refused('MINERU_RESULT_EMPTY')
    if sum(len(v['text']) for v in blocks) > MAX_TEXT:
        raise Refused('MINERU_RESULT_TOO_LARGE')
    return {'mapping': bool(mapping and blocks), 'ocr': ocr, 'markdown': markdown,
            'blocks': blocks, 'images':0 if page_verification == 'unverified' else len(images),
            **({'returnedPdfPageCheck':page_verification} if page_verification is not None else {})}


def combine(native, audit, result):
    """Keep native lines and append typed MinerU blocks within their verified pages."""
    if not result:
        return native, audit['pages'], audit['contentSources'], []
    lines = native.splitlines()
    native_types = {line: span['type'] for span in audit['contentSources']
                    for line in range(span['startLine'], span['endLine']+1)}
    output, spans, pages, figures = [], [], [], []

    def append(value, kind=None):
        value = value.splitlines()
        start = len(output) + 1
        output.extend(value)
        if kind and value:
            if spans and spans[-1]['type'] == kind and spans[-1]['endLine'] == start - 1:
                spans[-1]['endLine'] = len(output)
            else:
                spans.append({'type':kind,'startLine':start,'endLine':len(output)})

    grouped = {}
    for block in result['blocks']:
        grouped.setdefault(block['page'], []).append(block)
    for item in audit['pages']:
        number, start = item['page'], len(output)+1
        for index in range(item['startLine'], item['endLine'] + 1):
            append(lines[index-1], native_types.get(index))
        for block in grouped.get(number, []):
            append(block['text'], block['type'])
            if block.get('figure'):
                figures.append({'page':number, **block['figure']})
        pages.append({**item, 'startLine':start, 'endLine':len(output)})
    # Markdown is not a page map. Preserve tables/formulas/unmapped material at line coordinates only.
    if result['markdown']:
        append('MinerU 抽取文本（此段无原页映射）')
        append(result['markdown'], 'ocr' if result['ocr'] else 'mineru-text')
    elif not result['mapping']:
        for block in result['blocks']:
            append(block['text'], block['type'])
    return '\n'.join(output)+'\n', pages, spans, figures
